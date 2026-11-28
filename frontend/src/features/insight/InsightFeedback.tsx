import { ThumbsDown, ThumbsUp } from "lucide-react";
import type { useInsightFeedback } from "./useInsightFeedback";

interface InsightFeedbackProps {
  companyName: string;
  feedback: ReturnType<typeof useInsightFeedback>;
}

export function InsightFeedback({ companyName, feedback }: InsightFeedbackProps) {
  const {
    canRate,
    busy,
    loadFailed,
    retry,
    feedbackRating,
    feedbackDisabled,
    handleFeedback,
  } = feedback;
  return (
    <div className="ins-feedback-card no-print">
      <div className="ins-feedback-card__copy">
        <b>Был ли этот разбор полезен для вас?</b>
        <span>
          {canRate
            ? `Оценка сохраняется в профиле и влияет на порядок рекомендаций для «${companyName}»`
            : "Вы открыли компанию вне своего профиля — выберите одну из своих компаний вверху, чтобы оценивать разборы."}
        </span>
        {canRate && loadFailed && (
          <span role="status">
            Не удалось загрузить оценку.{" "}
            <button type="button" className="btn btn--ghost" onClick={() => void retry()}>
              Повторить
            </button>
          </span>
        )}
      </div>
      {canRate && (
        <div
          className="ins-feedback-card__btns"
          role="group"
          aria-label="Оценить полезность разбора"
          aria-busy={busy}
        >
          <button
            type="button"
            aria-pressed={feedbackRating === 1}
            disabled={feedbackDisabled}
            className={`ins-fb-btn ${feedbackRating === 1 ? "is-good" : ""}`}
            onClick={() => handleFeedback(1)}
          >
            <ThumbsUp size={15} aria-hidden="true" />
            <span>Полезно</span>
          </button>
          <button
            type="button"
            aria-pressed={feedbackRating === -1}
            disabled={feedbackDisabled}
            className={`ins-fb-btn ${feedbackRating === -1 ? "is-bad" : ""}`}
            onClick={() => handleFeedback(-1)}
          >
            <ThumbsDown size={15} aria-hidden="true" />
            <span>Не про мой бизнес</span>
          </button>
        </div>
      )}
    </div>
  );
}
