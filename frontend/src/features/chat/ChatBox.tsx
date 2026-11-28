import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Building2,
  ExternalLink,
  Folder,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { askInsight, formatInsightAnswer } from "../../api/insightQuestions";
import type { InsightReport } from "../../types/api";
import { api, track } from "../../api/client";
import type { AssistResponse } from "../../types/api";
import {
  type ChatLogEntry,
  getChatThread,
  loadCompanyChatLog,
  saveChatThreadEntries,
  saveCompanyChatLog,
} from "../../utils/chatStorage";
import { isoNow, short } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";
import { AiDisclaimer } from "../../components/Widgets/Badges";
import { AgentThinking } from "./AgentThinking";
import { ChatAnswerBlock } from "./ChatAnswerBlock";

const CHAT_EXAMPLES_COMPANY = [
  "Как ключевая ставка влияет на нашу компанию?",
  "Какие главные риски на этой неделе?",
  "Что банк ожидает по курсу рубля?",
];

const CHAT_EXAMPLES_GENERAL = [
  "Что Альфа-Банк ожидает по ключевой ставке?",
  "Какие главные новости экономики за последнюю неделю?",
  "Что банк прогнозирует по курсу рубля и инфляции?",
];

const persistEntries = (cid: string, tid: string | undefined, next: ChatLogEntry[]) => {
  if (tid) {
    saveChatThreadEntries(tid, cid, next);
  } else if (cid) {
    saveCompanyChatLog(cid, next);
  }
};

const readCurrentEntries = (cid: string, tid: string | undefined) => {
  if (tid) {
    return getChatThread(tid)?.entries || [];
  }
  return cid ? loadCompanyChatLog(cid) : [];
};

