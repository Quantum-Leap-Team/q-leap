import { useAppStore } from "../../../store/useAppStore";
import type { DrawerState } from "../../../store/useAppStore";

export function StoryDrawer({ drawer }: { drawer: DrawerState }) {
  const closeDrawer = useAppStore((state) => state.closeDrawer);
  const openChat = useAppStore((state) => state.openChat);

  const s = drawer.story;
  if (!s) return null;
  return (
    <div>
      <div className="small muted">{drawer.eyebrow}</div>
      <h2 id="drawerTitle">{s.title}</h2>
      <div className="drawer__text">{s.text}</div>
      <p style={{ marginTop: 16 }}>
        <button
          className="btn"
          type="button"
          onClick={() => {
            closeDrawer();
            openChat(
              `Что означает позиция банка «${s.title}» для нашей компании и что нам стоит сделать?`,
              true
            );
          }}
        >
          Что это значит для моей компании
        </button>
      </p>
    </div>
  );
}
