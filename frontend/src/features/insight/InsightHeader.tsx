import { useState } from "react";
import {
  Check,
  Copy,
  Crosshair,
  Mail,
  MessageSquare,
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
  onAddTopAction?: (action: InsightActionItem, due?: string) => Promise<void>;
  onDiscussManager?: (action: InsightActionItem) => void;
}

const OWNER_DATIVE: Record<string, string> = {
  cfo: "Финансовому директору",
  treasurer: "Казначейству",
  ceo: "Генеральному директору",
  accountant: "Бухгалтерии",
  owner: "Собственнику",
};

const decisionDateFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const shortDueFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

function formatDecisionDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : decisionDateFormat.format(date);
}

function suggestDue(priority?: string): { iso: string; label: string } {
  const now = new Date();
  const daysAhead = priority === "high" ? 2 : priority === "low" ? 10 : 5;
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysAhead));
  // Если выпало на выходной — переносим на ближайший рабочий день (понедельник)
  const day = target.getUTCDay();
  if (day === 6) target.setUTCDate(target.getUTCDate() + 2);
  if (day === 0) target.setUTCDate(target.getUTCDate() + 1);
  const iso = target.toISOString().slice(0, 10);
  const label = target.getUTCDay() === 5 && daysAhead <= 5
    ? "до пятницы"
    : `до ${shortDueFormat.format(target)}`;
  return { iso, label };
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
  onDiscussManager,
}: InsightHeaderProps) {
  const [draftOpen, setDraftOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const effectiveDates = insightEffectiveDates(insight);
  const impact = insightImpactText(insight);
  const suggestedDue = suggestDue(topAction?.priority);
  const taskDue = topActionTask?.due;
  const dueLabel = taskDue ? `до ${formatDecisionDate(taskDue)}` : suggestedDue.label;
  const ownerRole = topAction?.owner_role;
  const owner = topActionTask?.owner || (ownerRole && (OWNER[ownerRole] || ownerRole));
  const ownerDative = (ownerRole && OWNER_DATIVE[ownerRole]) || owner || "Коллеге";
  const condition = topAction && actionApplicability(topAction) === "conditional"
    ? unent(topAction.applicability?.condition || topAction.applicability_note)
    : "";
  const actionText = unent(topAction?.text);
  const actionLower = actionText
    ? actionText.charAt(0).toLowerCase() + actionText.slice(1).replace(/\.$/, "")
    : "";
  const colleagueDraft = topAction
    ? `Коллеги, по событию «${unent(event.title)}» (${companyName}):\n` +
      `Прошу ${actionLower} (${dueLabel}).\n` +
      `Контекст: ${impact}`
    : "";

  const handleCopyDraft = async () => {
    try {
      await navigator.clipboard.writeText(colleagueDraft);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard fallback
    }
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
            <span>Рекомендуемый следующий шаг</span>
          </div>
          {topAction ? (
            <div className="ins-exec-card__action-body">
              <p className="ins-exec-card__text">
                <b>{ownerDative}</b> — {actionLower} <b>{dueLabel}</b>.
              </p>
              {condition && !actionText.toLowerCase().includes(condition.toLowerCase()) && (
                <p className="ins-exec-card__meta"><b>Условие</b> {condition}</p>
              )}
              <div className="ins-exec-card__actions no-print">
                {onAddTopAction && (
                  <button
                    type="button"
                    className={`ins-exec-card__btn ${topActionTask ? "is-done" : ""}`}
                    disabled={Boolean(topActionTask) || addingTask}
                    onClick={() => onAddTopAction(topAction, suggestedDue.iso)}
                  >
                    {topActionTask ? (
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
                )}
                <button
                  type="button"
                  className="ins-exec-card__btn ins-exec-card__btn--secondary"
                  onClick={() => setDraftOpen((v) => !v)}
                >
                  <Mail size={13} aria-hidden="true" />
                  <span>Черновик коллеге</span>
                </button>
                {onDiscussManager && (
                  <button
                    type="button"
                    className="ins-exec-card__btn ins-exec-card__btn--secondary"
                    onClick={() => onDiscussManager(topAction)}
                  >
                    <MessageSquare size={13} aria-hidden="true" />
                    <span>Обсудить с менеджером</span>
                  </button>
                )}
              </div>
              {draftOpen && (
                <div className="ins-exec-card__draft no-print">
                  <div className="ins-exec-card__draft-head">
                    <span>Черновик сообщения ({ownerDative.toLowerCase()})</span>
                    <button
                      type="button"
                      className="ins-exec-card__draft-copy"
                      onClick={handleCopyDraft}
                    >
                      {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                      {copied ? "Скопировано" : "Скопировать"}
                    </button>
                  </div>
                  <p className="ins-exec-card__draft-body">{colleagueDraft}</p>
                </div>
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