export const ChatBox: React.FC<{
  isPage?: boolean;
  threadId?: string;
  insightId?: string;
  threadTitle?: string;
  threadFolderName?: string;
  threadCompanyId?: string;
  onChangeCompany?: (companyId: string) => void;
  onRenameChat?: () => void;
  onNewChat?: () => void;
  onDeleteChat?: () => void;
  onLogUpdate?: () => void;
}> = ({
  isPage = false,
  threadId,
  insightId,
  threadTitle,
  threadFolderName,
  threadCompanyId,
  onChangeCompany,
  onRenameChat,
  onNewChat,
  onDeleteChat,
  onLogUpdate,
}) => {
  const me = useAppStore((s) => s.me);
  const storeCompanyId = useAppStore((s) => s.companyId);
  const closeChat = useAppStore((s) => s.closeChat);
  const showToast = useAppStore((s) => s.showToast);
  const chatPendingQuestion = useAppStore((s) => s.chatPendingQuestion);
  const clearChatPendingQuestion = useAppStore((s) => s.clearChatPendingQuestion);

  // Для именованных чатов на странице /chat компания хранится на уровне самого чата (может быть пустой)
  const effectiveCompanyId =
    threadId !== undefined ? threadCompanyId || "" : storeCompanyId;

  const [entries, setEntries] = useState<ChatLogEntry[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [busySince, setBusySince] = useState(0);
  const logRef = useRef<HTMLDivElement | null>(null);
  const reqGenRef = useRef(0);

  useEffect(() => {
    reqGenRef.current += 1;
    setBusy(false);
    if (threadId) {
      const th = getChatThread(threadId);
      setEntries(th ? th.entries : []);
    } else {
      setEntries(loadCompanyChatLog(effectiveCompanyId));
    }
  }, [effectiveCompanyId, threadId]);

  const sendQuestion = useCallback(
    async (q: string) => {
      const trimmed = q.trim();
      if (!trimmed || busy) return;
      const cid = effectiveCompanyId;
      const tid = threadId;
      const sentToken = useAppStore.getState().token;
      const gen = ++reqGenRef.current;
      const userMsg: ChatLogEntry = { role: "user", text: trimmed, t: isoNow() };
      const next = [...readCurrentEntries(cid, tid), userMsg];
      persistEntries(cid, tid, next);
      setEntries(next);
      setInput("");
      setBusy(true);
      setBusySince(Date.now());
      track("ask");
      onLogUpdate?.();

      let aiMsg: ChatLogEntry;
      try {
        const r = insightId ? formatInsightAnswer(
          await api<InsightReport>(`/api/v2/insights/${encodeURIComponent(insightId)}`),
          await askInsight(insightId, trimmed),
        ) : await api<AssistResponse>("/api/v2/assist", {
          method: "POST",
          body: { company_id: cid || null, question: trimmed },
        });
        aiMsg = { role: "ai", r, t: isoNow() };
      } catch (e) {
        aiMsg = { role: "ai", error: (e as Error).message, t: isoNow() };
      }
      if (reqGenRef.current !== gen || useAppStore.getState().token !== sentToken) return;
      const updated = [...readCurrentEntries(cid, tid), aiMsg];
      persistEntries(cid, tid, updated);
      setEntries(updated);
      setBusy(false);
      onLogUpdate?.();
    },
    [busy, effectiveCompanyId, threadId, onLogUpdate, insightId]
  );

  const handleDeleteOrClear = () => {
    reqGenRef.current += 1;
    setBusy(false);
    setInput("");
    if (onDeleteChat) {
      setEntries([]);
      onDeleteChat();
      return;
    }
    const hadEntries = entries.length > 0;
    persistEntries(effectiveCompanyId, threadId, []);
    setEntries([]);
    onLogUpdate?.();
    showToast(hadEntries ? "История чата очищена" : "История чата уже пуста");
  };

  const companyOptions = me?.companies || [];
  const attachedComp = effectiveCompanyId
    ? companyOptions.find((c) => c.id === effectiveCompanyId)
    : undefined;
  const examples = effectiveCompanyId ? CHAT_EXAMPLES_COMPANY : CHAT_EXAMPLES_GENERAL;

  useEffect(() => {
    if (chatPendingQuestion) {
      const { text, autoSend } = chatPendingQuestion;
      clearChatPendingQuestion();
      if (autoSend) {
        sendQuestion(text);
      } else {
        setInput(text);
      }
    }
  }, [chatPendingQuestion, clearChatPendingQuestion, sendQuestion]);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [entries.length, busy]);

  return (
    <>
      {isPage ? (
        <header className="chatp__head">
          <div className="chatp__title-wrap">
            {threadFolderName && (
              <span className="chatp__crumb">
                <Folder size={13} aria-hidden="true" />
                {short(threadFolderName, 24)}
              </span>
            )}
            <div className="chatp__title-row">
              <h2
                className="chatp__title"
                onDoubleClick={() => onRenameChat?.()}
                title={onRenameChat ? "Двойной клик — переименовать" : undefined}
              >
                {threadTitle || "Новый чат"}
              </h2>
              {onRenameChat && (
                <button
                  type="button"
                  className="chatp__icon-btn"
                  title="Переименовать чат"
                  aria-label="Переименовать чат"
                  onClick={onRenameChat}
                >
                  <Pencil size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div className="chatp__head-right">
            {onChangeCompany && (
              <label
                className="chatp__company-pill"
                title="Контекст компании для ответов AI"
              >
                <Building2 size={14} aria-hidden="true" />
                <select
                  id="chatCompanySelect"
                  aria-label="Привязать компанию к чату"
                  value={effectiveCompanyId}
                  onChange={(e) => onChangeCompany(e.target.value)}
                >
                  <option value="">Без компании</option>
                  {companyOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.demo_label ? `${c.demo_label} (${c.id})` : c.id}
                    </option>
                  ))}
                  {effectiveCompanyId &&
                    !companyOptions.some((c) => c.id === effectiveCompanyId) && (
                      <option value={effectiveCompanyId}>{effectiveCompanyId}</option>
                    )}
                </select>
              </label>
            )}
            <button
              className="chatp__icon-btn chatp__icon-btn--danger"
              type="button"
              title="Удалить чат"
              aria-label="Удалить чат"
              onClick={handleDeleteOrClear}
            >
              <Trash2 size={15} aria-hidden="true" />
            </button>
          </div>
        </header>
      ) : (
        <div className="chat__head">
          <span className="chat__ava">✦</span>
          <div className="chat__title">
            <b>{threadTitle || "AI-ассистент"}</b>
            <small>
              {effectiveCompanyId
                ? `${attachedComp?.demo_label || effectiveCompanyId}, новости и аналитика Альфа-Банка`
                : "Общий чат, новости и аналитика Альфа-Банка"}
            </small>
          </div>
          {onNewChat && (
            <button
              className="chat__btn"
              type="button"
              title="Новый чат"
              aria-label="Новый чат"
              onClick={onNewChat}
            >
              <Plus size={16} aria-hidden="true" />
            </button>
          )}
          <button
            className="chat__btn"
            type="button"
            title={onDeleteChat ? "Удалить чат" : "Очистить историю"}
            aria-label={onDeleteChat ? "Удалить чат" : "Очистить историю"}
            onClick={handleDeleteOrClear}
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
          <button
            className="chat__btn"
            type="button"
            title="Открыть в отдельной вкладке"
            aria-label="Открыть в отдельной вкладке"
            onClick={() => {
              window.open(`${window.location.pathname}#/chat`, "_blank", "noopener");
              closeChat();
            }}
          >
            <ExternalLink size={15} aria-hidden="true" />
          </button>
          <button
            className="chat__btn"
            type="button"
            title="Свернуть"
            aria-label="Свернуть"
            onClick={closeChat}
          >
            <X size={17} aria-hidden="true" />
          </button>
        </div>
      )}

      <div
        className={`chat__log ${isPage ? "chatp__log" : ""}`}
        ref={logRef}
        aria-live="polite"
      >
        <div className={isPage ? "chatp__inner" : undefined}>
          {entries.length === 0 &&
            (isPage ? (
              <div className="chatp__welcome">
                <div className="chatp__welcome-ico" aria-hidden="true">
                  <Sparkles size={22} />
                </div>
                <h3>
                  {effectiveCompanyId
                    ? `Чем помочь по «${attachedComp?.demo_label || effectiveCompanyId}»?`
                    : "Чем помочь сегодня?"}
                </h3>
                <p className="muted">
                  {effectiveCompanyId
                    ? "Отвечаю с учётом профиля компании, новостей и аналитики Альфа-Банка со ссылками на источники."
                    : "Отвечаю по новостям и аналитике Альфа-Банка со ссылками на источники. Выберите компанию в шапке, если нужен анализ под её профиль."}
                </p>
                <div className="chatp__prompts">
                  {examples.map((ex) => (
                    <button
                      key={ex}
                      type="button"
                      className="chatp__prompt"
                      onClick={() => sendQuestion(ex)}
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div className="chat__hello">
                  {effectiveCompanyId
                    ? `Здравствуйте! Отвечу на вопросы о том, как события влияют на ${
                        attachedComp?.demo_label || effectiveCompanyId
                      }. У каждого утверждения — ссылка на источник.`
                    : "Здравствуйте! Задайте вопрос по новостям и аналитике Альфа-Банка."}
                </div>
                <div className="chat__sugg">
                  {examples.map((ex) => (
                    <button key={ex} type="button" onClick={() => sendQuestion(ex)}>
                      {ex}
                    </button>
                  ))}
                </div>
              </>
            ))}

          {entries.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="chat__q">
                {m.text}
              </div>
            ) : (
              <ChatAnswerBlock key={i} entry={m} defaultExpanded={i === entries.length - 1} />
            )
          )}

          {busy && (
            <div className="chat__a chat__a--busy">
              <AgentThinking startedAt={busySince} />
            </div>
          )}
        </div>
      </div>

      {isPage ? (
        <div className="chatp__composer-wrap">
          <form
            className="chatp__composer"
            onSubmit={(e) => {
              e.preventDefault();
              sendQuestion(input);
            }}
          >
            <textarea
              rows={1}
              placeholder={
                effectiveCompanyId
                  ? `Спросите про ${attachedComp?.demo_label || effectiveCompanyId}…`
                  : "Задайте вопрос по новостям или аналитике Альфа-Банка…"
              }
              aria-label="Вопрос"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  sendQuestion(input);
                }
              }}
            />
            <button
              className="chatp__send"
              type="submit"
              disabled={!input.trim() || busy}
              aria-label="Отправить"
            >
              <ArrowUp size={17} aria-hidden="true" />
            </button>
          </form>
          <div className="chatp__footnote">
            Выводы ИИ носят справочный характер и подтверждаются ссылками на источники
          </div>
        </div>
      ) : (
        <>
          <div className="chat__disclaimer-wrap">
            <AiDisclaimer compact />
          </div>
          <form
            className="chat__form"
            onSubmit={(e) => {
              e.preventDefault();
              sendQuestion(input);
            }}
          >
            <textarea
              rows={1}
              placeholder={
                effectiveCompanyId
                  ? "Спросите о вашей компании…"
                  : "Задайте вопрос по новостям или аналитике банка…"
              }
              aria-label="Вопрос"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  sendQuestion(input);
                }
              }}
            />
            <button className="chat__send" type="submit" aria-label="Отправить">
              ↑
            </button>
          </form>
        </>
      )}
    </>
  );
};
