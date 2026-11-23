import React, { useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { UserCompanyBrief } from "../types/api";
import { fmtDateTime, short } from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import {
  ChatBox,
  ChatThread,
  createChatThread,
  deleteChatThread,
  ensureLegacyThreadsMigrated,
  loadChatThreads,
} from "../components/Modals/FloatingChatAndTour";

export const ChatPage: React.FC = () => {
  const me = useAppStore((s) => s.me);
  const companyId = useAppStore((s) => s.companyId);
  const setCompanyId = useAppStore((s) => s.setCompanyId);
  const showToast = useAppStore((s) => s.showToast);

  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string>("");

  const companyMap = useMemo(() => {
    const map: Record<string, UserCompanyBrief> = {};
    for (const c of me?.companies || []) {
      map[c.id] = c;
    }
    if (companyId && !map[companyId]) {
      map[companyId] = { id: companyId, demo_label: `${companyId} · демо` };
    }
    return map;
  }, [me, companyId]);

  const refreshThreads = () => {
    const sorted = [...loadChatThreads()].sort((a, b) =>
      String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))
    );
    setThreads(sorted);
    return sorted;
  };

  // Migrate legacy per-company logs on first render / user load
  useEffect(() => {
    const ids = Object.keys(companyMap);
    const migrated = ensureLegacyThreadsMigrated(ids);
    const sorted = [...migrated].sort((a, b) =>
      String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))
    );
    if (sorted.length === 0 && companyId) {
      const fresh = createChatThread(companyId);
      setThreads([fresh]);
      setActiveThreadId(fresh.id);
      return;
    }
    setThreads(sorted);
    setActiveThreadId((prev) => {
      if (prev && sorted.some((t) => t.id === prev)) return prev;
      const forCompany = sorted.find((t) => t.companyId === companyId);
      return forCompany?.id || sorted[0]?.id || "";
    });
  }, [companyMap, companyId]);

  // When companyId changes via topbar picker, select matching thread or create one
  useEffect(() => {
    if (!companyId) return;
    const all = loadChatThreads();
    const current = all.find((t) => t.id === activeThreadId);
    if (current && current.companyId === companyId) return;
    const match = all
      .filter((t) => t.companyId === companyId)
      .sort((a, b) =>
        String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))
      )[0];
    if (match) {
      setActiveThreadId(match.id);
    } else {
      const fresh = createChatThread(companyId);
      refreshThreads();
      setActiveThreadId(fresh.id);
    }
  }, [companyId]);

  const handleNewChat = () => {
    if (!companyId) return;
    const fresh = createChatThread(companyId);
    refreshThreads();
    setActiveThreadId(fresh.id);
  };

  const handleSelectThread = (t: ChatThread) => {
    setActiveThreadId(t.id);
    if (t.companyId && t.companyId !== companyId) {
      setCompanyId(t.companyId);
    }
  };

  const handleDeleteThread = (targetId: string) => {
    if (!targetId) return;
    const target = threads.find((t) => t.id === targetId);
    const hadMessages = Boolean(target?.entries?.length);
    const remaining = deleteChatThread(targetId).sort((a, b) =>
      String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))
    );

    if (remaining.length === 0) {
      const fresh = createChatThread(companyId || target?.companyId || "");
      setThreads([fresh]);
      setActiveThreadId(fresh.id);
      showToast(hadMessages ? "Чат очищен" : "Чат уже пуст");
      return;
    }

    setThreads(remaining);
    if (activeThreadId === targetId) {
      const sameCompany = remaining.find((t) => t.companyId === companyId);
      const next = sameCompany || remaining[0];
      setActiveThreadId(next.id);
      if (next.companyId && next.companyId !== companyId) {
        setCompanyId(next.companyId);
      }
    }
    showToast("Чат удалён");
  };

  return (
    <div className="chats">
      <aside className="chats__list" aria-label="Чаты с AI-ассистентом">
        <div className="chats__head">
          <span>Чаты</span>
          <button
            type="button"
            className="btn btn--small chats__new"
            onClick={handleNewChat}
          >
            <Plus size={15} aria-hidden="true" /> Новый чат
          </button>
        </div>

        <div className="chats__items">
          {threads.map((t) => {
            const comp = companyMap[t.companyId];
            const compLabel = comp?.demo_label || comp?.okved || t.companyId;
            const last = t.entries[t.entries.length - 1];
            const prev = last
              ? last.role === "user"
                ? `Вы: ${last.text || ""}`
                : last.error
                ? "Ошибка ответа"
                : (last.r?.answer || "").replace(/\[\d+\]/g, "")
              : `${t.companyId} · Нет сообщений`;
            const ava = (compLabel || "U")
              .replace(/[^A-Za-zА-Яа-яЁё]/g, "")
              .slice(0, 1)
              .toUpperCase();
            const isActive = t.id === activeThreadId;

            return (
              <div
                key={t.id}
                className={`chats__row ${isActive ? "is-on" : ""}`}
              >
                <button
                  type="button"
                  className="chats__item"
                  onClick={() => handleSelectThread(t)}
                >
                  <span className="company__ava">{ava}</span>
                  <span className="chats__txt">
                    <span className="chats__top">
                      <b>{t.title || "Новый чат"}</b>
                      <small>{last ? fmtDateTime(last.t) : ""}</small>
                    </span>
                    <span className="chats__sub">
                      {short(compLabel, 26)}
                    </span>
                    <span className="chats__prev">{short(prev, 64)}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="chats__del"
                  title="Удалить чат"
                  aria-label={`Удалить чат «${t.title || "Новый чат"}»`}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteThread(t.id);
                  }}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      </aside>

      <div className="chat chat--page" id="chatPage">
        <ChatBox
          isPage
          threadId={activeThreadId}
          onNewChat={handleNewChat}
          onDeleteChat={() => handleDeleteThread(activeThreadId)}
          onLogUpdate={refreshThreads}
        />
      </div>
    </div>
  );
};
