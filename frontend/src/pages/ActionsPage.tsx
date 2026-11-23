import React, { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import type {
  BankRequestRecord,
  FeedResponse,
  TaskRecord,
} from "../types/api";
import {
  daysTo,
  fmtDay,
  IMPACT,
  OWNER,
  plural,
  plusDays,
  short,
  unent,
  whyLine,
} from "../utils/format";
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
  const me = useAppStore((s) => s.me);
  const companyId = useAppStore((s) => s.companyId);
  const role = useAppStore((s) => s.role);
  const roles = useAppStore((s) => s.roles);
  const period = useAppStore((s) => s.period);
  const demo = useAppStore((s) => s.demo);
  const tasks = useAppStore((s) => s.tasks);
  const requests = useAppStore((s) => s.requests);
  const setTasksAndRequests = useAppStore((s) => s.setTasksAndRequests);
  const actCompany = useAppStore((s) => s.actCompany);
  const setActCompany = useAppStore((s) => s.setActCompany);
  const openDrawer = useAppStore((s) => s.openDrawer);
  const showToast = useAppStore((s) => s.showToast);

  const { data, isLoading } = useQuery({
    queryKey: ["tasks-requests"],
    queryFn: async () => {
      const [t, r] = await Promise.all([
        api<{ tasks: TaskRecord[] }>("/api/v2/tasks"),
        api<{ items: BankRequestRecord[] }>("/api/v2/requests"),
      ]);
      setTasksAndRequests(t.tasks, r.items);
      return { tasks: t.tasks, reqs: r.items };
    },
  });

  useEffect(() => {
    if (actCompany && tasks.length && !tasks.some((x) => x.company_id === actCompany)) {
      setActCompany("");
    }
  }, [actCompany, tasks, setActCompany]);

  if (isLoading && !data) {
    return (
      <div>
        <div className="skeleton-row" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );
  }

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ["tasks-requests"] });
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

  const mineSet = new Set((me?.companies || []).map((c) => c.id));
  const distinctTaskCompanies = Array.from(
    new Set(tasks.map((x) => x.company_id))
  );
  const multi = distinctTaskCompanies.length > 1;
  const xs = tasks.filter(
    (x) => !actCompany || x.company_id === actCompany
  );
  const reqs = requests.filter(
    (x) => !actCompany || x.company_id === actCompany
  );
  const openTasks = xs.filter((x) => x.status !== "done");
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

  const handlePrintExecutiveReport = async () => {
    const feed = await api<FeedResponse>(
      `/api/v2/feed?company_id=${encodeURIComponent(
        companyId
      )}&role=${role}&limit=80&demo=${demo}&period=${period}`
    ).catch(() => null);
    const top = feed
      ? feed.items.filter((x) => !x.event.is_synthetic || demo).slice(0, 3)
      : [];
    const waiting = requests.filter((x) => x.status === "accepted");
    const w = window.open("", "_blank");
    if (!w) {
      showToast(
        "Браузер заблокировал окно печати — разрешите всплывающие окна",
        true
      );
      return;
    }
    w.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Бизнес-радар: главное для руководителя</title>
      <style>body{font:14px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#0b1f35;max-width:760px;margin:32px auto;padding:0 24px}
      h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 8px;border-bottom:1px solid #e1e5ea;padding-bottom:4px}
      .m{color:#6b7684;font-size:12px}li{margin:0 0 8px}.late{color:#d4232d}</style></head><body>
      <h1>Бизнес-радар: главное для руководителя</h1>
      <div class="m">Компания ${companyId} · взгляд: ${
      roles[role] || ""
    } · ${new Date().toLocaleDateString("ru-RU")}</div>
      ${
        feed
          ? `<h2>Индикатор риска</h2><p>${
              feed.risk
                ? `${feed.risk.index} из 100${
                    feed.risk.percentile != null
                      ? ` — выше, чем у ${feed.risk.percentile}% крупных компаний`
                      : ""
                  }`
                : "—"
            }</p>`
          : ""
      }
      <h2>Три главных события</h2><ol>${
        top
          .map(
            (x) =>
              `<li><b>${unent(x.event.title)}</b><br><span class="m">${
                IMPACT[x.impact] || ""
              } · значимость ${x.relevance} · ${whyLine(x)}</span></li>`
          )
          .join("") || "<li>Событий нет</li>"
      }</ol>
      <h2>Действия в работе · ${openTasks.length}</h2>${
      openTasks.length
        ? `<ul>${openTasks
            .map(
              (t) =>
                `<li>${unent(t.text)}<br><span class="m">${t.company_id}${
                  t.owner ? ` · ${t.owner}` : ""
                }${
                  t.due
                    ? ` · <span class="${
                        isLate(t) ? "late" : ""
                      }">до ${fmtDay(t.due)}${
                        isLate(t) ? ", срок прошёл" : ""
                      }</span>`
                    : ""
                }</span></li>`
            )
            .join("")}</ul>`
        : "<p>Открытых действий нет.</p>"
    }
      ${
        waiting.length
          ? `<h2>Ждут ответа банка · ${waiting.length}</h2><ul>${waiting
              .map(
                (x) =>
                  `<li>${x.ticket} · ${x.title}${
                    x.product ? ` · ${x.product}` : ""
                  }</li>`
              )
              .join("")}</ul>`
          : ""
      }
      <p class="m" style="margin-top:28px">Подготовлено сервисом «Бизнес-радар» Альфа-Бизнес. Выводы AI — со ссылками на источники в разборах; не является инвестиционной рекомендацией.</p>
      <script>window.onload=()=>window.print()</script></body></html>`);
    w.document.close();
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Мои действия</h1>
          <p>
            Шаги из разборов, которые вы взяли в работу, с исполнителем и
            сроком, и обращения в банк. Видны всем пользователям компании.
            Добавляются кнопкой «＋ В мои действия» в разборе события.
          </p>
        </div>
        <div className="page-head__btns">
          {openTasks.some((x) => x.due) && (
            <button
              className="btn btn--ghost"
              type="button"
              onClick={async () => {
                const missing = openTasks.filter((x) => !x.due);
                if (!missing.length) {
                  showToast("Все сроки уже в календаре", false, {
                    label: "Открыть",
                    href: "#/calendar",
                  });
                  return;
                }
                const due = plusDays(7);
                for (const x of missing) {
                  await patchTask(x.id, { due });
                }
                showToast(
                  `${missing.length} ${plural(
                    missing.length,
                    "срок",
                    "срока",
                    "сроков"
                  )} добавлено в календарь`,
                  false,
                  { label: "Открыть", href: "#/calendar" }
                );
              }}
            >
              📅 Все сроки в календарь
            </button>
          )}
          <button
            className="btn btn--ghost"
            id="reportBtn"
            type="button"
            onClick={handlePrintExecutiveReport}
          >
            Отчёт для руководителя
          </button>
        </div>
      </div>

      {multi && (
        <div
          className="seg act-filter"
          role="group"
          aria-label="Компания"
          style={{ marginBottom: 14 }}
        >
          <button
            type="button"
            className={`seg__btn ${actCompany ? "" : "is-on"}`}
            onClick={() => setActCompany("")}
          >
            Все компании
          </button>
          {distinctTaskCompanies.map((c) => (
            <button
              key={c}
              type="button"
              className={`seg__btn ${actCompany === c ? "is-on" : ""}`}
              onClick={() => setActCompany(c)}
            >
              {c}
            </button>
          ))}
        </div>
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
                  if (targetTask && targetTask.status !== colKey) {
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
                            Компания {x.company_id}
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
          Мои обращения в банк · {reqs.length}
        </div>
        {reqs.length > 0 ? (
          <ul className="reqs__list">
            {reqs.map((x) => (
              <li key={x.id}>
                <div>
                  <b>
                    {x.title}
                    {x.product ? ` · ${x.product}` : ""}
                  </b>
                  <div className="small muted">
                    {x.ticket} ·{" "}
                    {new Date(x.created_at).toLocaleDateString("ru-RU", {
                      day: "numeric",
                      month: "short",
                    })}{" "}
                    · {x.company_id}
                    {x.event_title ? ` · ${short(x.event_title, 70)}` : ""}
                  </div>
                </div>
                <span className={`pill pill--${REQ_CLS[x.status] || "watch"}`}>
                  {x.status_label}
                </span>
                {x.status === "accepted" && (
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
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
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
