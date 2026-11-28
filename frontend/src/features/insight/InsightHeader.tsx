import {
  Check,
  Crosshair,
  Plus,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { CONF, fmtDate, OWNER, SEV, unent } from "../../utils/format";
import { ImpactTag } from "../../components/Widgets/Badges";
import { actionApplicability, insightDisplayTitle, insightEffectiveDates, insightImpactText } from "./insightDecision";
import type {
  EventCard,
  EvidenceRecord,
  InsightActionItem,
  InsightReport,
  TaskRecord,
} from "../../types/api";

interface InsightHeaderProps {
  companyName: string;
  insight: InsightReport;
  event: EventCard;
  usedEvidence: [string, EvidenceRecord][];
  topAction?: InsightActionItem;
  topActionTask?: TaskRecord;
  addingTask?: boolean;
  onAddTopAction?: (action: InsightActionItem) => Promise<void>;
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
  companyName,
  insight,
  event,
  usedEvidence,
  topAction,
  topActionTask,
  addingTask,
  onAddTopAction,
}: InsightHeaderProps) {
  const effectiveDates = insightEffectiveDates(insight);
  const impact = insightImpactText(insight);
  const taskDue = topActionTask?.due;
  const ownerRole = topAction?.owner_role;
  const owner = topActionTask?.owner || (ownerRole && (OWNER[ownerRole] || ownerRole));
  const condition = topAction && actionApplicability(topAction) === "conditional"
    ? unent(topAction.applicability?.condition || topAction.applicability_note)
    : "";
  const actionText = unent(topAction?.text);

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
      </div>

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

      <h1 className="ins-doc-head__title">
        {insightDisplayTitle(insight.business_signal?.headline || insight.headline, insight.impact)}
      </h1>

      <div className="ins-exec-strip" aria-label="Краткий разбор">
        <div className="ins-exec-card">
          <div className="ins-exec-card__label">
            <Sparkles size={13} aria-hidden="true" />
            <span>Что изменилось</span>
          </div>
          <p className="ins-exec-card__text">{unent(event.title)}</p>
          {effectiveDates.length > 0 && (
            <p className="ins-exec-card__meta">
              <b>Вступление в силу</b>{" "}
              {effectiveDates.map((date, index) => (
                <span key={date}>
                  {index > 0 && ", "}
                  <time dateTime={date}>{formatDecisionDate(date)}</time>
                </span>
              ))}
            </p>
          )}
        </div>

        <div className="ins-exec-card">
          <div className="ins-exec-card__label">
            <Crosshair size={13} aria-hidden="true" />
            <span>Как это влияет на компанию</span>
          </div>
          <p className="ins-exec-card__text">{impact}</p>
        </div>

        <div className="ins-exec-card ins-exec-card--action">
          <div className="ins-exec-card__label">
            <Zap size={13} aria-hidden="true" />
            <span>Что сделать</span>
          </div>
          {topAction ? (
            <div className="ins-exec-card__action-body">
              <p className="ins-exec-card__text">{actionText}</p>
              {condition && !actionText.toLowerCase().includes(condition.toLowerCase()) && (
                <p className="ins-exec-card__meta"><b>Условие</b> {condition}</p>
              )}
              <div className="ins-exec-card__meta">
                <p><b>Исполнитель</b> {owner || "не указан"}</p>
                <p>
                  <b>Срок задачи</b>{" "}
                  {taskDue ? <time dateTime={taskDue}>{formatDecisionDate(taskDue)}</time> : "пока не задан"}
                </p>
              </div>
              {onAddTopAction && (
                <button
                  type="button"
                  className={`ins-exec-card__btn no-print ${topActionTask ? "is-done" : ""}`}
                  disabled={Boolean(topActionTask) || addingTask}
                  onClick={() => onAddTopAction(topAction)}
                >
                  {topActionTask ? (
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
              Рекомендация пока не сформирована.
            </p>
          )}
        </div>
      </div>
    </header>
  );
}
