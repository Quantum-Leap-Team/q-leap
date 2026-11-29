import { useId } from "react";
import { Check, Download, Landmark, Plus, Sparkles, Zap } from "lucide-react";
import type { BriefSignal, PeriodBriefResponse } from "../../types/api";
import { BRIEF_LABEL, fmtDate, OWNER, unent } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";
import { useAddTask } from "../../features/actions/useAddTask";
import { ImpactTag } from "./Badges";
import { PdfDownloadLink } from "./PdfDownloadLink";
import { BriefDisclosure } from "../../features/brief/BriefDisclosure";
import { BriefBankQuote, BriefSources } from "../../features/brief/BriefSources";
import { BRIEF_HIGHLIGHT_LIMIT, sameBriefText } from "../../features/brief/briefContent";
import "../../features/brief/brief.css";

interface PeriodBriefPanelProps {
  period?: string;
  company?: string;
  brief?: PeriodBriefResponse;
  failed?: boolean;
  retry: () => void;
}

const NO_SIGNALS = "За период существенных сигналов нет";
const CMI_BOILERPLATE_RE =
  /данный материал предназначен|для распространения в российской федерации|не является индивидуальной инвестиционной|отказ от ответственности|ао\s*[«"]?альфа-банк[»"]?\s*\(далее/i;

export function PeriodBriefPanel({ period, company, brief, failed, retry }: PeriodBriefPanelProps) {
  const headingId = useId();
  const tasks = useAppStore((s) => s.tasks);
  const openChat = useAppStore((s) => s.openChat);
  const { addTask, addingTask } = useAddTask();

  const ready = brief?.status !== "draft" ? brief?.executive : undefined;
  const title = period && BRIEF_LABEL[period] ? `Сводка за ${BRIEF_LABEL[period]}` : "Сводка";
  const signals = ready?.signals.slice(0, BRIEF_HIGHLIGHT_LIMIT) || [];
  const actions = brief?.actions || [];
  const risks = brief?.risks || [];
  const opportunities = brief?.opportunities || [];
  const bankItems = (brief?.bank_view || []).filter(
    (b) => b.text && !CMI_BOILERPLATE_RE.test(b.text)
  );

  if (!ready || !brief) {
    return (
      <section className="panel executive-brief" aria-labelledby={headingId}>
        <header className="executive-brief__header">
          <div>
            <h1 id={headingId}>{title}</h1>
            {company && <div className="executive-brief__meta"><span className="executive-brief__company">{company}</span></div>}
          </div>
        </header>
        {failed ? (
          <div role="alert">
            <p>Не удалось загрузить сводку</p>
            <button className="btn btn--small" type="button" onClick={retry}>Повторить</button>
          </div>
        ) : (
          <>
            <p role="status" className="small muted">Готовим сводку…</p>
            <div aria-hidden="true" className="executive-brief__placeholder skeleton-row" />
            <div className="executive-brief__signals" aria-hidden="true">
              {Array.from({ length: BRIEF_HIGHLIGHT_LIMIT }, (_, index) => (
                <div key={index} className="executive-brief__signal">
                  <div className="skeleton-row skeleton-row--s" />
                  <div className="skeleton-row" />
                  <div className="skeleton-row skeleton-row--l" />
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    );
  }

  return (
    <div className="ins-page ins-page--brief">
      <div className="ins-layout">
        {/* Левая колонка — Executive Digest в едином стиле с разбором новости */}
        <div className="ins-doc">
          <header className="ins-brief-head">
            <div className="ins-brief-head__meta">
              <span className="ins-meta-pill">{title}</span>
              {brief.window && (
                <span className="muted">
                  {fmtDate(brief.window.from)} — {fmtDate(brief.window.to)}
                </span>
              )}
              {risks.length > 0 && (
                <span className="ins-meta-pill">Рисков: {risks.length}</span>
              )}
              {opportunities.length > 0 && (
                <span className="ins-meta-pill">Возможностей: {opportunities.length}</span>
              )}
            </div>

            <h1 id={headingId} className="ins-doc-head__title">
              {brief.empty ? NO_SIGNALS : unent(brief.headline || ready.takeaway || title)}
            </h1>

            {!brief.empty && (brief.overview || ready.takeaway) && (
              <p className="brief-lead">
                {unent(brief.overview || ready.takeaway)}
              </p>
            )}
          </header>

          {/* Позиция Альфа-Банка (ЦМИ) */}
          {!brief.empty && bankItems.length > 0 && (
            <section className="ins-bank-spotlight" aria-label="Позиция Альфа-Банка">
              <div className="ins-bank-spotlight__head">
                <div className="ins-bank-spotlight__title">
                  <Landmark size={16} aria-hidden="true" />
                  <h2>Позиция Альфа-Банка</h2>
                </div>
                <span className="ins-bank-spotlight__badge">ЦМИ Альфа-Банка</span>
              </div>
              {bankItems.slice(0, 2).map((item, idx) => (
                <blockquote key={idx} className="bank-quote">
                  <div>{unent(item.text)}</div>
                </blockquote>
              ))}
            </section>
          )}

          {/* Главные сюжеты периода */}
          {!brief.empty && signals.length > 0 && (
            <section className="ins-sec ins-sec--clean">
              <div className="ins-sec__head">
                <h2>Главные сюжеты периода</h2>
              </div>
              <div className="executive-brief__signals">
                {signals.map((signal) => (
                  <SignalCard key={signal.id} signal={signal} brief={brief} />
                ))}
              </div>
            </section>
          )}

          {/* Риски и возможности в 2 колонки (как в разборе новости) */}
          {!brief.empty && (risks.length > 0 || opportunities.length > 0) && (
            <section className="ins-sec ins-sec--clean">
              <div className="ins-sec__head">
                <h2>Риски и возможности</h2>
              </div>
              <div className={risks.length > 0 && opportunities.length > 0 ? "ins-conseq ins-conseq--two" : "ins-conseq"}>
                {risks.length > 0 && (
                  <div className="ins-conseq__col">
                    <h3 className="col-title">
                      <span className="dot dot--risk" />
                      Риски
                    </h3>
                    <ul className="ins-claims">
                      {risks.map((r, i) => (
                        <li key={i} className="ins-claim">
                          <div className="ins-claim__text">{unent(r.text)}</div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {opportunities.length > 0 && (
                  <div className="ins-conseq__col">
                    <h3 className="col-title">
                      <span className="dot dot--opportunity" />
                      Возможности
                    </h3>
                    <ul className="ins-claims">
                      {opportunities.map((o, i) => (
                        <li key={i} className="ins-claim">
                          <div className="ins-claim__text">{unent(o.text)}</div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>

        {/* Правая закреплённая колонка — Поручения, AI и PDF (1-в-1 с разбором новости) */}
        <aside className="ins-rail no-print" aria-label="Поручения и экспорт сводки">
          <section className="ins-rail-card ins-rail-card--primary">
            <div className="ins-rail-card__eyebrow">
              <Zap size={13} aria-hidden="true" />
              <span>Главные шаги периода</span>
            </div>

            {actions.length > 0 ? (
              <div className="brief-rail-steps">
                {actions.slice(0, 3).map((a, idx) => {
                  const owner = (a.owner_role && OWNER[a.owner_role]) || a.owner_role || "Коллеге";
                  const inTasks = tasks.some(
                    (t) => t.company_id === brief.company_id && t.text === a.text && t.status !== "done"
                  );
                  return (
                    <div key={idx} className="brief-rail-step">
                      <p className="ins-rail-card__step">
                        <b>{owner}:</b> {unent(a.text)}
                      </p>
                      <button
                        type="button"
                        className={`ins-rail-btn ${idx === 0 ? "ins-rail-btn--primary" : ""} ${inTasks ? "is-done" : ""}`}
                        disabled={inTasks || addingTask}
                        onClick={() =>
                          void addTask({
                            company_id: brief.company_id,
                            text: a.text,
                            owner,
                            priority: a.priority || "medium",
                            event_id: a.events?.[0] || `brief_${brief.id}`,
                          })
                        }
                      >
                        {inTasks ? (
                          <>
                            <Check size={13} aria-hidden="true" />
                            <span>В задачах</span>
                          </>
                        ) : (
                          <>
                            <Plus size={13} aria-hidden="true" />
                            <span>Назначить задачу</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="small muted" style={{ margin: 0 }}>
                Срочных поручений за период нет.
              </p>
            )}
          </section>

          <section className="ins-rail-card">
            <div className="ins-rail-card__eyebrow">
              <Sparkles size={13} aria-hidden="true" />
              <span>Уточнить у AI</span>
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              Задайте вопрос по любому сюжету или попросите подготовить тезисы для совета директоров.
            </p>
            <button
              type="button"
              className="ins-rail-btn"
              onClick={() =>
                openChat(
                  `По сводке «${unent(brief.headline || title)}»: какие 3 главных приоритета для нашей компании на ближайшую неделю?`,
                  true
                )
              }
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>Обсудить сводку с AI</span>
            </button>
          </section>

          {brief.id && (
            <PdfDownloadLink
              className="ins-rail-btn"
              id="briefPdfBtn"
              href={`/api/v2/briefs/${encodeURIComponent(brief.id)}/pdf`}
            >
              <Download size={14} aria-hidden="true" />
              <span>Скачать отчёт PDF</span>
            </PdfDownloadLink>
          )}
        </aside>
      </div>
    </div>
  );
}

function SignalCard({ signal, brief }: {
  signal: BriefSignal;
  brief: PeriodBriefResponse;
}) {
  const bank = brief.bank || {};
  const promoted = signal.prominent_bank ? bank[signal.prominent_bank] : undefined;
  return (
    <article className="executive-brief__signal" data-impact={signal.impact}>
      <div className="executive-brief__tags">
        <ImpactTag impact={signal.impact} />
        {signal.effective_date && <span className="small muted">
          Изменение с {fmtDate(signal.effective_date + "T00:00:00")}
        </span>}
      </div>
      <h2>{unent(signal.headline)}</h2>
      {signal.explanation && !sameBriefText(signal.explanation, brief.overview) && <p>{unent(signal.explanation)}</p>}
      {signal.next_step && !brief.actions?.some((action) =>
        action.owner_role === signal.next_step?.owner_role && sameBriefText(action.text, signal.next_step?.text),
      ) && <p className="executive-brief__step">
        <b>{OWNER[signal.next_step.owner_role || ""] || "Что поручить"}</b> {unent(signal.next_step.text)}
      </p>}
      {promoted && !brief.bank_view?.length && <BriefBankQuote report={promoted} />}
      <BriefDisclosure label="Подробнее и источники">
        {signal.evidence?.map((evidence) => <p key={evidence}>{unent(evidence)}</p>)}
        <BriefSources brief={brief} events={signal.events}
          bank={signal.bank.filter((ref) => ref !== signal.prominent_bank || Boolean(brief.bank_view?.length))}
          excerpts />
        {signal.limitations?.map((item) => <p key={item} className="small muted">{unent(item)}</p>)}
      </BriefDisclosure>
    </article>
  );
}
