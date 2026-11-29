import { useState } from "react";
import {
  Check,
  Copy,
  Download,
  Mail,
  MessageSquare,
  Plus,
  Zap,
} from "lucide-react";
import { OWNER, unent } from "../../utils/format";
import { PdfDownloadLink } from "../../components/Widgets/PdfDownloadLink";
import { actionApplicability, insightImpactText } from "./insightDecision";
import type {
  EventCard,
  InsightActionItem,
  InsightReport,
  TaskRecord,
} from "../../types/api";

interface InsightActionRailProps {
  companyName: string;
  insight: InsightReport;
  event: EventCard;
  topAction?: InsightActionItem;
  topActionTask?: TaskRecord;
  addingTask?: boolean;
  onAddTopAction: (action: InsightActionItem, due?: string) => Promise<void>;
  onDiscussManager: (action?: InsightActionItem) => void;
  children?: React.ReactNode;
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
  const day = target.getUTCDay();
  if (day === 6) target.setUTCDate(target.getUTCDate() + 2);
  if (day === 0) target.setUTCDate(target.getUTCDate() + 1);
  const iso = target.toISOString().slice(0, 10);
  const label = target.getUTCDay() === 5 && daysAhead <= 5
    ? "до пятницы"
    : `до ${shortDueFormat.format(target)}`;
  return { iso, label };
}

export function InsightActionRail({
  companyName,
  insight,
  event,
  topAction,
  topActionTask,
  addingTask,
  onAddTopAction,
  onDiscussManager,
  children,
}: InsightActionRailProps) {
  const [draftOpen, setDraftOpen] = useState(false);
  const [copied, setCopied] = useState(false);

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
      // ignore
    }
  };

  return (
    <aside className="ins-rail no-print" aria-label="Действия и быстрые вопросы">
      {/* Карточка главного шага */}
      <section className="ins-rail-card ins-rail-card--primary">
        <div className="ins-rail-card__eyebrow">
          <Zap size={13} aria-hidden="true" />
          <span>Рекомендуемый шаг</span>
        </div>

        {topAction ? (
          <>
            <p className="ins-rail-card__step">
              <b>{ownerDative}</b> — {actionLower} <b>{dueLabel}</b>.
            </p>
            {condition && !actionText.toLowerCase().includes(condition.toLowerCase()) && (
              <p className="ins-rail-card__cond">Условие: {condition}</p>
            )}

            <div className="ins-rail-actions">
              <button
                type="button"
                className={`ins-rail-btn ins-rail-btn--primary ${topActionTask ? "is-done" : ""}`}
                disabled={Boolean(topActionTask) || addingTask}
                onClick={() => onAddTopAction(topAction, suggestedDue.iso)}
              >
                {topActionTask ? (
                  <>
                    <Check size={14} aria-hidden="true" />
                    <span>В задачах</span>
                  </>
                ) : (
                  <>
                    <Plus size={14} aria-hidden="true" />
                    <span>Назначить задачу</span>
                  </>
                )}
              </button>

              <button
                type="button"
                className="ins-rail-btn"
                aria-expanded={draftOpen}
                onClick={() => setDraftOpen((v) => !v)}
              >
                <Mail size={14} aria-hidden="true" />
                <span>Черновик коллеге</span>
              </button>

              <button
                type="button"
                className="ins-rail-btn"
                onClick={() => onDiscussManager(topAction)}
              >
                <MessageSquare size={14} aria-hidden="true" />
                <span>Обсудить с менеджером</span>
              </button>
            </div>

            {draftOpen && (
              <div className="ins-exec-card__draft">
                <div className="ins-exec-card__draft-head">
                  <span>Сообщение ({ownerDative.toLowerCase()})</span>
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
          </>
        ) : (
          <>
            <p className="small muted" style={{ margin: "0 0 10px" }}>
              По этому событию пока нет срочного поручения.
            </p>
            <button
              type="button"
              className="ins-rail-btn"
              onClick={() => onDiscussManager()}
            >
              <MessageSquare size={14} aria-hidden="true" />
              <span>Обсудить с менеджером</span>
            </button>
          </>
        )}
      </section>

      {/* Вторая карточка в правой колонке — AI-уточнения по разбору */}
      {children}

      {/* Кнопка скачивания PDF в самом низу правой колонки */}
      <PdfDownloadLink
        className="ins-rail-btn"
        id="reportBtn"
        href={`/api/v2/insights/${encodeURIComponent(insight.id)}/pdf`}
      >
        <Download size={14} aria-hidden="true" />
        <span>Скачать отчёт PDF</span>
      </PdfDownloadLink>
    </aside>
  );
}
