import React, { useState } from "react";
import type { AssistResponse } from "../../types/api";
import { type ChatLogEntry } from "../../utils/chatStorage";
import { safeUrl, short, unent } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";

const COMPACT_LIMIT = 260;

export const ChatAnswerBlock: React.FC<{
  entry: ChatLogEntry;
  defaultExpanded?: boolean;
}> = ({ entry, defaultExpanded = false }) => {
  const openDrawer = useAppStore((s) => s.openDrawer);
  const [expanded, setExpanded] = useState(defaultExpanded);

  if (entry.error) {
    return (
      <div className="chat__a chat__a--err">Не удалось получить ответ: {entry.error}</div>
    );
  }
  const r = entry.r;
  if (!r) return null;

  const byN: Record<string, AssistResponse["sources"][0]> = Object.fromEntries(
    (r.sources || []).map((x) => [String(x.n), x])
  );

  // Контекст утверждения вокруг цитаты — чтобы шторка подсветила
  // относящееся к вопросу предложение источника
  const claimAround = (n: string, len = 240) => {
    const text = unent(r.answer);
    const i = text.indexOf(`[${n}]`);
    if (i < 0) return text.slice(0, len);
    const start = Math.max(0, i - Math.floor(len / 2));
    return text.slice(start, start + len);
  };

  // Клик/Enter по [n] открывает первоисточник в шторке — тот же UX,
  // что у цитат в разборе события (InlineCitations)
  const openSource = (n: string) => {
    const src = byN[n];
    if (!src) return;
    openDrawer({
      kind: "evidence",
      title: unent(src.title),
      evidenceId: `Чат · источник ${src.n}`,
      evidence: {
        type: src.type === "bank" ? "bank_research" : "news",
        title: src.title,
        text: src.quote,
        source: src.source,
        date: src.date ? String(src.date).slice(0, 10) : undefined,
        link: src.link,
        event_id: src.event_id,
      },
      claimText: claimAround(n),
    });
  };

  const fullText = unent(r.answer);
  // Сворачиваем только старые длинные ответы в истории чата; последний свежий ответ всегда раскрыт чисто
  const isLong = !defaultExpanded && fullText.length > COMPACT_LIMIT;
  const visibleText = isLong && !expanded ? short(fullText, COMPACT_LIMIT) : fullText;

  // Split answer by [n] citation markers and newlines
  const parts = visibleText.split(/(\[\d+\])/g);

  return (
    <div className="chat__a">
      <div className="chat__a-body">
        {parts.map((part, idx) => {
          const m = part.match(/^\[(\d+)\]$/);
          if (m) {
            const src = byN[m[1]];
            // маркер без источника не прячем — оставляем как текст
            if (!src) {
              return <React.Fragment key={idx}>{part}</React.Fragment>;
            }
            return (
              <sup
                key={idx}
                className={`cite cite--${src.type === "bank" ? "bank" : "news"}`}
                tabIndex={0}
                role="button"
                title={`${short(src.title, 90)} — нажмите, чтобы открыть источник`}
                onClick={() => openSource(m[1])}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openSource(m[1]);
                  }
                }}
              >
                {m[1]}
              </sup>
            );
          }
          return <React.Fragment key={idx}>{part}</React.Fragment>;
        })}
      </div>

      {isLong && (
        <button
          type="button"
          className="chat__more-btn"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Свернуть ответ" : "Показать полностью"}
        </button>
      )}

      {(r.sources || []).length > 0 && (
        <details className="chat__src">
          <summary>Источники ({r.sources.length})</summary>
          <ol>
            {r.sources.map((x) => (
              <li key={x.n}>
                <span
                  className={`cite cite--${x.type === "bank" ? "bank" : "news"}`}
                  title="Открыть источник"
                  tabIndex={0}
                  role="button"
                  onClick={() => openSource(String(x.n))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openSource(String(x.n));
                    }
                  }}
                >
                  {x.n}
                </span>{" "}
                {x.event_id ? (
                  <a href={`#/event/${x.event_id}`}>{short(x.title, 90)}</a>
                ) : (
                  short(x.title, 90)
                )}
                {x.link && (
                  <>
                    ,{" "}
                    <a href={safeUrl(x.link)} target="_blank" rel="noopener noreferrer">
                      оригинал ↗
                    </a>
                  </>
                )}
                <span className="muted">
                  {" "}
                  {x.source || ""}
                  {x.date ? `, ${String(x.date).slice(0, 10)}` : ""}
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
};
