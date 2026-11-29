import { MessageCircle } from "lucide-react";
import React, { useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useAppStore } from "../../store/useAppStore";
import { ChatBox } from "./ChatBox";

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
  const [size, setSize] = useState<{ w: number; h: number } | null>(() => loadChatSize());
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
            : Math.round(Math.min(maxW, Math.max(320, startW + (startX - ev.clientX))));
        const nextH =
          axis === "w"
            ? latest.h
            : Math.round(Math.min(maxH, Math.max(360, startH + (startY - ev.clientY))));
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
          title="Спросить AI"
          onClick={() => openChat()}
        >
          <MessageCircle size={25} fill="currentColor" strokeWidth={0} aria-hidden="true" />
        </button>
      )}
    </>
  );
};
