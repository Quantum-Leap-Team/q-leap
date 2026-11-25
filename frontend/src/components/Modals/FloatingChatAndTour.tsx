import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  ArrowUp,
  Building2,
  Check,
  ExternalLink,
  Folder,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { api, track } from "../../api/client";
import type { AssistResponse } from "../../types/api";
import { isoNow, safeUrl, short, unent } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";
import { AiDisclaimer } from "../Widgets/Badges";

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

export interface ChatLogEntry {
  role: "user" | "ai";
  text?: string;
  r?: AssistResponse;
  error?: string;
  t: string;
}

export interface ChatFolder {
  id: string;
  name: string;
  companyId?: string;
  createdAt: string;
}

export interface ChatThread {
  id: string;
  companyId: string;
  folderId?: string;
  title: string;
  customTitle?: boolean;
  createdAt: string;
  updatedAt: string;
  entries: ChatLogEntry[];
}

const THREADS_KEY = "qleap.chat.threads";
const FOLDERS_KEY = "qleap.chat.folders";

export function loadChatFolders(): ChatFolder[] {
  try {
    const raw = localStorage.getItem(FOLDERS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveChatFolders(folders: ChatFolder[]): void {
  try {
    localStorage.setItem(FOLDERS_KEY, JSON.stringify(folders.slice(0, 40)));
  } catch {
    // ignore
  }
}

export function createChatFolder(name: string, companyId = ""): ChatFolder {
  const folder: ChatFolder = {
    id: `fld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim().slice(0, 50) || "Новая папка",
    companyId: companyId || "",
    createdAt: isoNow(),
  };
  const next = [...loadChatFolders(), folder];
  saveChatFolders(next);
  return folder;
}

export function renameChatFolder(folderId: string, name: string): ChatFolder[] {
  const cleaned = name.trim().slice(0, 50);
  const folders = loadChatFolders().map((f) =>
    f.id === folderId && cleaned ? { ...f, name: cleaned } : f
  );
  saveChatFolders(folders);
  return folders;
}

export function deleteChatFolder(folderId: string): {
  folders: ChatFolder[];
  threads: ChatThread[];
} {
  const folders = loadChatFolders().filter((f) => f.id !== folderId);
  saveChatFolders(folders);
  const threads = loadChatThreads().map((t) =>
    t.folderId === folderId ? { ...t, folderId: "" } : t
  );
  saveChatThreads(threads);
  return { folders, threads };
}

export function loadChatThreads(): ChatThread[] {
  try {
    const raw = localStorage.getItem(THREADS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveChatThreads(threads: ChatThread[]): void {
  try {
    localStorage.setItem(THREADS_KEY, JSON.stringify(threads.slice(0, 60)));
  } catch {
    // ignore
  }
}

function threadTitleFromEntries(entries: ChatLogEntry[]): string {
  const firstUser = entries.find((e) => e.role === "user" && e.text?.trim());
  return firstUser?.text ? short(firstUser.text.trim(), 42) : "Новый чат";
}

export function ensureLegacyThreadsMigrated(companyIds: string[]): ChatThread[] {
  const threads = loadChatThreads();
  let changed = false;
  for (const cid of companyIds) {
    if (!cid) continue;
    const hasForCompany = threads.some((t) => t.companyId === cid);
    if (hasForCompany) continue;
    const legacy = loadCompanyChatLog(cid);
    if (legacy.length > 0) {
      const firstT = legacy[0]?.t || isoNow();
      const lastT = legacy[legacy.length - 1]?.t || firstT;
      threads.unshift({
        id: `legacy_${cid}`,
        companyId: cid,
        title: threadTitleFromEntries(legacy),
        createdAt: firstT,
        updatedAt: lastT,
        entries: legacy,
      });
      changed = true;
    }
  }
  if (changed) saveChatThreads(threads);
  return threads;
}

export function createChatThread(companyId = "", folderId = ""): ChatThread {
  const now = isoNow();
  const thread: ChatThread = {
    id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    companyId,
    folderId: folderId || "",
    title: "Новый чат",
    createdAt: now,
    updatedAt: now,
    entries: [],
  };
  const threads = [thread, ...loadChatThreads()];
  saveChatThreads(threads);
  return thread;
}

export function moveChatThreadToFolder(
  threadId: string,
  folderId: string,
  inheritCompanyId?: string
): ChatThread[] {
  const threads = loadChatThreads();
  const idx = threads.findIndex((t) => t.id === threadId);
  if (idx >= 0) {
    threads[idx] = {
      ...threads[idx],
      folderId: folderId || "",
      companyId:
        inheritCompanyId !== undefined && !threads[idx].companyId
          ? inheritCompanyId
          : threads[idx].companyId,
      updatedAt: isoNow(),
    };
    saveChatThreads(threads);
  }
  return threads;
}

export function updateChatThreadCompany(
  threadId: string,
  companyId: string
): ChatThread[] {
  const threads = loadChatThreads();
  const idx = threads.findIndex((t) => t.id === threadId);
  if (idx >= 0) {
    threads[idx] = {
      ...threads[idx],
      companyId,
      updatedAt: isoNow(),
    };
    saveChatThreads(threads);
  }
  return threads;
}

export function renameChatThread(
  threadId: string,
  rawTitle: string
): ChatThread[] {
  const threads = loadChatThreads();
  const idx = threads.findIndex((t) => t.id === threadId);
  if (idx >= 0) {
    const cleaned = rawTitle.trim().slice(0, 80);
    const hasCustom = Boolean(cleaned);
    threads[idx] = {
      ...threads[idx],
      title: hasCustom ? cleaned : threadTitleFromEntries(threads[idx].entries),
      customTitle: hasCustom,
      updatedAt: isoNow(),
    };
    saveChatThreads(threads);
  }
  return threads;
}

export function getChatThread(threadId: string): ChatThread | undefined {
  return loadChatThreads().find((t) => t.id === threadId);
}

export function saveChatThreadEntries(
  threadId: string,
  companyId: string,
  entries: ChatLogEntry[]
): void {
  const trimmed = entries.slice(-40);
  const now = trimmed[trimmed.length - 1]?.t || isoNow();
  const threads = loadChatThreads();
  const idx = threads.findIndex((t) => t.id === threadId);
  if (idx >= 0) {
    const existing = threads[idx];
    threads[idx] = {
      ...existing,
      companyId,
      title: existing.customTitle
        ? existing.title
        : threadTitleFromEntries(trimmed),
      updatedAt: now,
      entries: trimmed,
    };
  } else {
    threads.unshift({
      id: threadId,
      companyId,
      title: threadTitleFromEntries(trimmed),
      createdAt: now,
      updatedAt: now,
      entries: trimmed,
    });
  }
  saveChatThreads(threads);
  if (companyId) {
    saveCompanyChatLog(companyId, trimmed);
  }
}

export function deleteChatThread(threadId: string): ChatThread[] {
  const threads = loadChatThreads();
  const target = threads.find((t) => t.id === threadId);
  const remaining = threads.filter((t) => t.id !== threadId);
  saveChatThreads(remaining);
  if (target && target.companyId) {
    const nextForCompany = remaining.find(
      (t) => t.companyId === target.companyId
    );
    if (nextForCompany) {
      saveCompanyChatLog(target.companyId, nextForCompany.entries);
    } else {
      try {
        localStorage.removeItem(`qleap.chat.${target.companyId}`);
      } catch {
        // ignore
      }
    }
  }
  return remaining;
}

export function loadCompanyChatLog(companyId: string): ChatLogEntry[] {
  try {
    const raw = localStorage.getItem(`qleap.chat.${companyId}`);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveCompanyChatLog(
  companyId: string,
  entries: ChatLogEntry[]
): void {
  try {
    if (entries.length === 0) {
      localStorage.removeItem(`qleap.chat.${companyId}`);
    } else {
      localStorage.setItem(
        `qleap.chat.${companyId}`,
        JSON.stringify(entries.slice(-40))
      );
    }
  } catch {
    // ignore
  }
}

export const ChatAnswerBlock: React.FC<{ entry: ChatLogEntry }> = ({
  entry,
}) => {
  const openDrawer = useAppStore((s) => s.openDrawer);

  if (entry.error) {
    return (
      <div className="chat__a chat__a--err">
        Не удалось получить ответ: {entry.error}
      </div>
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

  // Split answer by [n] citation markers and newlines
  const parts = unent(r.answer).split(/(\[\d+\])/g);

  return (
    <div className="chat__a">
      <div style={{ whiteSpace: "pre-wrap" }}>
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
                    <a
                      href={safeUrl(x.link)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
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

export const AgentThinking: React.FC<{ startedAt: number }> = ({
  startedAt,
}) => {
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

export const ChatBox: React.FC<{
  isPage?: boolean;
  threadId?: string;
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
  const role = useAppStore((s) => s.role);
  const closeChat = useAppStore((s) => s.closeChat);
  const showToast = useAppStore((s) => s.showToast);
  const chatPendingQuestion = useAppStore((s) => s.chatPendingQuestion);
  const clearChatPendingQuestion = useAppStore(
    (s) => s.clearChatPendingQuestion
  );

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

  const persistEntries = (
    cid: string,
    tid: string | undefined,
    next: ChatLogEntry[]
  ) => {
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

  const sendQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || busy) return;
    const cid = effectiveCompanyId;
    const tid = threadId;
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
      const r = await api<AssistResponse>("/api/v2/assist", {
        method: "POST",
        body: { company_id: cid || null, question: trimmed, role },
      });
      aiMsg = { role: "ai", r, t: isoNow() };
    } catch (e) {
      aiMsg = { role: "ai", error: (e as Error).message, t: isoNow() };
    }
    if (reqGenRef.current !== gen) return;
    const updated = [...readCurrentEntries(cid, tid), aiMsg];
    persistEntries(cid, tid, updated);
    setEntries(updated);
    setBusy(false);
    onLogUpdate?.();
  };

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
  const examples = effectiveCompanyId
    ? CHAT_EXAMPLES_COMPANY
    : CHAT_EXAMPLES_GENERAL;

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
  }, [chatPendingQuestion]);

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
              <label className="chatp__company-pill" title="Контекст компании для ответов AI">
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
              window.open(
                `${window.location.pathname}#/chat`,
                "_blank",
                "noopener"
              );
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
          {entries.length === 0 && (
            isPage ? (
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
                    <button
                      key={ex}
                      type="button"
                      onClick={() => sendQuestion(ex)}
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              </>
            )
          )}

          {entries.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="chat__q">
                {m.text}
              </div>
            ) : (
              <ChatAnswerBlock key={i} entry={m} />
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

const CHAT_SIZE_KEY = "qleap.chat.size";

function loadChatSize(): { w: number; h: number } | null {
  try {
    const raw = localStorage.getItem(CHAT_SIZE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      typeof parsed?.w === "number" &&
      typeof parsed?.h === "number" &&
      parsed.w >= 320 &&
      parsed.h >= 360
    ) {
      return { w: parsed.w, h: parsed.h };
    }
  } catch {
    // ignore
  }
  return null;
}

export const FloatingChat: React.FC = () => {
  const location = useLocation();
  const chatOpen = useAppStore((s) => s.chatOpen);
  const openChat = useAppStore((s) => s.openChat);
  const boxRef = useRef<HTMLElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(() =>
    loadChatSize()
  );
  const [resizing, setResizing] = useState(false);

  const startResize =
    (axis: "w" | "n" | "nw") => (e: React.PointerEvent<HTMLDivElement>) => {
      if (window.matchMedia("(max-width: 768px)").matches) return;
      const el = boxRef.current;
      if (!el) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const startW = rect.width;
      const startH = rect.height;
      let latest = { w: Math.round(startW), h: Math.round(startH) };
      setResizing(true);

      const onMove = (ev: PointerEvent) => {
        const maxW = Math.max(360, Math.min(920, window.innerWidth - 32));
        const maxH = Math.max(400, window.innerHeight - 40);
        const nextW =
          axis === "n"
            ? latest.w
            : Math.round(
                Math.min(maxW, Math.max(320, startW + (startX - ev.clientX)))
              );
        const nextH =
          axis === "w"
            ? latest.h
            : Math.round(
                Math.min(maxH, Math.max(360, startH + (startY - ev.clientY)))
              );
        latest = { w: nextW, h: nextH };
        setSize(latest);
      };

      const onUp = () => {
        setResizing(false);
        try {
          localStorage.setItem(CHAT_SIZE_KEY, JSON.stringify(latest));
        } catch {
          // ignore
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    };

  const resetSize = () => {
    setSize(null);
    try {
      localStorage.removeItem(CHAT_SIZE_KEY);
    } catch {
      // ignore
    }
  };

  if (location.pathname === "/chat") {
    return null;
  }

  const chatStyle: React.CSSProperties | undefined = size
    ? {
        width: `min(${size.w}px, calc(100vw - 32px))`,
        height: `min(${size.h}px, calc(100vh - 40px))`,
      }
    : undefined;

  return (
    <>
      {chatOpen ? (
        <section
          ref={boxRef}
          className={`chat ${resizing ? "chat--resizing" : ""}`}
          id="chat"
          aria-label="AI-ассистент"
          style={chatStyle}
        >
          <div
            className="chat__resize chat__resize--w"
            title="Потяните, чтобы изменить ширину (двойной клик — сбросить)"
            onPointerDown={startResize("w")}
            onDoubleClick={resetSize}
          />
          <div
            className="chat__resize chat__resize--n"
            title="Потяните, чтобы изменить высоту (двойной клик — сбросить)"
            onPointerDown={startResize("n")}
            onDoubleClick={resetSize}
          />
          <div
            className="chat__resize chat__resize--nw"
            title="Потяните за угол, чтобы изменить размер (двойной клик — сбросить)"
            onPointerDown={startResize("nw")}
            onDoubleClick={resetSize}
          />
          <ChatBox />
        </section>
      ) : (
        <button
          className="fab"
          id="fab"
          type="button"
          aria-label="Спросить AI о вашей компании"
          onClick={() => openChat()}
        >
          <span aria-hidden="true">✦</span>
          <span className="fab__label">Спросить AI</span>
        </button>
      )}
    </>
  );
};

// ---------------------------------------------------------------- Service Tour Overlay
const TOUR_STEPS = [
  {
    hash: "#/home",
    sel: '.side-nav [data-route="radar"]',
    t: "Точка входа",
    x: "Бизнес-радар — пункт меню интернет-банка Альфа-Бизнес с пометкой «Новое» и числом важных событий.",
  },
  {
    hash: "#/home",
    sel: ".hero",
    t: "Главная",
    x: "Выручка компании и группы, что требует внимания и промо радара.",
  },
  {
    hash: "#/radar",
    sel: "#strip",
    t: "Ваши компании",
    x: "Пользователь — физлицо с доступом к нескольким компаниям. Переключение в один клик, у каждой — уровень риска.",
  },
  {
    hash: "#/radar",
    sel: ".hero .todo",
    t: "Требует внимания",
    x: "Только сильные события (значимость от 60): по замерам 1–4 риска в неделю на компанию.",
  },
  {
    hash: "#/radar",
    sel: ".feed .item",
    t: "Почему это про вас",
    x: "Оценка связи с компанией, тип источника и объяснение: какой фактор и через какой признак компании. «×» — не про мой бизнес: похожие опустятся ниже.",
  },
  {
    hash: "#/radar",
    sel: ".gauge",
    t: "Индикатор риска",
    x: "Накопленный риск за период относительно крупных компаний. Кнопка «i» объясняет расчёт.",
  },
  {
    hash: "#/radar",
    sel: "#briefBtn",
    t: "Сводка за период",
    x: "Черновик за секунду, AI-синтез с позицией банка — в фоне. Можно скачать PDF.",
  },
  {
    hash: "#/portfolio",
    sel: ".hits",
    t: "Все компании",
    x: "Одно событие — один раз, с влиянием на каждую компанию группы.",
  },
  {
    hash: "#/actions",
    sel: ".kanban, .state",
    t: "Мои действия",
    x: "Сроки, поручения ролям, перетаскивание, все сроки в календарь одним кликом, отчёт для руководителя и статусы обращений в банк.",
  },
  {
    hash: null,
    sel: "#fab",
    t: "AI-ассистент",
    x: "Вопросы о компании со ссылками на источники; история — в разделе «Чаты».",
  },
];

export const ServiceTourOverlay: React.FC = () => {
  const tourActive = useAppStore((s) => s.tourActive);
  const tourStep = useAppStore((s) => s.tourStep);
  const setTourStep = useAppStore((s) => s.setTourStep);
  const stopTour = useAppStore((s) => s.stopTour);

  const [autoPlay, setAutoPlay] = useState(false);
  const [rect, setRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  }>({ left: 300, top: 200, width: 200, height: 80 });

  useEffect(() => {
    if (!tourActive) {
      setAutoPlay(false);
      return;
    }
    const st = TOUR_STEPS[tourStep];
    if (!st) {
      stopTour();
      return;
    }
    if (st.hash && window.location.hash !== st.hash) {
      window.location.hash = st.hash;
    }
    let cancelled = false;
    const locate = async () => {
      let el: Element | null = null;
      for (let k = 0; k < 25; k++) {
        el = document.querySelector(st.sel);
        if (el) break;
        await new Promise((r) => setTimeout(r, 150));
      }
      if (cancelled) return;
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        await new Promise((r) => setTimeout(r, 250));
        if (cancelled) return;
        const r = el.getBoundingClientRect();
        setRect({
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height,
        });
      } else {
        setRect({
          left: window.innerWidth / 2 - 100,
          top: window.innerHeight / 2 - 40,
          width: 200,
          height: 80,
        });
      }
    };
    locate();
    return () => {
      cancelled = true;
    };
  }, [tourActive, tourStep, stopTour]);

  useEffect(() => {
    if (!tourActive || !autoPlay) return;
    const timer = setInterval(() => {
      setTourStep(tourStep + 1);
    }, 4500);
    return () => clearInterval(timer);
  }, [tourActive, autoPlay, tourStep, setTourStep]);

  if (!tourActive) return null;
  const st = TOUR_STEPS[tourStep];
  if (!st) return null;

  const below = rect.top + rect.height + 190 < window.innerHeight;

  return (
    <div id="tour" className="tour">
      <div
        className="tour__hole"
        style={{
          left: rect.left - 6,
          top: rect.top - 6,
          width: rect.width + 12,
          height: rect.height + 12,
        }}
      />
      <div
        className="tour__pop"
        style={{
          left: Math.max(12, Math.min(rect.left, window.innerWidth - 372)),
          top: below
            ? rect.top + rect.height + 14
            : Math.max(12, rect.top - 184),
        }}
      >
        <div className="small muted">
          Шаг {tourStep + 1} из {TOUR_STEPS.length}
        </div>
        <b>{st.t}</b>
        <p>{st.x}</p>
        <div className="tour__btns">
          <button
            className="btn btn--ghost btn--small"
            type="button"
            onClick={stopTour}
          >
            Закрыть
          </button>
          <span style={{ flex: 1 }} />
          {tourStep > 0 && (
            <button
              className="btn btn--ghost btn--small"
              type="button"
              onClick={() => setTourStep(tourStep - 1)}
            >
              ←
            </button>
          )}
          <button
            className="btn btn--ghost btn--small"
            type="button"
            onClick={() => setAutoPlay(!autoPlay)}
          >
            {autoPlay ? "❚❚ Пауза" : "▶ Авто"}
          </button>
          <button
            className="btn btn--small"
            type="button"
            onClick={() =>
              tourStep === TOUR_STEPS.length - 1
                ? stopTour()
                : setTourStep(tourStep + 1)
            }
          >
            {tourStep === TOUR_STEPS.length - 1 ? "Готово" : "Далее →"}
          </button>
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- Toast Banner
export const ToastBanner: React.FC = () => {
  const toast = useAppStore((s) => s.toast);
  const hideToast = useAppStore((s) => s.hideToast);
  const readNote = useAppStore((s) => s.readNote);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(
      () => hideToast(),
      toast.action ? 15000 : 3200
    );
    return () => clearTimeout(t);
  }, [toast, hideToast]);

  if (!toast) return <div id="toast" className="toast" role="status" />;

  return (
    <div
      id="toast"
      className={`toast is-on${toast.isError ? " toast--err" : ""}${
        toast.action ? " toast--act" : ""
      }`}
      role="status"
      aria-live="polite"
    >
      <span>{toast.message}</span>
      {toast.action && (
        <a
          href={toast.action.href || "#/radar"}
          className="toast__act"
          onClick={(e) => {
            if (toast.action?.onClick) {
              e.preventDefault();
              toast.action.onClick();
            } else if (toast.action?.href) {
              readNote(toast.action.href);
            }
            hideToast();
          }}
        >
          {toast.action.label}
        </a>
      )}
    </div>
  );
};
