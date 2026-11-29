import { PageHeader } from "../components/ui/PageHeader";
import { fetchTasksAndRequests } from "../api/tasks";
import React, { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  CalendarPlus,
  Check,
  MessageSquare,
  PhoneCall,
  Trash2,
  User,
} from "lucide-react";
import { api } from "../api/client";
import type { TaskRecord } from "../types/api";
import { daysTo, fmtDay, OWNER, plural, plusDays, short, unent } from "../utils/format";
import { useAppStore } from "../store/useAppStore";

const ACT_COLS: Array<["todo" | "doing" | "done", string]> = [
  ["todo", "Сделать"],
  ["doing", "В работе"],
  ["done", "Готово"],
];

const REQ_CLS: Record<string, string> = {
  accepted: "watch",
  contacted: "opportunity",
  resolved: "opportunity",
  cancelled: "muted",
};

function cleanActionText(value?: string | null): string {
  if (!value) return "";
  return unent(value)
    .replace(/^(Риск|Возможность|Наблюдение)\s*[·•—-]\s*/i, "")
    .replace(/\s*·\s*/g, " — ")
    .trim();
}

export const ActionsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const requestedTask = params.get("task");
  const scope = useAppStore((s) => s.scope);
  const me = useAppStore((s) => s.me);
  const companyId = useAppStore((s) => s.companyId);
  const setTasksAndRequests = useAppStore((s) => s.setTasksAndRequests);
  const actCompany = useAppStore((s) => s.actCompany);
  const setActCompany = useAppStore((s) => s.setActCompany);
  const openDrawer = useAppStore((s) => s.openDrawer);
  const showToast = useAppStore((s) => s.showToast);

  const query = useQuery({
    queryKey: ["tasks-requests", me?.user.id, scope],
    queryFn: fetchTasksAndRequests,
  });
  const allowedIds = new Set((me?.companies || []).map((c) => c.id));
  const tasks = query.data?.tasks.filter((t) => !allowedIds.size || allowedIds.has(t.company_id));
  const requests = query.data?.requests.filter((r) => !allowedIds.size || allowedIds.has(r.company_id));
  const companyLabels = new Map((me?.companies || []).map((company) => [company.id, company.demo_label || company.okved || company.id]));
  const focusTask = tasks?.find((task) => String(task.id) === requestedTask);
  const selectedCompany = focusTask?.company_id ?? (actCompany !== null && (actCompany === "" || companyLabels.has(actCompany))
    ? actCompany : companyId);

  useEffect(() => {
    if (query.data) setTasksAndRequests(query.data.tasks, query.data.requests);
  }, [query.data, setTasksAndRequests]);
  useEffect(() => {
    if (!focusTask) return;
    document.getElementById(`task-${focusTask.id}`)?.scrollIntoView({ block: "center" });
  }, [focusTask, tasks]);

  const selectCompany = (id: string) => {
    setActCompany(id);
    if (requestedTask) setParams({}, { replace: true });
  };

  if (query.isError) {
    return (
      <div className="state" role="alert">
        Не удалось загрузить действия.
        <button type="button" className="btn" onClick={() => void query.refetch()}>Повторить</button>
      </div>
    );
  }
  if (!tasks || !requests) {
    return (
      <div>
        <div className="skeleton-row" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );
  }

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["tasks-requests"] }),
      queryClient.invalidateQueries({ queryKey: ["calendar"] }),
    ]);
  };

  const patchTask = async (id: number, body: Record<string, unknown>) => {
    try {
      await api(`/api/v2/tasks/${id}`, { method: "PATCH", body });
      await refreshAll();
    } catch (e) {
      showToast((e as Error).message, true);
    }
  };

  const deleteTask = async (id: number) => {
    try {
      await api(`/api/v2/tasks/${id}`, { method: "DELETE" });
      await refreshAll();
    } catch (e) {
      showToast((e as Error).message, true);
    }
  };

  const patchRequest = async (id: number, status: string) => {
    try {
      await api(`/api/v2/requests/${id}`, {
        method: "PATCH",
        body: { status },
      });
      await refreshAll();
      showToast(
        status === "resolved"
          ? "Обращение отмечено решённым"
          : "Обращение отозвано"
      );
    } catch (e) {
      showToast((e as Error).message, true);
    }
  };

  const mineCompanies = me?.companies || [];
  const mineSet = new Set(mineCompanies.map((company) => company.id));
  const multi = companyLabels.size > 1;
  const xs = tasks.filter(
    (x) => !selectedCompany || x.company_id === selectedCompany
  );
  const reqs = requests.filter(
    (x) => !selectedCompany || x.company_id === selectedCompany
  );
  const owners = Array.from(
    new Set([
      ...Object.values(OWNER),
      ...xs.map((x) => x.owner).filter(Boolean),
    ])
  ) as string[];

  const isLate = (x: TaskRecord) =>
    x.status !== "done" && Boolean(x.due && daysTo(x.due) < 0);
  const isSoon = (x: TaskRecord) =>
    x.status !== "done" &&
    Boolean(x.due && daysTo(x.due) >= 0 && daysTo(x.due) <= 3);

  const activeCount = xs.filter((x) => x.status !== "done").length;
  const urgentCount = xs.filter((x) => isLate(x) || isSoon(x)).length;
  const doneCount = xs.filter((x) => x.status === "done").length;
  const openReqsCount = reqs.filter(
    (r) => r.status === "accepted" || r.status === "contacted"
  ).length;

  return (
    <div className="act-page">
      <PageHeader
        title="Мои действия"
        description={
          <>
            Управленческие поручения из разборов с ответственными и сроками, а
            также обращения в Альфа-Банк. Задачи добавляются кнопкой «В задачи»
            на странице события.
          </>
        }
      />

      {multi && (
        <div
          className="seg act-filter"
          role="group"
          aria-label="Компания"
        >
          <button
            type="button"
            className={`seg__btn ${selectedCompany ? "" : "is-on"}`}
            onClick={() => selectCompany("")}
          >
            {scope === "all" ? "Все компании" : "Все мои компании"}
          </button>
          {Array.from(companyLabels, ([id, label]) => (
            <button
              key={id}
              type="button"
              className={`seg__btn ${selectedCompany === id ? "is-on" : ""}`}
              onClick={() => selectCompany(id)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {(xs.length > 0 || reqs.length > 0) && (
        <div className="act-kpis" aria-label="Сводка по действиям">
          <div className="act-kpi">
            <span className="act-kpi__label">В работе</span>
            <strong className="act-kpi__val">{activeCount}</strong>
          </div>
          <div className={`act-kpi${urgentCount > 0 ? " act-kpi--alert" : ""}`}>
            <span className="act-kpi__label">Горящие и просроченные</span>
            <strong className="act-kpi__val">{urgentCount}</strong>
          </div>
          <div className="act-kpi">
            <span className="act-kpi__label">Выполнено</span>
            <strong className="act-kpi__val">{doneCount}</strong>
          </div>
          <div className="act-kpi">
            <span className="act-kpi__label">Активные обращения</span>
            <strong className="act-kpi__val">{openReqsCount}</strong>
          </div>
        </div>
      )}

      {requestedTask && !focusTask && (
        <p className="small muted" role="status" style={{ marginBottom: 12 }}>
          Задача недоступна или удалена.
        </p>
      )}

      {xs.length > 0 ? (
        <div className="kanban">
          {ACT_COLS.map(([colKey, colLabel]) => {
            const colItems = xs.filter((x) => x.status === colKey);
            return (
              <section
                key={colKey}
                className="kanban__col"
                data-col={colKey}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.currentTarget.classList.add("is-over");
                }}
                onDragLeave={(e) =>
                  e.currentTarget.classList.remove("is-over")
                }
                onDrop={(e) => {
                  e.preventDefault();
                  e.currentTarget.classList.remove("is-over");
                  const tid = Number(e.dataTransfer.getData("text/plain"));
                  const targetTask = tasks.find((t) => t.id === tid);
                  const from = ACT_COLS.findIndex(([key]) => key === targetTask?.status);
                  const to = ACT_COLS.findIndex(([key]) => key === colKey);
                  if (from >= 0 && Math.abs(from - to) === 1) {
                    patchTask(tid, { status: colKey });
                  }
                }}
              >
                <header className="kanban__head">
                  <div className="kanban__title-wrap">
                    <span className={`kanban__dot kanban__dot--${colKey}`} aria-hidden="true" />
                    <h3>{colLabel}</h3>
                  </div>
                  <span className="kanban__count">{colItems.length}</span>
                </header>

                {colItems.length > 0 ? (
                  colItems.map((x) => {
                    const late = isLate(x);
                    const soon = isSoon(x);
                    const done = x.status === "done";
                    const ci = ACT_COLS.findIndex(([k]) => k === x.status);
                    const d = x.due ? daysTo(x.due) : null;
                    const showComp = multi || !mineSet.has(x.company_id);
                    const compName = companyLabels.get(x.company_id) || x.company_id;

                    let dueBadgeText = "";
                    if (!done && d !== null) {
                      if (late) {
                        dueBadgeText = `Просрочено на ${-d} ${plural(-d, "день", "дня", "дней")}`;
                      } else if (d === 0) {
                        dueBadgeText = "Срок сегодня";
                      } else if (soon) {
                        dueBadgeText = `Через ${d} ${plural(d, "день", "дня", "дней")}`;
                      }
                    }

                    return (
                      <article
                        key={x.id}
                        id={`task-${x.id}`}
                        data-focused={focusTask?.id === x.id || undefined}
                        className={`kcard${
                          late
                            ? " kcard--late"
                            : soon
                            ? " kcard--soon"
                            : done
                            ? " kcard--done"
                            : ""
                        }`}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", String(x.id));
                        }}
                      >
                        <div className="kcard__top">
                          <div className="kcard__tags">
                            {showComp && (
                              <span className="kcard__comp">{compName}</span>
                            )}
                            {dueBadgeText && (
                              <span
                                className={`kcard__due ${
                                  late ? "kcard__due--late" : "kcard__due--soon"
                                }`}
                              >
                                {dueBadgeText}
                              </span>
                            )}
                          </div>
                          <button
                            className="kcard__del"
                            type="button"
                            aria-label="Удалить задачу"
                            title="Удалить задачу"
                            onClick={() => deleteTask(x.id)}
                          >
                            <Trash2 size={14} strokeWidth={1.9} />
                          </button>
                        </div>

                        <div className="kcard__t">{cleanActionText(x.text)}</div>

                        {(x.event_id || x.insight_id) && (
                          <a
                            className="kcard__source"
                            href={
                              x.insight_id
                                ? `#/insight/${x.insight_id}`
                                : `#/event/${x.event_id}`
                            }
                          >
                            <span>
                              {short(
                                cleanActionText(x.event_title) || "Открыть разбор события",
                                68
                              )}
                            </span>
                            <ArrowUpRight size={13} strokeWidth={2} />
                          </a>
                        )}

                        <div className="kcard__meta">
                          <label className="kcard__f" title="Исполнитель">
                            <User size={13} strokeWidth={2} aria-hidden="true" />
                            <select
                              aria-label="Исполнитель"
                              value={x.owner || ""}
                              onChange={(e) => {
                                const val = e.target.value;
                                patchTask(x.id, { owner: val });
                                showToast(
                                  val ? `Поручено: ${val}` : "Исполнитель снят"
                                );
                              }}
                            >
                              <option value="">Исполнитель</option>
                              {owners.map((o) => (
                                <option key={o} value={o}>
                                  {o}
                                </option>
                              ))}
                            </select>
                          </label>

                          <label className="kcard__f" title="Срок исполнения">
                            <Calendar size={13} strokeWidth={2} aria-hidden="true" />
                            <input
                              type="date"
                              aria-label="Срок"
                              value={x.due || ""}
                              onChange={(e) =>
                                patchTask(x.id, { due: e.target.value })
                              }
                            />
                          </label>
                        </div>

                        <div className="kcard__btns">
                          {ci > 0 && (
                            <button
                              className="kcard__step kcard__step--back"
                              type="button"
                              title={`Вернуть в «${ACT_COLS[ci - 1][1]}»`}
                              onClick={() =>
                                patchTask(x.id, {
                                  status: ACT_COLS[ci - 1][0],
                                })
                              }
                            >
                              <ArrowLeft size={13} strokeWidth={2} />
                              <span>Назад</span>
                            </button>
                          )}

                          {!x.due && x.status !== "done" && (
                            <button
                              className="kcard__step kcard__step--cal"
                              type="button"
                              title="Поставить срок через 7 дней в календарь"
                              onClick={() => {
                                const due = plusDays(7);
                                patchTask(x.id, { due });
                                showToast(
                                  `Срок ${fmtDay(due)} добавлен в календарь`,
                                  false,
                                  { label: "Открыть", href: "#/calendar" }
                                );
                              }}
                            >
                              <CalendarPlus size={13} strokeWidth={2} />
                              <span>+7 дн.</span>
                            </button>
                          )}

                          {ci < 2 && (
                            <button
                              className="kcard__step kcard__step--next"
                              type="button"
                              onClick={() =>
                                patchTask(x.id, {
                                  status: ACT_COLS[ci + 1][0],
                                })
                              }
                            >
                              {ci === 0 ? (
                                <>
                                  <span>В работу</span>
                                  <ArrowRight size={13} strokeWidth={2} />
                                </>
                              ) : (
                                <>
                                  <Check size={13} strokeWidth={2.2} />
                                  <span>Завершить</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })
                ) : (
                  <div className="kanban__empty">
                    {colKey === "done"
                      ? "Выполненные поручения появятся здесь"
                      : "Нет задач на этом этапе"}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="state">
          <h3>Пока нет поручений в работе</h3>
          <p>
            Откройте разбор важного события и нажмите «В задачи» рядом с
            рекомендованным шагом — он появится на доске с ответственным и
            сроком исполнения.
          </p>
          <a className="btn" href="#/radar">
            Перейти к ленте событий
          </a>
        </div>
      )}

      <section className="panel reqs">
        <div className="reqs__head">
          <div>
            <div className="reqs__title-row">
              <h2 className="reqs__title">Обращения в Альфа-Банк</h2>
              <span className="kanban__count">{reqs.length}</span>
            </div>
            <p className="reqs__sub">
              Заявки персональному менеджеру, запросы условий и обратные звонки по событиям
            </p>
          </div>
          <div className="req-row">
            <button
              className="btn btn--ghost btn--small req-cta"
              type="button"
              onClick={() =>
                openDrawer({
                  kind: "bank_request",
                  title: "Обсудить с менеджером",
                  bankRequest: {
                    kind: "manager",
                    companyId,
                    defaultMessage:
                      "Хотим обсудить финансовые инструменты банка по текущим событиям.",
                  },
                })
              }
            >
              <MessageSquare size={14} strokeWidth={2} />
              <span>Обсудить с менеджером</span>
            </button>
            <button
              className="btn btn--ghost btn--small req-cta"
              type="button"
              onClick={() =>
                openDrawer({
                  kind: "bank_request",
                  title: "Заказать обратный звонок",
                  bankRequest: {
                    kind: "callback",
                    companyId,
                    defaultMessage:
                      "Перезвоните, пожалуйста, в удобное время.",
                  },
                })
              }
            >
              <PhoneCall size={14} strokeWidth={2} />
              <span>Обратный звонок</span>
            </button>
          </div>
        </div>

        {reqs.length > 0 ? (
          <ul className="reqs__list">
            {reqs.map((x) => {
              const compLabel = companyLabels.get(x.company_id) || x.company_id;
              const dateStr = new Date(x.created_at).toLocaleDateString("ru-RU", {
                day: "numeric",
                month: "short",
              });
              return (
                <li key={x.id} className="reqs__item">
                  <div className="reqs__main">
                    <div className="reqs__item-top">
                      <span className="reqs__ticket">{x.ticket}</span>
                      <strong className="reqs__item-title">
                        {x.title}
                        {x.product ? ` — ${x.product}` : ""}
                      </strong>
                    </div>
                    <div className="reqs__meta">
                      <span>{dateStr}</span>
                      <span>{compLabel}</span>
                      {x.event_title && (
                        <span className="reqs__event">
                          По событию: {short(cleanActionText(x.event_title), 68)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="reqs__side">
                    <span className={`pill pill--${REQ_CLS[x.status] || "watch"}`}>
                      {x.status_label}
                    </span>
                    {(x.status === "accepted" || x.status === "contacted") && (
                      <span className="reqs__btns">
                        <button
                          className="btn btn--ghost btn--small"
                          type="button"
                          onClick={() => patchRequest(x.id, "resolved")}
                        >
                          Решено
                        </button>
                        <button
                          className="btn btn--ghost btn--small"
                          type="button"
                          onClick={() => patchRequest(x.id, "cancelled")}
                        >
                          Отозвать
                        </button>
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="reqs__empty">
            Активных обращений пока нет. Вы можете направить запрос менеджеру
            прямо отсюда или со страницы разбора конкретного события.
          </div>
        )}
      </section>
    </div>
  );
};
