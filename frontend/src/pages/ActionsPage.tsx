import { PageHeader } from "../components/ui/PageHeader";
import { fetchTasksAndRequests } from "../api/tasks";
import React, { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
  const tasks = query.data?.tasks;
  const requests = query.data?.requests;
  const companyLabels = new Map((me?.companies || []).map((company) => [company.id, company.demo_label || company.id]));
  if (scope === "all") {
    for (const id of [companyId, ...(query.data?.tasks || []).map((task) => task.company_id),
      ...(query.data?.requests || []).map((request) => request.company_id)]) {
      if (id && !companyLabels.has(id)) companyLabels.set(id, id);
    }
  }
  const focusTask = query.data?.tasks.find((task) => String(task.id) === requestedTask);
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
  const activeTaskCompanies = new Set(tasks.filter((task) => task.status !== "done").map((task) => task.company_id));
  const companiesWithoutTasks = mineCompanies.filter((company) => !activeTaskCompanies.has(company.id));
  const externalTaskCompanies = Array.from(activeTaskCompanies).filter((id) => !mineSet.has(id));
  const hiddenByFilterCount = selectedCompany ? tasks.filter((task) => task.company_id !== selectedCompany).length : 0;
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

  return (
    <div>
      <PageHeader
        title="Мои действия"
        description={<>
            Шаги из разборов, которые вы взяли в работу, с исполнителем и
            сроком, и обращения в банк. Видны всем пользователям компании.
            Шаги добавляются кнопкой «В задачи» в разборе события.
          </>}
      />

      {/* Явное уточнение периметра: какие компании и задачи входят, а какие выпадают */}
      <details className="act-perimeter">
        <summary className="act-perimeter__sum">
          <span>
            <b>Периметр раздела:</b>{" "}
            {mineCompanies.length}{" "}
            {plural(mineCompanies.length, "компания", "компании", "компаний")} в доступе
            {companiesWithoutTasks.length > 0
              ? ` · без задач сейчас: ${companiesWithoutTasks.length}`
              : " · задачи есть по всем компаниям"}
            {hiddenByFilterCount > 0
              ? ` · скрыто фильтром: ${hiddenByFilterCount}`
              : ""}
          </span>
          <span className="act-perimeter__hint">Что не попадает сюда ▾</span>
        </summary>
        <div className="act-perimeter__body">
          <ul>
            <li>
              <b>В периметре:</b> шаги, добавленные из «Бизнес-радара», и обращения в банк
              по компаниям, к которым у вас есть права в Альфа-Бизнесе.
            </li>
            {companiesWithoutTasks.length > 0 && (
              <li>
                <b>Компании без активных задач ({companiesWithoutTasks.length}):</b>{" "}
                {companiesWithoutTasks
                  .map((c) => c.demo_label || c.id)
                  .join(", ")}. Эти компании доступны в фильтре.
              </li>
            )}
            {externalTaskCompanies.length > 0 && (
              <li>
                <b>Компании вне вашего основного портфеля:</b>{" "}
                {externalTaskCompanies.join(", ")} (видны в рамках прав сессии).
              </li>
            )}
            <li>
              <b>Выпадают из периметра:</b> банковские платежи на подпись, черновики платёжек
              и отклонённые операции (они находятся в блоке «Дела в работе» на главной Альфа-Бизнеса),
              а также внешние поручения в почте, Jira и других таск-трекерах.
            </li>
          </ul>
        </div>
      </details>

      {multi && (
        <div
          className="seg act-filter"
          role="group"
          aria-label="Компания"
          style={{ marginBottom: 14 }}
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

      {requestedTask && !focusTask && <p role="status">Задача недоступна или удалена.</p>}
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
                <h3>
                  {colLabel} <span className="muted">{colItems.length}</span>
                </h3>
                {colItems.length > 0 ? (
                  colItems.map((x) => {
                    const late = isLate(x);
                    const soon = isSoon(x);
                    const ci = ACT_COLS.findIndex(([k]) => k === x.status);
                    const d = x.due ? daysTo(x.due) : null;

                    return (
                      <article
                        key={x.id}
                        id={`task-${x.id}`}
                        data-focused={focusTask?.id === x.id || undefined}
                        className={`kcard${
                          late ? " kcard--late" : soon ? " kcard--soon" : ""
                        }`}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", String(x.id));
                        }}
                      >
                        <div className="kcard__t">{unent(x.text)}</div>
                        <div className="kcard__meta">
                          <label className="kcard__f" title="Исполнитель">
                            <span aria-hidden="true">👤</span>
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
                              <option value="">не назначен</option>
                              {owners.map((o) => (
                                <option key={o} value={o}>
                                  {o}
                                </option>
                              ))}
                            </select>
                          </label>

                          <label className="kcard__f" title="Срок">
                            <span aria-hidden="true">⏱</span>
                            <input
                              type="date"
                              aria-label="Срок"
                              value={x.due || ""}
                              onChange={(e) =>
                                patchTask(x.id, { due: e.target.value })
                              }
                            />
                          </label>

                          {x.status !== "done" && d !== null && (
                            <span
                              className={`kcard__due ${
                                late ? "bad" : soon ? "warn" : "muted"
                              }`}
                            >
                              {late
                                ? `срок прошёл ${-d} ${plural(
                                    -d,
                                    "день",
                                    "дня",
                                    "дней"
                                  )} назад`
                                : d === 0
                                ? "срок сегодня"
                                : soon
                                ? `через ${d} ${plural(
                                    d,
                                    "день",
                                    "дня",
                                    "дней"
                                  )}`
                                : ""}
                            </span>
                          )}
                        </div>

                        {(multi || !mineSet.has(x.company_id)) && (
                          <div className="small muted">
                            Компания {companyLabels.get(x.company_id) || x.company_id}
                          </div>
                        )}

                        {(x.event_id || x.insight_id) && (
                          <a
                            className="small"
                            href={
                              x.insight_id
                                ? `#/insight/${x.insight_id}`
                                : `#/event/${x.event_id}`
                            }
                          >
                            По событию:{" "}
                            {short(x.event_title || "открыть разбор", 70)}
                          </a>
                        )}

                        <div className="kcard__btns">
                          {ci > 0 && (
                            <button
                              className="btn btn--ghost btn--small"
                              type="button"
                              title={`В «${ACT_COLS[ci - 1][1]}»`}
                              onClick={() =>
                                patchTask(x.id, {
                                  status: ACT_COLS[ci - 1][0],
                                })
                              }
                            >
                              ←
                            </button>
                          )}
                          {ci < 2 && (
                            <button
                              className="btn btn--small"
                              type="button"
                              onClick={() =>
                                patchTask(x.id, {
                                  status: ACT_COLS[ci + 1][0],
                                })
                              }
                            >
                              {ci === 0 ? "В работу" : "Готово"} →
                            </button>
                          )}
                          <button
                            className="btn btn--ghost btn--small"
                            type="button"
                            title="Срок в календаре на сайте"
                            onClick={() => {
                              if (x.due) {
                                showToast(
                                  `Срок ${fmtDay(x.due)} уже в календаре`,
                                  false,
                                  { label: "Открыть", href: "#/calendar" }
                                );
                                return;
                              }
                              const due = plusDays(7);
                              patchTask(x.id, { due });
                              showToast(
                                `Срок ${fmtDay(due)} добавлен в календарь`,
                                false,
                                { label: "Открыть", href: "#/calendar" }
                              );
                            }}
                          >
                            📅
                          </button>
                          <button
                            className="btn btn--ghost btn--small"
                            type="button"
                            title="Удалить"
                            onClick={() => deleteTask(x.id)}
                          >
                            ×
                          </button>
                        </div>
                      </article>
                    );
                  })
                ) : (
                  <p className="small muted kanban__empty">
                    {colKey === "done"
                      ? "Здесь появится выполненное"
                      : "Пусто"}
                  </p>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="state">
          <h3>Пока нет действий</h3>
          <p>
            Откройте разбор события и нажмите «＋ В мои действия» у шага,
            который берёте в работу: он появится здесь с исполнителем и сроком.
          </p>
          <a className="btn" href="#/radar">
            Открыть ленту
          </a>
        </div>
      )}

      <section className="panel reqs" style={{ marginTop: 18 }}>
        <div className="panel__title">
          Мои обращения в банк ({reqs.length})
        </div>
        {reqs.length > 0 ? (
          <ul className="reqs__list">
            {reqs.map((x) => (
              <li key={x.id}>
                <div>
                  <b>
                    {x.title}
                    {x.product ? `, ${x.product}` : ""}
                  </b>
                  <div className="small muted">
                    {x.ticket},{" "}
                    {new Date(x.created_at).toLocaleDateString("ru-RU", {
                      day: "numeric",
                      month: "short",
                    })},
{x.company_id}
                    {x.event_title ? `, ${short(x.event_title, 70)}` : ""}
                  </div>
                </div>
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
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">
            Обращений пока нет. В разборе события — «Обсудить с менеджером»,
            «Заказать обратный звонок» или заявка на продукт банка.
          </p>
        )}
        <p className="small muted">
          В банке статус «менеджер связался» приходит из CRM; в демо обращение
          сохраняется со статусом «принято».
        </p>
        <div className="req-row">
          <button
            className="btn btn--ghost btn--small"
            type="button"
            onClick={() =>
              openDrawer({
                kind: "bank_request",
                title: "Обсудить с менеджером",
                bankRequest: {
                  kind: "manager",
                  companyId,
                  defaultMessage:
                    "Хотим обсудить, что из продуктов банка поможет.",
                },
              })
            }
          >
            Обсудить с менеджером
          </button>
          <button
            className="btn btn--ghost btn--small"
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
            Заказать обратный звонок
          </button>
        </div>
      </section>
    </div>
  );
};
