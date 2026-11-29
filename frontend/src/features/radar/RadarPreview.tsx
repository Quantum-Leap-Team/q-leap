import { useState, type FormEvent } from "react";
import { ArrowUp, Sparkles } from "lucide-react";
import { MODEL_LEVEL, fmtDate, safeUrl, newsHeadline, short, unent, whyLine } from "../../utils/format";
import { ImpactTag } from "../../components/Widgets/Badges";
import { EventCardFinancialStrip } from "../decision/FinancialDecision";
import { useAppStore } from "../../store/useAppStore";
import type { ScoredEventItem } from "../../types/api";

interface RadarPreviewProps {
  previewItem: ScoredEventItem;
  setPreviewEventId: (eventId: string | null) => void;
  toggleSaved: (item: ScoredEventItem) => boolean;
  isSaved: (eventId: string) => boolean;
}

export function RadarPreview({
  previewItem,
  setPreviewEventId,
  toggleSaved,
  isSaved,
}: RadarPreviewProps) {
  const [summaryFull, setSummaryFull] = useState(false);
  const [evidenceFull, setEvidenceFull] = useState(false);
  const [aiQuestion, setAiQuestion] = useState("");
  const openChat = useAppStore((s) => s.openChat);

  const handleAskAi = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = aiQuestion.trim();
    const prompt = trimmed
      ? `По новости «${short(unent(previewItem.event.title), 100)}»: ${trimmed}`
      : `Объясни коротко, как новость «${short(unent(previewItem.event.title), 100)}» повлияет на нашу компанию и что сделать в первую очередь?`;
    openChat(prompt, true);
    setAiQuestion("");
  };
  const rawTitle = unent(previewItem.event.title || "").trim();
  const headline = newsHeadline(previewItem);
  const rawSummary = unent(previewItem.event.summary || "").replace(/\s+/g, " ").trim();
  // Убираем дублирование заголовка в начале «Сути»
  let cleanSummary = rawSummary;
  for (const dup of [rawTitle, headline]) {
    if (!dup) continue;
    const normDup = dup.replace(/[.!?…]+$/, "").trim();
    if (normDup.length > 15 && cleanSummary.toLowerCase().startsWith(normDup.toLowerCase())) {
      cleanSummary = cleanSummary.slice(normDup.length).replace(/^[\s.:;—–-]+/, "").trim();
    }
  }
  const extraDetail = unent(
    previewItem.business_signal?.effect ||
    previewItem.priority_justification ||
    ""
  ).trim();
  const summary = [cleanSummary, extraDetail && !cleanSummary.includes(extraDetail) ? extraDetail : ""]
    .filter(Boolean)
    .join(" ");
  const evidence = previewItem.model_importance?.evidence || [];
  return (
    <div className="preview">
      <div className="preview__head">
        <ImpactTag impact={previewItem.impact} />
        <button
          className="preview__close"
          type="button"
          aria-label="Закрыть предпросмотр"
          onClick={() => setPreviewEventId(null)}
        >
          ×
        </button>
      </div>
      <h3 className="preview__title">{newsHeadline(previewItem)}</h3>
      <div className="small muted">
        {previewItem.event.is_synthetic
          ? "Демо-событие"
          : previewItem.event.source_tag || ""}
        , {fmtDate(previewItem.event.published)}
        {previewItem.event.link && (
          <>
            ,{" "}
            <a
              href={safeUrl(previewItem.event.link)}
              target="_blank"
              rel="noopener noreferrer"
            >
              оригинал ↗
            </a>
          </>
        )}
      </div>

      <EventCardFinancialStrip fi={previewItem.financial_impact} inPreview />

      <div className="preview__actions">
        <a className="btn btn--small" href={`#/event/${previewItem.event.id}`}>
          Полный разбор
        </a>
        <button
          className="btn btn--small btn--ghost"
          type="button"
          onClick={() => toggleSaved(previewItem)}
        >
          {isSaved(previewItem.event.id) ? "★ В избранном" : "☆ В избранное"}
        </button>
      </div>

      <div className="preview__block">
        <div className="preview__label">Почему это про вас</div>
        <p>{unent(previewItem.business_signal?.basis || whyLine(previewItem))}</p>
      </div>

      {previewItem.event.triage && !previewItem.event.triage.business_relevant && (
        <div className="preview__block">
          <div className="preview__label">Проверка моделью</div>
          <p>
            Новость не про бизнес
            {previewItem.event.triage.evidence?.[0]
              ? `: «${short(previewItem.event.triage.evidence[0], 100)}»`
              : ""}
          </p>
        </div>
      )}

      {previewItem.model_importance && (
        <div className="preview__block">
          <div className="preview__label">
            Важность по оценке модели —{" "}
            {MODEL_LEVEL[previewItem.model_importance.level] ||
              previewItem.model_importance.level}
          </div>
          <p>{previewItem.model_importance.reason}</p>
          {evidence.length > 0 && (
            <>
              <button
                type="button"
                className="preview__more"
                onClick={() => setEvidenceFull((v) => !v)}
              >
                {evidenceFull ? "Скрыть обоснование" : "Показать обоснование"}
              </button>
              {evidenceFull && (
                <p className="small muted">
                  Новость: «
                  {short(previewItem.model_importance.evidence?.[0]?.quote || "", 200)}
                  »
                  <br />
                  Компания: «
                  {short(previewItem.model_importance.evidence?.[1]?.quote || "", 200)}
                  »
                </p>
              )}
            </>
          )}
        </div>
      )}

      {summary && (
        <div className="preview__block">
          <div className="preview__label">Суть</div>
          <p>{summaryFull ? summary : short(summary, 420)}</p>
          {summary.length > 420 && (
            <button
              type="button"
              className="preview__more"
              onClick={() => setSummaryFull((v) => !v)}
            >
              {summaryFull ? "Свернуть" : "Показать полностью"}
            </button>
          )}
        </div>
      )}

      <form className="item__ai-ask" onSubmit={handleAskAi}>
        <Sparkles size={13} className="item__ai-ask-ico" aria-hidden="true" />
        <input
          type="text"
          className="item__ai-ask-input"
          value={aiQuestion}
          onChange={(e) => setAiQuestion(e.target.value)}
          placeholder="Уточнить у AI по этой новости…"
          aria-label="Уточнить у AI по этой новости"
        />
        <button
          type="submit"
          className="item__ai-ask-btn"
          title="Спросить у AI-ассистента"
          aria-label="Спросить у AI"
        >
          <ArrowUp size={13} aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
