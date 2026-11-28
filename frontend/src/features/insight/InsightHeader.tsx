import {
  CalendarPlus,
  Check,
  Crosshair,
  Download,
  ExternalLink,
  Plus,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { PdfDownloadLink } from "../../components/Widgets/PdfDownloadLink";
import { CONF, fmtDate, OWNER, safeUrl, SEV, short, unent } from "../../utils/format";
import { ImpactTag } from "../../components/Widgets/Badges";
import type {
  EventCard,
  EvidenceRecord,
  InsightActionItem,
  InsightReport,
  InsightClaim,
} from "../../types/api";

interface InsightHeaderProps {
  companyName: string;
  insight: InsightReport;
  event: EventCard;
  usedEvidence: [string, EvidenceRecord][];
  reminded: boolean;
  handleRemindCalendar: () => Promise<void>;
  facts: InsightClaim[];
  renderClaimList: (
    claims: InsightClaim[],
    fallbackOrigin: string
  ) => React.JSX.Element | null;
  topAction?: InsightActionItem;
  topActionInTasks?: boolean;
  addingTask?: boolean;
  onAddTopAction?: (action: InsightActionItem) => Promise<void>;
}

export function InsightHeader({
  companyName,
  insight,
  event,
  usedEvidence,
  reminded,
  handleRemindCalendar,
  facts,
  renderClaimList,
  topAction,
  topActionInTasks,
  addingTask,
  onAddTopAction,
}: InsightHeaderProps) {
  const whatChanged =
    insight.what_happened?.summary ||
    facts[0]?.text ||
    event.summary ||
    event.title;

  const channelLabels = (insight.relevance?.reasons || [])
    .map((r) => r.label)
    .filter((x): x is string => Boolean(x))
    .slice(0, 3);
  const cpHits = insight.counterparty_impact || [];
  const cpRoles = Array.from(
    new Set(cpHits.map((c) => c.relation).filter((x): x is string => Boolean(x)))
  );

  const contourSummary = (() => {
    const parts: string[] = [];
    if (channelLabels.length > 0) {
      parts.push(channelLabels.join(" · "));
    }
    if (cpHits.length > 0) {
      const rolesStr = cpRoles.length ? ` (${cpRoles.join(", ")})` : "";
      parts.push(`Затронуто связей: ${cpHits.length}${rolesStr}`);
    }
    if (!parts.length && insight.why_it_matters?.[0]?.text) {
      parts.push(short(unent(insight.why_it_matters[0].text), 110));
    }
    return parts.join(" — ") || "Косвенное влияние через отраслевой профиль компании";
  })();

  return (
    <header className="ins-doc-head">
      <div className="ins-doc-head__eyebrow">
        <span className="ins-doc-head__comp">
          {companyName}
          <span className="muted"> ({insight.company.id})</span>
        </span>
        {insight.role_label && <span>{insight.role_label}</span>}
        <span>
          {event.is_synthetic ? "Демо-сценарий" : event.source_tag || "Источник СМИ"}
          {event.published ? `, ${fmtDate(event.published)}` : ""}
        </span>
        {event.link && (
          <a
            className="ins-doc-head__ext"
            href={safeUrl(event.link)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Первоисточник <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </div>

      <h1 className="ins-doc-head__title">{unent(insight.headline)}</h1>

      <div className="ins-kpis-row">
        <ImpactTag impact={insight.impact} />
        {insight.severity && (
          <span className="ins-meta-pill">
            Значимость: {(SEV[insight.severity] || insight.severity).toLowerCase()}
          </span>
        )}
        {insight.horizon && (
          <span className="ins-meta-pill">
            Горизонт: {String(insight.horizon).replace(/\s*\(.*\)\s*$/, "")}
          </span>
        )}
        <span
          className="ins-meta-pill ins-meta-pill--trust"
          title={(insight.confidence?.reasons || []).join("\n")}
        >
          <ShieldCheck size={13} aria-hidden="true" />
          {insight.mode === "llm" ? (
            <>
              Обоснованность: {(CONF[insight.confidence?.level] || "Средняя").toLowerCase()}{" "}
              ({usedEvidence.length}{" "}
              {usedEvidence.length === 1
                ? "источник"
                : usedEvidence.length < 5
                  ? "источника"
                  : "источников"}
              )
            </>
          ) : (
            <>
              Проверено по источникам: {usedEvidence.length}{" "}
              {usedEvidence.length === 1
                ? "сноска"
                : usedEvidence.length < 5
                  ? "сноски"
                  : "сносок"}
            </>
          )}
        </span>
      </div>

      {/* Выжимка за 5 секунд (Dataminr Pulse style Executive Strip) */}
      <div className="ins-exec-strip" aria-label="Суть отчёта за 5 секунд">
        <div className="ins-exec-card">
          <div className="ins-exec-card__label">
            <Sparkles size={13} aria-hidden="true" />
            <span>Что произошло</span>
          </div>
          <p className="ins-exec-card__text">{unent(whatChanged)}</p>
        </div>

        <div className="ins-exec-card">
          <div className="ins-exec-card__label">
            <Crosshair size={13} aria-hidden="true" />
            <span>Где задело бизнес</span>
          </div>
          <p className="ins-exec-card__text">{contourSummary}</p>
        </div>

        <div className="ins-exec-card ins-exec-card--action">
          <div className="ins-exec-card__label">
            <Zap size={13} aria-hidden="true" />
            <span>
              Главный шаг сейчас
              {topAction?.owner_role
                ? ` · ${OWNER[topAction.owner_role] || topAction.owner_role}`
                : ""}
            </span>
          </div>
          {topAction ? (
            <div className="ins-exec-card__action-body">
              <p className="ins-exec-card__text">{short(unent(topAction.text), 135)}</p>
              {onAddTopAction && (
                <button
                  type="button"
                  className={`ins-exec-card__btn no-print ${topActionInTasks ? "is-done" : ""}`}
                  disabled={topActionInTasks || addingTask}
                  onClick={() => onAddTopAction(topAction)}
                >
                  {topActionInTasks ? (
                    <>
                      <Check size={13} aria-hidden="true" />
                      <span>В задачах</span>
                    </>
                  ) : (
                    <>
                      <Plus size={13} aria-hidden="true" />
                      <span>В задачи</span>
                    </>
                  )}
                </button>
              )}
            </div>
          ) : (
            <p className="ins-exec-card__text muted">
              Срочных действий не требуется — держите ситуацию на контроле.
            </p>
          )}
        </div>
      </div>

      {/* Заметная панель действий внутри шапки документа */}
      <div className="ins-doc-head__toolbar no-print">
        <PdfDownloadLink
          className="btn ins-doc-btn ins-doc-btn--primary"
          id="reportBtn"
          href={`/api/v2/insights/${encodeURIComponent(insight.id)}/pdf`}
        >
          <Download size={16} aria-hidden="true" />
          <span>Скачать отчёт PDF</span>
        </PdfDownloadLink>

        <button
          type="button"
          className={`ins-doc-btn ${reminded ? "is-done" : ""}`}
          onClick={handleRemindCalendar}
          disabled={reminded}
        >
          {reminded ? (
            <Check size={16} aria-hidden="true" />
          ) : (
            <CalendarPlus size={16} aria-hidden="true" />
          )}
          <span>{reminded ? "Добавлено в календарь" : "Напомнить в календаре"}</span>
        </button>
      </div>

      {(facts.length > 0 || (insight.what_happened?.unknowns || []).length > 0) && (
        <details className="ins-subtle-fold">
          <summary>
            {facts.length
              ? `Факты из первоисточника (${facts.length})`
              : "Ограничения данных"}
          </summary>
          <div className="ins-subtle-fold__body">
            {facts.length > 0 && renderClaimList(facts, "fact")}
            {(insight.what_happened?.unknowns || []).length > 0 && (
              <div className="ins-caveat">
                <b>Требует уточнения:</b>{" "}
                {insight.what_happened.unknowns.map(unent).join("; ")}
              </div>
            )}
          </div>
        </details>
      )}
    </header>
  );
}
