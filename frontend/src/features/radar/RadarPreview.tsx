import { MODEL_LEVEL, fmtDate, safeUrl, short, unent, whyLine } from "../../utils/format";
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
      <h3 className="preview__title">{unent(previewItem.event.title)}</h3>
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

      <div className="preview__block">
        <div className="preview__label">Почему это про вас</div>
        <p>{whyLine(previewItem)}</p>
      </div>

      {previewItem.event.triage && !previewItem.event.triage.business_relevant && (
        <div className="preview__block">
          <div className="preview__label">Проверка моделью</div>
          <p>
            Новость не про бизнес
            {previewItem.event.triage.evidence?.[0]
              ? `: «${short(previewItem.event.triage.evidence[0], 160)}»`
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
          <p className="small muted">
            Новость: «{short(previewItem.model_importance.evidence?.[0]?.quote || "", 200)}
            »
            <br />
            Компания: «{short(previewItem.model_importance.evidence?.[1]?.quote || "", 200)}
            »
          </p>
        </div>
      )}

      {previewItem.event.summary && (
        <div className="preview__block">
          <div className="preview__label">Суть</div>
          <p>{short(previewItem.event.summary, 460)}</p>
        </div>
      )}

      {(previewItem.event.factors || []).length > 0 && (
        <div className="chips">
          {previewItem.event.factors?.slice(0, 5).map((f, idx) => (
            <span key={idx} className="chip">
              {f.label}
            </span>
          ))}
        </div>
      )}

      <div className="preview__actions">
        <a className="btn" href={`#/event/${previewItem.event.id}`}>
          Полный разбор
        </a>
        <button
          className="btn btn--ghost"
          type="button"
          onClick={() => toggleSaved(previewItem)}
        >
          {isSaved(previewItem.event.id) ? "★ В избранном" : "☆ В избранное"}
        </button>
      </div>
    </div>
  );
}
