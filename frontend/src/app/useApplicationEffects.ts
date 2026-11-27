import { useEffect } from "react";
import { api, track } from "../api/client";
import type { InsightReport } from "../types/api";
import { isoNow, short } from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import { activeDraftInsights } from "../features/insight/useInsightReport";

export function useApplicationEffects() {
  const pendingInsights = useAppStore((s) => s.pendingInsights);
  const removePendingInsight = useAppStore((s) => s.removePendingInsight);
  const addNote = useAppStore((s) => s.addNote);
  const showToast = useAppStore((s) => s.showToast);

  // Global PDF click tracking & seen timestamp persistence
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('a[href*="/pdf"], #reportBtn')) {
        track("pdf");
      }
    };
    const markSeen = () => {
      try {
        localStorage.setItem("qleap.seen", isoNow());
      } catch {
        // ignore
      }
    };
    const onVisChange = () => {
      if (document.visibilityState === "hidden") markSeen();
    };
    document.addEventListener("click", onDocClick);
    window.addEventListener("pagehide", markSeen);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      document.removeEventListener("click", onDocClick);
      window.removeEventListener("pagehide", markSeen);
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, []);

  // Background pending insights polling
  useEffect(() => {
    const ids = Object.keys(pendingInsights);
    if (!ids.length) return;
    const timer = setInterval(async () => {
      for (const id of ids) {
        const meta = pendingInsights[id];
        if (!meta) continue;
        // Открытая страница разбора сама опрашивает этот черновик каждые 3,5 с —
        // не дублируем запросы к тому же id
        if (activeDraftInsights.has(id)) continue;
        if (Date.now() - meta.t > 240_000) {
          removePendingInsight(id);
          continue;
        }
        try {
          const d = await api<InsightReport>(`/api/v2/insights/${encodeURIComponent(id)}`);
          if (d.status !== "draft") {
            removePendingInsight(id);
            const onSamePage = window.location.hash.includes(id);
            if (!onSamePage) {
              showToast(
                `Полный разбор готов: ${short(meta.title || d.headline || "", 60)}`,
                false,
                { label: "Открыть", href: `#/insight/${id}` }
              );
            }
            addNote(
              `Разбор готов: ${short(d.headline || meta.title || "", 110)}`,
              `#/insight/${id}`
            );
          }
        } catch {
          // continue
        }
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [pendingInsights, removePendingInsight, showToast, addNote]);
}
