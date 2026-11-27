import { CalendarPlus, Check, Download, ExternalLink, ShieldCheck } from "lucide-react";
import { PdfDownloadLink } from "../../components/Widgets/PdfDownloadLink";
import { CONF, fmtDate, safeUrl, SEV, unent } from "../../utils/format";
import { ImpactTag } from "../../components/Widgets/Badges";
import type {
  EventCard,
  EvidenceRecord,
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
}: InsightHeaderProps) {
  // Постоянный бейдж статуса разбора (не исчезает, в отличие от тоста)
  const statusPill =
    insight.status === "draft"
      ? {
          cls: "draft",
          label: "Предварительный разбор",
          tip: "Разбор собран по правилам, AI уточняет его в фоне",
        }
      : insight.mode === "llm"
        ? {
            cls: "llm",
            label: "Проверено AI + критиком",
            tip: "Разбор уточнён AI и прошёл самопроверку по источникам",
          }
        : {
            cls: "rules",
            label: "Правила (AI недоступен)",
            tip: "Разбор собран по правилам: AI недоступен",
          };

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
        <span
          className={`ins-meta-pill ins-mode-pill ins-mode-pill--${statusPill.cls}`}
          title={statusPill.tip}
        >
          {statusPill.label}
        </span>
      </div>

      {insight.what_happened?.summary && (
        <p className="ins-doc-head__lead">{unent(insight.what_happened.summary)}</p>
      )}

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
