import { Check, Plus } from "lucide-react";
import { fmtDay, OWNER, unent } from "../../utils/format";
import { InlineCitations } from "../../components/Widgets/Badges";
import type {
  InsightReport,
  InsightActionItem,
  TaskRecord,
  BankRequestRecord,
} from "../../types/api";
import type { DrawerState } from "../../store/useAppStore";
import { buildRequestDraft } from "./buildRequestDraft";

interface InsightRecommendationsProps {
  actionsNoProduct: InsightActionItem[];
  tasks: TaskRecord[];
  insight: InsightReport;
  citationNumbers: Record<string, number>;
  handleAddAction: (action: InsightActionItem) => Promise<void>;
  products: InsightActionItem[];
  openDrawer: (drawer: DrawerState) => void;
  eventTasks: TaskRecord[];
  eventReqs: BankRequestRecord[];
}

export function InsightRecommendations({
  actionsNoProduct,
  tasks,
  insight,
  citationNumbers,
  handleAddAction,
  products,
  openDrawer,
  eventTasks,
  eventReqs,
}: InsightRecommendationsProps) {
  return (
    <section className="ins-sec">
      <div className="ins-sec__head">
        <h2>Рекомендуемые действия</h2>
      </div>

      {actionsNoProduct.length > 0 ? (
        <div className="ins-actions">
          {actionsNoProduct.map((a, idx) => {
            const alreadyInTasks = tasks.some(
              (t) =>
                t.company_id === insight.company.id &&
                t.text === a.text &&
                t.status !== "done"
            );
            return (
              <div key={idx} className="ins-act-row">
                <div className="ins-act-row__body">
                  <div className="ins-act-row__txt">
                    {unent(a.text)}
                    <InlineCitations
                      ids={a.evidence}
                      claimText={a.text}
                      evidenceMap={insight.evidence}
                      citeNumberMap={citationNumbers}
                    />
                  </div>
                  <div className="ins-act-row__meta">
                    {a.owner_role && (
                      <span className="owner">{OWNER[a.owner_role] || a.owner_role}</span>
                    )}
                    {a.priority === "high" && (
                      <span className="ins-prio-tag">Приоритетно</span>
                    )}
                    {a.applicability_note && (
                      <span className="small muted">{unent(a.applicability_note)}</span>
                    )}
                  </div>
                </div>
                <button
                  className={`btn btn--small ${
                    alreadyInTasks ? "btn--ghost" : "btn--ghost"
                  } ins-act-row__btn`}
                  type="button"
                  disabled={alreadyInTasks}
                  onClick={() => handleAddAction(a)}
                >
                  {alreadyInTasks ? (
                    <>
                      <Check size={14} aria-hidden="true" />
                      <span>В задачах</span>
                    </>
                  ) : (
                    <>
                      <Plus size={14} aria-hidden="true" />
                      <span>В задачи</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="muted small">Специальных действий не требуется.</p>
      )}

      {products.length > 0 ? (
        <div className="ins-products">
          {products.map((a, idx) => (
            <div key={idx} className="product">
              <div>
                <div className="product__label">Инструмент Альфа-Банка</div>
                <div className="product__name">{unent(a.product)}</div>
              </div>
              <button
                className="btn btn--small"
                type="button"
                onClick={() =>
                  openDrawer({
                    kind: "bank_request",
                    title: `Оставить заявку: ${a.product}`,
                    bankRequest: {
                      kind: "application",
                      product: a.product,
                      companyId: insight.company.id,
                      eventId: insight.event_id,
                      headline: insight.headline,
                      defaultMessage: buildRequestDraft(
                        "application",
                        a.product || "",
                        insight
                      ),
                    },
                  })
                }
              >
                Оставить заявку
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="ins-mgr-bar no-print">
          <span className="small muted">
            Нужна консультация по влиянию события на ковенанты, лимиты или расчёты?
          </span>
          <button
            className="btn btn--ghost btn--small"
            type="button"
            onClick={() =>
              openDrawer({
                kind: "bank_request",
                title: "Обсудить с менеджером",
                bankRequest: {
                  kind: "manager",
                  companyId: insight.company.id,
                  eventId: insight.event_id,
                  headline: insight.headline,
                  defaultMessage: buildRequestDraft("manager", "", insight),
                },
              })
            }
          >
            Обсудить с менеджером
          </button>
        </div>
      )}

      {(eventTasks.length > 0 || eventReqs.length > 0) && (
        <div id="evDone" className="evdone-box">
          <div className="panel__title">Взято в работу по этому событию</div>
          <ul className="evdone">
            {eventTasks.map((t) => (
              <li key={`t-${t.id}`} className={`evdone--${t.status}`}>
                {t.status === "done" ? "✓" : "○"} {unent(t.text)}{" "}
                <span className="small muted">
                  ({t.status === "done" ? "готово" : "в работе"}
                  {t.due && t.status !== "done" ? `, до ${fmtDay(t.due)}` : ""})
                </span>
              </li>
            ))}
            {eventReqs.map((x) => (
              <li key={`r-${x.id}`}>
                ✉ {x.title}
                {x.product ? `: ${x.product}` : ""}{" "}
                <span className="small muted">
                  ({x.ticket}, {x.status_label})
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(insight.open_questions || []).length > 0 && (
        <details className="ins-subtle-fold">
          <summary>
            Вопросы для внутренней проверки ({insight.open_questions.length})
          </summary>
          <ul className="ins-oq-list">
            {insight.open_questions.map((q, idx) => (
              <li key={idx}>{unent(q)}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
