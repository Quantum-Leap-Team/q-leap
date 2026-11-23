import React, { useState } from "react";
import type { UserCompanyBrief } from "../types/api";
import { fmtDateTime, short } from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import {
  ChatBox,
  loadCompanyChatLog,
} from "../components/Modals/FloatingChatAndTour";

export const ChatPage: React.FC = () => {
  const me = useAppStore((s) => s.me);
  const companyId = useAppStore((s) => s.companyId);
  const setCompanyId = useAppStore((s) => s.setCompanyId);
  const [rev, setRev] = useState(0);

  void rev;
  const comps: UserCompanyBrief[] = [...(me?.companies || [])];
  if (companyId && !comps.some((c) => c.id === companyId)) {
    comps.unshift({ id: companyId, demo_label: `${companyId} · демо` });
  }

  const getLastMsg = (id: string) => {
    const xs = loadCompanyChatLog(id);
    return xs[xs.length - 1];
  };

  comps.sort((a, b) =>
    String(getLastMsg(b.id)?.t || "").localeCompare(
      String(getLastMsg(a.id)?.t || "")
    )
  );

  return (
    <div className="chats">
      <aside className="chats__list" aria-label="Чаты по компаниям">
        <div className="chats__head">Чаты</div>
        {comps.map((c) => {
          const m = getLastMsg(c.id);
          const prev = m
            ? m.role === "user"
              ? `Вы: ${m.text || ""}`
              : m.error
              ? "Ошибка ответа"
              : (m.r?.answer || "").replace(/\[\d+\]/g, "")
            : "Нет сообщений";
          const ava = (c.demo_label || c.okved || "U")
            .replace(/[^A-Za-zА-Яа-яЁё]/g, "")
            .slice(0, 1)
            .toUpperCase();

          return (
            <button
              key={c.id}
              type="button"
              className={`chats__item ${c.id === companyId ? "is-on" : ""}`}
              onClick={() => setCompanyId(c.id)}
            >
              <span className="company__ava">{ava}</span>
              <span className="chats__txt">
                <span className="chats__top">
                  <b>{short(c.demo_label || c.okved || c.id, 28)}</b>
                  <small>{m ? fmtDateTime(m.t) : ""}</small>
                </span>
                <span className="chats__prev">{short(prev, 70)}</span>
              </span>
            </button>
          );
        })}
      </aside>

      <div className="chat chat--page" id="chatPage">
        <ChatBox isPage onLogUpdate={() => setRev((r) => r + 1)} />
      </div>
    </div>
  );
};
