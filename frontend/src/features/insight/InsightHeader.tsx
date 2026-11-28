import { ExternalLink } from "lucide-react";
import { fmtDate, safeUrl, unent } from "../../utils/format";
import { ImpactTag } from "../../components/Widgets/Badges";
import { insightDisplayTitle, insightEffectiveDates, insightImpactText } from "./insightDecision";
import type { EventCard, InsightReport } from "../../types/api";

interface InsightHeaderProps {
  companyName: string;
  insight: InsightReport;
  event: EventCard;
}

const decisionDateFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function formatDecisionDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : decisionDateFormat.format(date);
}

export function InsightHeader({
  insight,
  event,
}: InsightHeaderProps) {
  const effectiveDates = insightEffectiveDates(insight);
  const impact = insightImpactText(insight);
  const basis = unent(insight.business_signal?.basis || insight.why_it_matters?.[0]?.text || "");
  const horizonClean = insight.horizon ? String(insight.horizon).replace(/\s*\(.*\)\s*$/, "") : "";

  return (
    <header className="ins-brief-head">
      <div className="ins-brief-head__meta">
        <ImpactTag impact={insight.impact} />
        {event.link ? (
          <a
            className="muted"
            href={safeUrl(event.link)}
            target="_blank"
            rel="noopener noreferrer"
            style={{ display: "inline-flex", alignItems: "center", gap: 4, textDecoration: "none" }}
            title="Открыть первоисточник"
          >
            <span>
              {event.source_tag || "Источник СМИ"}
              {event.published ? `, ${fmtDate(event.published)}` : ""}
            </span>
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        ) : (
          <span className="muted">
            {event.source_tag || "Источник СМИ"}
            {event.published ? `, ${fmtDate(event.published)}` : ""}
          </span>
        )}
        {effectiveDates.length > 0 && (
          <span className="ins-meta-pill">
            С {effectiveDates.map(formatDecisionDate).join(", ")}
          </span>
        )}
        {horizonClean && <span className="ins-meta-pill">Горизонт: {horizonClean}</span>}
      </div>

      <h1 className="ins-doc-head__title">
        {insightDisplayTitle(insight.business_signal?.headline || insight.headline, insight.impact)}
      </h1>

      {/* 3 ключевых тезиса с жирными якорями */}
      <ul className="ins-tldr" aria-label="Ключевые тезисы">
        <li>
          <b>Что изменилось:</b> {unent(event.title)}
        </li>
        <li>
          <b>Влияние на бизнес:</b> {impact}
        </li>
        {basis && basis.toLowerCase() !== impact.toLowerCase() && (
          <li>
            <b>Основание по профилю:</b> {basis}
          </li>
        )}
      </ul>
    </header>
  );
}
