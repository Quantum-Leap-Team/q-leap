import { useState } from "react";
import { MODEL_LEVEL, fmtDate, safeUrl, scoredEventHeadline, short, unent, whyLine } from "../../utils/format";
import { ImpactTag } from "../../components/Widgets/Badges";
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
  const summary = previewItem.event.summary || "";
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
      <h3 className="preview__title">{scoredEventHeadline(previewItem)}</h3>
      <div className="small muted">
        {previewItem.event.is_synthetic
          ? "Демо-событие"
          : previewItem.event.source_tag || ""}
        , {fmtDate(previewItem.event.published)}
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
          <p>{summaryFull ? summary : short(summary, 220)}</p>
          {summary.length > 220 && (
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
    </div>
  );
}
