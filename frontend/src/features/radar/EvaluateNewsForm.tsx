import type { Dispatch, SetStateAction } from "react";

interface EvaluateNewsFormProps {
  ownOpen: boolean;
  ownText: string;
  setOwnText: Dispatch<SetStateAction<string>>;
  ownResult: string;
  ownSubmitting: boolean;
  handleEvaluateOwnNews: () => Promise<void>;
}

export function EvaluateNewsForm({
  ownOpen,
  ownText,
  setOwnText,
  ownResult,
  ownSubmitting,
  handleEvaluateOwnNews,
}: EvaluateNewsFormProps) {
  return (
    <>
      {ownOpen && (
        <div className="panel check-own" id="ownBox">
          <div className="panel__title">Проверить свою новость</div>
          <p className="small muted" style={{ marginBottom: 10 }}>
            Вставьте ссылку на статью или текст новости: сервис оценит, как она касается
            вашей компании, и подготовит разбор.
          </p>
          <textarea
            id="ownText"
            placeholder="https://… или текст: Правительство вводит пошлину 15% на импорт одежды и обуви из Китая с 1 января…"
            value={ownText}
            onChange={(e) => setOwnText(e.target.value)}
          />
          <div className="check-own__row">
            <span className="small muted">{ownResult}</span>
            <button
              className="btn"
              id="ownBtn"
              type="button"
              disabled={ownSubmitting}
              onClick={handleEvaluateOwnNews}
            >
              {ownSubmitting ? "Оцениваю…" : "Оценить влияние"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
