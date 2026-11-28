import { Download, Radar, Sparkles } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";

export function HomeQuickActions() {
  const openChat = useAppStore((state) => state.openChat);
  return (
    <div className="actions actions--scroll">
      <a className="act" href="#/radar"><Radar size={16} aria-hidden="true" /> Бизнес-радар</a>
      <button className="act" type="button" onClick={() => openChat()}>
        <Sparkles size={16} aria-hidden="true" /> Уточнить у AI
      </button>
      <a className="act" href="#/history"><Download size={16} aria-hidden="true" /> Отчёты в PDF</a>
    </div>
  );
}
