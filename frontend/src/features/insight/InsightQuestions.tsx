import React from "react";
import { useNavigate } from "react-router-dom";
import { ArrowUp, ArrowUpRight, MessageSquare } from "lucide-react";
import type { InsightReport } from "../../types/api";
import { fmtDate, isoNow, short, unent } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";
import {
  type ChatLogEntry,
  type ChatThread,
  loadChatThreads,
  saveChatThreads,
} from "../../utils/chatStorage";
import { InlineCitations, OriginTag } from "../../components/Widgets/Badges";
import type { useInsightQuestions } from "./useInsightQuestions";

interface InsightQuestionsProps {
  insight: InsightReport;
  companyName: string;
  citationNumbers: Record<string, number>;
  registerCites: (ids?: string[]) => void;
  questions: ReturnType<typeof useInsightQuestions>;
}

export function InsightQuestions({
  insight,
  companyName,
  citationNumbers,
  registerCites,
  questions,
}: InsightQuestionsProps) {
  const navigate = useNavigate();
  const closeChat = useAppStore((state) => state.closeChat);
  const event = insight.event;
  const { qaItems, qaInput, qaBusy, setQaInput, ask } = questions;
  const handleAskInline = (presetQuestion?: string) =>
    ask(insight.id, registerCites, presetQuestion);

  const handleOpenInChats = () => {
    const now = isoNow();
    const threadId = `ins_thread_${insight.id}`;
    const existingThreads = loadChatThreads();
    const existing = existingThreads.find((t) => t.id === threadId);

    const contextAnswer = [
      `Разбор события: «${unent(insight.headline || event.title)}» (${companyName}).`,
      insight.what_happened?.summary ? unent(insight.what_happened.summary) : "",
      insight.why_it_matters?.[0]?.text
        ? `Значение для бизнеса: ${unent(insight.why_it_matters[0].text)}`
        : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const baseEntries: ChatLogEntry[] = [
      {
        role: "ai",
        r: {
          answer: contextAnswer,
          sources: event.link
            ? [
                {
                  n: 1,
                  title: unent(event.title),
                  quote: short(unent(insight.what_happened?.summary || ""), 180),
                  source: event.source_tag || "СМИ",
                  date: event.published ? fmtDate(event.published) : "",
                  event_id: event.id,
                  link: event.link,
                },
              ]
            : [],
        },
        t: existing?.createdAt || now,
      },
    ];

    for (const qa of qaItems) {
      if (qa.loading) continue;
      baseEntries.push({
        role: "user",
        text: qa.question,
        t: qa.t,
      });
      if (qa.answer) {
        baseEntries.push({
          role: "ai",
          r: { answer: unent(qa.answer), sources: [] },
          t: qa.t,
        });
      } else if (qa.error) {
        baseEntries.push({
          role: "ai",
          error: qa.error,
          t: qa.t,
        });
      }
    }

    const nextThread: ChatThread = {
      id: threadId,
      companyId: insight.company.id,
      folderId: existing?.folderId || "",
      title: `Разбор: ${short(unent(insight.headline || event.title), 44)}`,
      customTitle: true,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      entries:
        existing && existing.entries.length > baseEntries.length
          ? existing.entries
          : baseEntries,
    };

    const rest = existingThreads.filter((t) => t.id !== threadId);
    saveChatThreads([nextThread, ...rest]);
    closeChat();
    navigate("/chat");
  };

  return (
    <section className="ins-qa-card no-print">
      <div className="ins-qa-card__head">
        <div className="ins-qa-card__title">
          <span className="ins-qa-card__ava" aria-hidden="true">
            <MessageSquare size={16} />
          </span>
          <div>
            <h3>Уточнить у AI</h3>
            <p>
              Ответы опираются на первоисточник, профиль компании и аналитику Альфа-Банка
            </p>
          </div>
        </div>
        <button type="button" className="ins-qa-goto" onClick={handleOpenInChats}>
          <span>Открыть в «Чатах»</span>
          <ArrowUpRight size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="ins-qa-chips">
        {[
          "Объясни проще в 3 пунктах",
          "Что это значит для собственника?",
          "Какие контрагенты затронуты?",
          "Какой прогноз у Альфа-Банка?",
        ].map((prompt) => (
          <button
            key={prompt}
            type="button"
            className="ins-ask-chip"
            disabled={qaBusy}
            onClick={() => handleAskInline(prompt)}
          >
            {prompt}
          </button>
        ))}
      </div>

      {qaItems.length > 0 && (
        <div className="ins-qa-log" aria-live="polite">
          {qaItems.map((entry) => (
            <React.Fragment key={entry.id}>
              <div className="ins-qa-msg ins-qa-msg--user">{entry.question}</div>
              {entry.loading ? (
                <div className="ins-qa-msg ins-qa-msg--ai ins-qa-msg--busy">
                  <span className="spinner" />
                  <span>Сверяю ответ с источниками разбора и аналитикой ЦМИ…</span>
                </div>
              ) : entry.error ? (
                <div className="ins-qa-msg ins-qa-msg--ai ins-qa-msg--err">
                  {entry.error}
                </div>
              ) : (
                <div className="ins-qa-msg ins-qa-msg--ai">
                  {entry.origin && (
                    <div className="ins-qa-msg__origin">
                      <OriginTag origin={entry.origin} />
                    </div>
                  )}
                  <div className="ins-qa-msg__body">
                    {unent(entry.answer || "")}
                    <InlineCitations
                      ids={entry.evidence}
                      claimText={entry.answer || ""}
                      evidenceMap={insight.evidence}
                      citeNumberMap={citationNumbers}
                    />
                  </div>
                </div>
              )}
            </React.Fragment>
          ))}
        </div>
      )}

      <form
        className="ins-qa-form"
        onSubmit={(e) => {
          e.preventDefault();
          handleAskInline();
        }}
      >
        <input
          type="text"
          className="ins-qa-input"
          aria-label="Вопрос по этому разбору"
          placeholder="Задайте вопрос по этому разбору, цифрам или рискам…"
          value={qaInput}
          onChange={(e) => setQaInput(e.target.value)}
          disabled={qaBusy}
          maxLength={500}
        />
        <button
          type="submit"
          className="btn ins-qa-send"
          disabled={qaBusy || !qaInput.trim()}
        >
          <ArrowUp size={16} aria-hidden="true" />
          <span>Спросить</span>
        </button>
      </form>
    </section>
  );
}
