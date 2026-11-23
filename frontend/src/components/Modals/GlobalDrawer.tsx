import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { api, track } from "../../api/client";
import type {
  BankRequestRecord,
  CounterpartyDetailResponse,
  ScenarioSession,
  TaskRecord,
} from "../../types/api";
import {
  bestSentence,
  daysTo,
  EV_TYPE_LABELS,
  fmtDate,
  fmtDateTime,
  plural,
  safeUrl,
  short,
  unent,
} from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";

const REQ_KIND_LABELS: Record<string, string> = {
  manager: "Обсудить с менеджером",
  callback: "Заказать обратный звонок",
  application: "Оставить заявку",
};

const SCENARIO_STATUS: Record<string, [string, string]> = {
  waiting: ["Ожидает", "muted"],
  processing: ["Обрабатывается", "watch"],
  ready: ["Разбор готов", "opportunity"],
  merged: ["Повтор — склеен", "muted"],
  noise: ["Не про бизнес", "muted"],
  error: ["Ошибка", "risk"],
};

const ScenarioDrawerContent: React.FC = () => {
  const queryClient = useQueryClient();
  const role = useAppStore((s) => s.role);
  const setDemo = useAppStore((s) => s.setDemo);
  const closeDrawer = useAppStore((s) => s.closeDrawer);
  const [session, setSession] = useState<ScenarioSession | null>(null);
  const [seenArrived, setSeenArrived] = useState(-1);

  useEffect(() => {
    let active = true;
    api<{ session: ScenarioSession | null }>("/api/v2/scenario")
      .then((r) => {
        if (active) setSession(r.session);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!session?.running) return;
    const timer = setTimeout(async () => {
      try {
        const r = await api<{ session: ScenarioSession | null }>(
          "/api/v2/scenario"
        );
        setSession(r.session);
        if (r.session && r.session.arrived !== seenArrived) {
          setSeenArrived(r.session.arrived);
          queryClient.invalidateQueries({ queryKey: ["feed"] });
        }
      } catch {
        // ignore
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [session, seenArrived, queryClient]);

  const handleStart = async () => {
    setDemo(true);
    setSeenArrived(-1);
    const s = await api<ScenarioSession>("/api/v2/scenario/start", {
      method: "POST",
      body: { role },
    });
    setSession(s);
    queryClient.invalidateQueries({ queryKey: ["feed"] });
  };

  const handleStop = async () => {
    await api("/api/v2/scenario/stop", { method: "POST", body: {} });
    setSession(null);
    queryClient.invalidateQueries({ queryKey: ["feed"] });
  };

  return (
    <div>
      <h2 id="drawerTitle">Сценарий для эксперта</h2>
      <p className="small">
        За ~30 секунд в систему поступят тестовые новости, составленные под темы
        ваших компаний, новость не про бизнес и повтор первой новости из другого
        источника. Каждая проходит тот же путь, что новость из RSS: классификация
        → склейка повторов → значимость для каждой компании → разбор. Важность и
        выводы не заданы заранее — их считает система; журнал шагов показан
        ниже, лента обновляется сама.
      </p>
      <p className="small muted">
        Новости помечены «Тестовый источник» и видны, пока включены
        демо-события.
      </p>
      <div className="actions" style={{ marginTop: 12 }}>
        <button className="btn" type="button" onClick={handleStart}>
          {session ? "Повторить сценарий" : "Запустить сценарий"}
        </button>
        {session && (
          <button className="act" type="button" onClick={handleStop}>
            Завершить
          </button>
        )}
      </div>

      {session && (
        <div id="scBox" aria-live="polite" style={{ marginTop: 14 }}>
          <p className="small">
            <b>
              {session.arrived} из {session.total}
            </b>{" "}
            новостей поступило
            {session.running ? " · идёт обработка…" : " · сценарий завершён"}
          </p>
          <ol className="sc-list">
            {session.items.map((it, i) => {
              const [label, cls] = SCENARIO_STATUS[it.status] || [
                it.status,
                "muted",
              ];
              return (
                <li key={i} className={`sc-item sc-item--${it.status}`}>
                  <div className="sc-item__head">
                    <span className={`impact impact--${cls}`}>{label}</span>
                    <b>{unent(it.title)}</b>
                  </div>
                  {it.steps?.length ? (
                    <ul className="sc-steps">
                      {it.steps.map((st, j) => (
                        <li key={j} className={st.ok ? "" : "risk"}>
                          <span className="muted">{st.t}</span> {unent(st.text)}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="small muted">
                      поступит через{" "}
                      {Math.max(0, Math.round(it.due_sec - session.elapsed_sec))}{" "}
                      с
                    </div>
                  )}
                  {it.insight_id && (
                    <a
                      href={`#/insight/${it.insight_id}`}
                      onClick={closeDrawer}
                    >
                      Открыть разбор
                    </a>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
};

const CounterpartyDrawerContent: React.FC<{
  companyId: string;
  cpId: string;
}> = ({ companyId, cpId }) => {
  const closeDrawer = useAppStore((s) => s.closeDrawer);
  const period = useAppStore((s) => s.period);
  const demo = useAppStore((s) => s.demo);
  const [data, setData] = useState<CounterpartyDetailResponse | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErr("");
    api<CounterpartyDetailResponse>(
      `/api/v2/companies/${encodeURIComponent(
        companyId
      )}/counterparty/${encodeURIComponent(cpId)}?period=${
        period === "hour" ? "day" : period
      }&demo=${demo}`
    )
      .then((res) => {
        if (active) setData(res);
      })
      .catch((e) => {
        if (active) setErr((e as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [companyId, cpId, period, demo]);

  if (loading) {
    return (
      <div>
        <div className="small muted">Карточка контрагента</div>
        <h2 id="drawerTitle">{cpId}</h2>
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );
  }

  if (err || !data) {
    return (
      <div>
        <h2 id="drawerTitle">{cpId}</h2>
        <div className="note note--warn">
          {err || "Данные по контрагенту недоступны."}
        </div>
      </div>
    );
  }

  const concBadge =
    data.concentration === "high"
      ? ["Высокая концентрация", "risk"]
      : data.concentration === "medium"
      ? ["Средняя концентрация", "watch"]
      : ["Диверсифицировано", "opportunity"];

  return (
    <div className="cp-drawer">
      <div className="small muted">
        Связь с {data.company_id} · {data.relation}
      </div>
      <h2 id="drawerTitle">{data.id}</h2>
      <div className="cp-meta">
        <span className={`tag tag--${concBadge[1]}`}>{concBadge[0]}</span>
        {data.share_pct != null && (
          <span className="chip">Доля в расчётах: {data.share_pct}%</span>
        )}
      </div>
      <p className="small muted" style={{ margin: "8px 0 12px" }}>
        {data.concentration_note}
      </p>
      <ul className="facts-list facts-list--one">
        <li>
          <span className="k">Отрасль</span>
          <span>
            {data.okved_code ? `${data.okved_code} ` : ""}
            {data.okved}
          </span>
        </li>
        <li>
          <span className="k">Сектор</span>
          <span>{data.section_name}</span>
        </li>
      </ul>

      {data.exposed_factors.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div className="panel__title">Уязвимые макрофакторы</div>
          <div className="chips">
            {data.exposed_factors.map((f) => (
              <span key={f.factor} className="chip" title={f.label}>
                {f.short} · {Math.round(f.weight * 100)}%
              </span>
            ))}
          </div>
        </div>
      )}

      <div style={{ marginTop: 16 }}>
        <div className="panel__title">
          Связанные события ({data.recent_events.length})
        </div>
        {data.recent_events.length > 0 ? (
          <ul className="cp-events">
            {data.recent_events.map((ev) => (
              <li key={ev.id}>
                <a href={`#/event/${ev.id}`} onClick={closeDrawer}>
                  {unent(ev.title)}
                </a>
                <div className="small muted">
                  {ev.source_tag || "Источник"}
                  {ev.published ? ` · ${fmtDate(ev.published)}` : ""}
                  {ev.common_factors.length > 0
                    ? ` · ${ev.common_factors.join(", ")}`
                    : ""}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">
            За выбранный период прямых рисковых событий по этому контрагенту не
            найдено.
          </p>
        )}
      </div>
    </div>
  );
};

export const GlobalDrawer: React.FC = () => {
  const queryClient = useQueryClient();
  const drawer = useAppStore((s) => s.drawer);
  const closeDrawer = useAppStore((s) => s.closeDrawer);
  const openChat = useAppStore((s) => s.openChat);
  const me = useAppStore((s) => s.me);
  const role = useAppStore((s) => s.role);
  const roles = useAppStore((s) => s.roles);
  const logout = useAppStore((s) => s.logout);
  const notes = useAppStore((s) => s.notes);
  const readAllNotes = useAppStore((s) => s.readAllNotes);
  const clearNotes = useAppStore((s) => s.clearNotes);
  const tasks = useAppStore((s) => s.tasks);
  const pendingInsights = useAppStore((s) => s.pendingInsights);
  const showToast = useAppStore((s) => s.showToast);
  const setTasksAndRequests = useAppStore((s) => s.setTasksAndRequests);

  const [reqMessage, setReqMessage] = useState("");
  const [reqSubmitting, setReqSubmitting] = useState(false);

  useEffect(() => {
    if (drawer?.kind === "bank_request" && drawer.bankRequest) {
      setReqMessage(drawer.bankRequest.defaultMessage);
    }
    if (drawer?.kind === "notifications") {
      readAllNotes();
    }
  }, [drawer, readAllNotes]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && drawer) closeDrawer();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer, closeDrawer]);

  if (!drawer) return null;

  const renderEvidence = () => {
    const v = drawer.evidence;
    if (!v) return null;
    const rawText = unent(v.text || "");
    const best = drawer.claimText
      ? bestSentence(rawText, drawer.claimText)
      : "";
    const idx = best ? rawText.indexOf(best) : -1;

    return (
      <div>
        <div className="small muted">
          {drawer.evidenceId} · {EV_TYPE_LABELS[v.type] || v.type}
          {v.date ? `, ${v.date}` : ""}
        </div>
        <h2 id="drawerTitle">{unent(v.title)}</h2>
        {v.stale && (
          <div className="note note--warn">
            Отчёт опубликован давно — используйте вывод с осторожностью.
          </div>
        )}
        {v.synthetic && (
          <div className="note">
            Синтетическое демо-событие, не реальная новость.
          </div>
        )}
        {v.type === "bank_research" && (v.view_quotes || []).length > 0 && (
          <>
            <p>
              <b>Позиция банка в фрагменте:</b>
            </p>
            {v.view_quotes?.map((q, i) => (
              <div key={i} className="bank-quote">
                {unent(q)}
              </div>
            ))}
          </>
        )}
        <div className="drawer__text">
          {idx < 0 ? (
            rawText
          ) : (
            <>
              {rawText.slice(0, idx)}
              <mark>{best}</mark>
              {rawText.slice(idx + best.length)}
            </>
          )}
        </div>
        {v.type === "bank_research" && (
          <p className="small muted">
            Фрагмент отчёта Центра макроэкономического анализа Альфа-Банка (OCR).
          </p>
        )}
        {(v.field || v.fields) && (
          <p className="small muted">
            Поля данных: {v.field || (v.fields || []).join(", ")}
          </p>
        )}
        {v.link && (
          <p>
            <a
              className="btn btn--ghost"
              href={safeUrl(v.link)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Открыть первоисточник
            </a>
          </p>
        )}
        {v.event_id && (
          <p>
            <a
              className="btn btn--ghost"
              href={`#/event/${v.event_id}`}
              onClick={closeDrawer}
            >
              Разобрать это событие
            </a>
          </p>
        )}
      </div>
    );
  };

  const renderStory = () => {
    const s = drawer.story;
    if (!s) return null;
    return (
      <div>
        <div className="small muted">{drawer.eyebrow}</div>
        <h2 id="drawerTitle">{s.title}</h2>
        <div className="drawer__text">{s.text}</div>
        <p style={{ marginTop: 16 }}>
          <button
            className="btn"
            type="button"
            onClick={() => {
              closeDrawer();
              openChat(
                `Что означает позиция банка «${s.title}» для нашей компании и что нам стоит сделать?`,
                true
              );
            }}
          >
            Что это значит для моей компании
          </button>
        </p>
      </div>
    );
  };

  const renderUser = () => (
    <div>
      <div className="small muted">Пользователь интернет-банка</div>
      <h2 id="drawerTitle">{me?.user?.name}</h2>
      <p>
        Роль: <b>{roles[role] || me?.role_label}</b> · компаний:{" "}
        {me?.companies?.length || 0}
      </p>
      <p className="small muted">{me?.auth}</p>
      <p style={{ marginTop: 16 }}>
        <button
          className="btn"
          type="button"
          onClick={() => {
            closeDrawer();
            logout();
          }}
        >
          Сменить пользователя
        </button>
      </p>
    </div>
  );

  const renderCompanyInfo = () => {
    const ci = drawer.companyInfo;
    if (!ci) return null;
    return (
      <div>
        <div className="small muted">Бизнес-радар</div>
        <h2 id="drawerTitle">
          {ci.companyId} · {short(ci.okved, 80)}
        </h2>
        <ul className="facts-list facts-list--one">
          {ci.facts.map(([k, v]) => (
            <li key={k}>
              <span className="k">{k}</span>
              <span>{v || "—"}</span>
            </li>
          ))}
        </ul>
        {ci.dataQuality.length > 0 && (
          <div className="note">
            {ci.dataQuality.map((q, i) => (
              <div key={i}>{q}</div>
            ))}
          </div>
        )}
        <p>
          <b>Источники за период</b>
        </p>
        <p className="small muted">
          {ci.sources.length
            ? ci.sources.map((x) => `${x.name} ${x.count}`).join(" · ")
            : "нет данных"}
        </p>
        <p className="small muted">
          {ci.mergedDuplicates
            ? `Повторов одного сюжета объединено: ${ci.mergedDuplicates}. `
            : ""}
          {ci.lastAt
            ? `Лента обновлена ${fmtDate(ci.lastAt)} ${String(ci.lastAt).slice(
                11,
                16
              )}.`
            : ""}
        </p>
      </div>
    );
  };

  const renderNotifications = () => {
    const pendingList = Object.values(pendingInsights);
    const perm =
      "Notification" in window ? Notification.permission : "unsupported";
    const due = tasks
      .filter((x) => x.status !== "done" && x.due && daysTo(x.due) <= 3)
      .slice(0, 5);

    return (
      <div>
        <div className="small muted">Альфа-Бизнес</div>
        <h2 id="drawerTitle">Уведомления</h2>
        {perm === "default" && (
          <p>
            <button
              className="btn btn--ghost btn--small"
              type="button"
              onClick={async () => {
                const r = await Notification.requestPermission();
                if (r === "granted") track("notify_on");
                showToast(
                  r === "granted"
                    ? "Уведомления в браузере включены"
                    : "Браузер не разрешил уведомления"
                );
              }}
            >
              🔔 Включить уведомления в браузере
            </button>{" "}
            <span className="small muted">
              о готовых отчётах и новых сильных рисках
            </span>
          </p>
        )}
        {perm === "granted" && (
          <p className="small muted">
            Уведомления в браузере включены: придут, когда вкладка в фоне.{" "}
            <button
              className="btn btn--text small"
              type="button"
              onClick={() => {
                try {
                  new Notification("Бизнес-радар", {
                    body: "Тестовое уведомление: всё работает",
                  });
                } catch {
                  showToast("Браузер не показал уведомление", true);
                }
              }}
            >
              Отправить тестовое
            </button>
          </p>
        )}

        {pendingList.length > 0 && (
          <div className="banner">
            <span className="spinner" />
            <div>
              AI готовит{" "}
              {pendingList.length > 1
                ? `отчёты: ${pendingList.length}`
                : "разбор"}
              . Можно продолжать работу: сообщим, когда будет готово.
            </div>
          </div>
        )}

        {due.length > 0 && (
          <>
            <div className="panel__title">Сроки по моим действиям</div>
            <ul className="notes">
              {due.map((x) => {
                const n = daysTo(x.due);
                const isLate = n < 0;
                return (
                  <li key={x.id} className={isLate ? "is-new" : ""}>
                    <span className="notes__dot" />
                    <div>
                      <div className="notes__t">
                        <a href="#/actions" onClick={closeDrawer}>
                          {short(x.text, 100)}
                        </a>
                      </div>
                      <div className={`small ${isLate ? "bad" : "muted"}`}>
                        {n < 0
                          ? `срок прошёл ${-n} ${plural(
                              -n,
                              "день",
                              "дня",
                              "дней"
                            )} назад`
                          : n === 0
                          ? "срок сегодня"
                          : `через ${n} ${plural(n, "день", "дня", "дней")}`}
                        {x.owner ? ` · ${x.owner}` : ""}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="panel__title">Уведомления</div>
          </>
        )}

        {notes.length > 0 ? (
          <>
            <p className="notes-clear">
              <button
                className="btn btn--text small"
                type="button"
                onClick={() => {
                  clearNotes();
                  showToast("Уведомления очищены");
                }}
              >
                Очистить уведомления
              </button>
            </p>
            <ul className="notes">
              {notes.map((x, i) => (
                <li key={i} className={x.unread ? "is-new" : ""}>
                  <span className="notes__dot" />
                  <div>
                    <div className="notes__t">
                      <a href={x.href} onClick={closeDrawer}>
                        {x.title}
                      </a>
                    </div>
                    <div className="small muted">{fmtDateTime(x.t)}</div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted">
            Пока ничего нет. Когда AI закончит разбор или сводку в фоне,
            уведомление появится здесь.
          </p>
        )}
      </div>
    );
  };

  const renderBankRequest = () => {
    const br = drawer.bankRequest;
    if (!br) return null;
    const comp = me?.companies?.find((c) => c.id === br.companyId);

    const handleSend = async () => {
      setReqSubmitting(true);
      try {
        const r = await api<{ request: BankRequestRecord }>(
          "/api/v2/requests",
          {
            method: "POST",
            body: {
              company_id: br.companyId,
              kind: br.kind,
              product: br.product || "",
              comment: reqMessage.trim(),
              event_id: br.eventId || null,
            },
          }
        );
        const [tRes, rRes] = await Promise.all([
          api<{ tasks: TaskRecord[] }>("/api/v2/tasks"),
          api<{ items: BankRequestRecord[] }>("/api/v2/requests"),
        ]);
        setTasksAndRequests(tRes.tasks, rRes.items);
        queryClient.invalidateQueries({ queryKey: ["tasks-requests"] });
        closeDrawer();
        showToast(
          `${r.request.title}: обращение ${r.request.ticket} принято`,
          false,
          { label: "Статус", href: "#/actions" }
        );
      } catch (e) {
        showToast(`Не удалось отправить: ${(e as Error).message}`, true);
      } finally {
        setReqSubmitting(false);
      }
    };

    return (
      <div>
        <div className="small muted">Обращение в Альфа-Банк</div>
        <h2 id="drawerTitle">
          {REQ_KIND_LABELS[br.kind] || br.kind}
          {br.product ? `: ${br.product}` : ""}
        </h2>
        <label className="small muted req-label" htmlFor="reqText">
          Сообщение менеджеру — заполнено по разбору, поправьте как удобно
        </label>
        <textarea
          id="reqText"
          className="alfa-input req-text"
          rows={5}
          maxLength={1000}
          placeholder="Удобное время, вопрос, сумма…"
          value={reqMessage}
          onChange={(e) => setReqMessage(e.target.value)}
        />
        <div className="req-prev">
          <div className="panel__title">Что увидит менеджер</div>
          <dl>
            <dt>Компания</dt>
            <dd>
              {br.companyId}
              {comp?.demo_label ? ` · ${comp.demo_label}` : ""} ·{" "}
              {roles[role] || ""}
            </dd>
            <dt>Обращение</dt>
            <dd>
              {REQ_KIND_LABELS[br.kind] || br.kind}
              {br.product ? ` · ${br.product}` : ""}
            </dd>
            {br.headline && (
              <>
                <dt>Событие</dt>
                <dd>{br.headline}</dd>
              </>
            )}
            <dt>Сообщение</dt>
            <dd>{reqMessage.trim() || "без комментария"}</dd>
          </dl>
        </div>
        <p className="small muted">
          В банке обращение уходит в CRM вашему персональному менеджеру; в демо
          сохраняется со статусом «принято». Статус — в «Моих действиях».
        </p>
        <div className="req-btns">
          <button
            className="btn btn--ghost"
            type="button"
            onClick={closeDrawer}
          >
            Отмена
          </button>
          <button
            className="btn"
            type="button"
            disabled={reqSubmitting}
            onClick={handleSend}
          >
            {reqSubmitting ? "Отправка…" : "Отправить"}
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside
      id="drawer"
      className="drawer is-open"
      aria-hidden="false"
      onClick={(e) => {
        if ((e.target as HTMLElement).id === "drawer") closeDrawer();
      }}
    >
      <div
        className="drawer__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawerTitle"
      >
        <button
          className="drawer__close"
          id="drawerClose"
          type="button"
          aria-label="Закрыть"
          onClick={closeDrawer}
        >
          <X size={18} aria-hidden="true" />
        </button>
        <div id="drawerBody">
          {drawer.kind === "evidence" && renderEvidence()}
          {drawer.kind === "story" && renderStory()}
          {drawer.kind === "user" && renderUser()}
          {drawer.kind === "company_info" && renderCompanyInfo()}
          {drawer.kind === "notifications" && renderNotifications()}
          {drawer.kind === "bank_request" && renderBankRequest()}
          {drawer.kind === "scenario" && <ScenarioDrawerContent />}
          {drawer.kind === "counterparty" && drawer.counterparty && (
            <CounterpartyDrawerContent
              companyId={drawer.counterparty.companyId}
              cpId={drawer.counterparty.cpId}
            />
          )}
        </div>
      </div>
    </aside>
  );
};
