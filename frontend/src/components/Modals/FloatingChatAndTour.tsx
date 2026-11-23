import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  ExternalLink,
  Maximize2,
  Minimize2,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { api, track } from "../../api/client";
import type { AssistResponse } from "../../types/api";
import { isoNow, safeUrl, short, unent } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";
import { AiDisclaimer } from "../Widgets/Badges";

const CHAT_EXAMPLES = [
  "Как ключевая ставка влияет на нашу компанию?",
  "Какие главные риски на этой неделе?",
  "Что банк ожидает по курсу рубля?",
];

export interface ChatLogEntry {
  role: "user" | "ai";
  text?: string;
  r?: AssistResponse;
  error?: string;
  t: string;
}

export interface ChatThread {
  id: string;
  companyId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  entries: ChatLogEntry[];
}

const THREADS_KEY = "qleap.chat.threads";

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

export function createChatThread(companyId: string): ChatThread {
  const now = isoNow();
  const thread: ChatThread = {
    id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    companyId,
    title: "Новый чат",
    createdAt: now,
    updatedAt: now,
    entries: [],
  };
  const threads = [thread, ...loadChatThreads()];
  saveChatThreads(threads);
  return thread;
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
    threads[idx] = {
      ...threads[idx],
      companyId,
      title: threadTitleFromEntries(trimmed),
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
  saveCompanyChatLog(companyId, trimmed);
}

export function deleteChatThread(threadId: string): ChatThread[] {
  const threads = loadChatThreads();
  const target = threads.find((t) => t.id === threadId);
  const remaining = threads.filter((t) => t.id !== threadId);
  saveChatThreads(remaining);
  if (target) {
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

  // Split answer by [n] citation markers and newlines
  const parts = unent(r.answer).split(/(\[\d+\])/g);

  return (
    <div className="chat__a">
      <div style={{ whiteSpace: "pre-wrap" }}>
        {parts.map((part, idx) => {
          const m = part.match(/^\[(\d+)\]$/);
          if (m) {
            const src = byN[m[1]];
            if (!src) return null;
            return (
              <sup
                key={idx}
                className="cite"
                tabIndex={0}
                title={`${short(src.title, 90)}\n«${short(src.quote, 240)}»`}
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
          <summary>Источники · {r.sources.length}</summary>
          <ol>
            {r.sources.map((x) => (
              <li key={x.n}>
                <span className="cite">{x.n}</span>{" "}
                {x.event_id ? (
                  <a href={`#/event/${x.event_id}`}>{short(x.title, 90)}</a>
                ) : (
                  short(x.title, 90)
                )}
                {x.link && (
                  <>
                    {" "}
                    ·{" "}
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

export const ChatBox: React.FC<{
  isPage?: boolean;
  threadId?: string;
  onNewChat?: () => void;
  onDeleteChat?: () => void;
  onLogUpdate?: () => void;
}> = ({
  isPage = false,
  threadId,
  onNewChat,
  onDeleteChat,
  onLogUpdate,
}) => {
  const companyId = useAppStore((s) => s.companyId);
  const role = useAppStore((s) => s.role);
  const chatWide = useAppStore((s) => s.chatWide);
  const toggleChatWide = useAppStore((s) => s.toggleChatWide);
  const closeChat = useAppStore((s) => s.closeChat);
  const showToast = useAppStore((s) => s.showToast);
  const chatPendingQuestion = useAppStore((s) => s.chatPendingQuestion);
  const clearChatPendingQuestion = useAppStore(
    (s) => s.clearChatPendingQuestion
  );

  const [entries, setEntries] = useState<ChatLogEntry[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const logRef = useRef<HTMLDivElement | null>(null);
  const reqGenRef = useRef(0);

  useEffect(() => {
    reqGenRef.current += 1;
    setBusy(false);
    if (threadId) {
      const th = getChatThread(threadId);
      setEntries(th ? th.entries : []);
    } else {
      setEntries(loadCompanyChatLog(companyId));
    }
  }, [companyId, threadId]);

  const persistEntries = (
    cid: string,
    tid: string | undefined,
    next: ChatLogEntry[]
  ) => {
    if (tid) {
      saveChatThreadEntries(tid, cid, next);
    } else {
      saveCompanyChatLog(cid, next);
    }
  };

  const readCurrentEntries = (cid: string, tid: string | undefined) => {
    if (tid) {
      return getChatThread(tid)?.entries || [];
    }
    return loadCompanyChatLog(cid);
  };

  const sendQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || busy) return;
    const cid = companyId;
    const tid = threadId;
    const gen = ++reqGenRef.current;
    const userMsg: ChatLogEntry = { role: "user", text: trimmed, t: isoNow() };
    const next = [...readCurrentEntries(cid, tid), userMsg];
    persistEntries(cid, tid, next);
    setEntries(next);
    setInput("");
    setBusy(true);
    track("ask");
    onLogUpdate?.();

    let aiMsg: ChatLogEntry;
    try {
      const r = await api<AssistResponse>("/api/v2/assist", {
        method: "POST",
        body: { company_id: cid, question: trimmed, role },
      });
      aiMsg = { role: "ai", r, t: isoNow() };
    } catch (e) {
      aiMsg = { role: "ai", error: (e as Error).message, t: isoNow() };
    }
    if (reqGenRef.current !== gen) return;
    const updated = [...readCurrentEntries(cid, tid), aiMsg];
    persistEntries(cid, tid, updated);
    if (cid === useAppStore.getState().companyId) {
      setEntries(updated);
    }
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
    persistEntries(companyId, threadId, []);
    setEntries([]);
    onLogUpdate?.();
    showToast(hadEntries ? "История чата очищена" : "История чата уже пуста");
  };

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
      <div className="chat__head">
        <span className="chat__ava">✦</span>
        <div className="chat__title">
          <b>AI-ассистент</b>
          <small>{companyId} · новости и аналитика Альфа-Банка</small>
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
        {!isPage && (
          <>
            <button
              className="chat__btn"
              type="button"
              title={chatWide ? "Свернуть ширину" : "Развернуть"}
              aria-label={chatWide ? "Свернуть ширину" : "Развернуть"}
              onClick={toggleChatWide}
            >
              {chatWide ? (
                <Minimize2 size={15} aria-hidden="true" />
              ) : (
                <Maximize2 size={15} aria-hidden="true" />
              )}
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
          </>
        )}
      </div>

      <div className="chat__log" ref={logRef} aria-live="polite">
        {entries.length === 0 && (
          <>
            <div className="chat__hello">
              Здравствуйте! Отвечу на вопросы о том, как события влияют на{" "}
              {companyId}. У каждого утверждения — ссылка на источник.
            </div>
            <div className="chat__sugg">
              {CHAT_EXAMPLES.map((ex) => (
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
            <span className="spinner" /> Ищу в новостях и отчётах банка…
          </div>
        )}
      </div>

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
          placeholder="Спросите о вашей компании…"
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
  );
};

export const FloatingChat: React.FC = () => {
  const location = useLocation();
  const chatOpen = useAppStore((s) => s.chatOpen);
  const chatWide = useAppStore((s) => s.chatWide);
  const openChat = useAppStore((s) => s.openChat);

  if (location.pathname === "/chat") {
    return null;
  }

  return (
    <>
      {chatOpen ? (
        <section
          className={`chat ${chatWide ? "chat--wide" : ""}`}
          id="chat"
          aria-label="AI-ассистент"
        >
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
