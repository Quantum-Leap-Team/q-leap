import React, { useEffect, useState } from "react";
import { Check } from "lucide-react";

// ------------------------------------------------------------- Ход ответа агента
// Поэтапные статусы вместо одного спиннера (хаб-задача #14, обратная связь
// с демо). Формулировки честно описывают реальный конвейер /api/v2/assist
// (поиск новостей и отчётов ЦМИ -> отбор релевантных источников -> синтез
// ответа со ссылками); появление строк по времени — это индикатор процесса
// ожидания, а не отчёт о фактах, поэтому без выдуманных данных и цифр.
const THINKING_STEPS: Array<[string, number]> = [
  ["Ищу новости и аналитику Альфа-Банка по вопросу", 0],
  ["Отбираю релевантные источники", 4],
  ["Формулирую ответ со ссылками", 9],
];

export const AgentThinking: React.FC<{ startedAt: number }> = ({ startedAt }) => {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const elapsed = Math.max(0, Math.round((nowMs - startedAt) / 1000));
  const activeIdx = THINKING_STEPS.reduce(
    (acc, [, after], i) => (elapsed >= after ? i : acc),
    0
  );

  return (
    <div className="chat__steps" role="status" aria-live="polite">
      {THINKING_STEPS.slice(0, activeIdx + 1).map(([label], i) => {
        const done = i < activeIdx;
        return (
          <div
            key={label}
            className={`chat__steps-row${done ? " chat__steps-row--done" : ""}`}
          >
            <span className={`chat__steps-ico${done ? " chat__steps-ico--done" : ""}`}>
              {done ? (
                <Check size={13} aria-hidden="true" />
              ) : (
                <span className="spinner" aria-hidden="true" />
              )}
            </span>
            <span>{label}</span>
            {!done && <span className="chat__steps-t">{elapsed} с</span>}
          </div>
        );
      })}
    </div>
  );
};
