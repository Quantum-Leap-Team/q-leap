import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { InsightReport } from "../../types/api";
import { useAppStore } from "../../store/useAppStore";

export const STAGES = [
  "Изучаю профиль компании и связи в графе контрагентов…",
  "Читаю первоисточник и выделяю ключевые факты…",
  "Ищу позицию и прогнозы ЦМИ Альфа-Банка…",
  "Оцениваю риски, возможности и сценарии для вашего бизнеса…",
  "Сверяю цифры с первоисточниками — почти готово…",
];

type InsightRouteMode = "event" | "insight";

export function useInsightReport(
  id: string | undefined,
  mode: InsightRouteMode,
  resetInteractions: () => void,
  scopedCompanyId?: string
) {
  const showToast = useAppStore((state) => state.showToast);

  const [stageIdx, setStageIdx] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [report, setReport] = useState<InsightReport | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const isComposing = loading || report?.status === "draft";

  // Живая смена этапов мышления и таймер секунд, пока готовится финальный AI-разбор
  useEffect(() => {
    if (!isComposing) return;
    setStageIdx(0);
    setElapsedSec(0);
    const stageTimer = setInterval(() => {
      setStageIdx((prev) => (prev < STAGES.length - 1 ? prev + 1 : prev));
    }, 2400);
    const secTimer = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => {
      clearInterval(stageTimer);
      clearInterval(secTimer);
    };
  }, [isComposing, id]);

  // Load or generate insight
  useEffect(() => {
    if (!id) return;
    // Capture the profile for this route without regenerating when the report
    // selects a different company in the global switcher.
    const { companyId: activeCompanyId, role, setCompanyId, addPendingInsight } = useAppStore.getState();
    const companyId = scopedCompanyId ?? activeCompanyId;
    let active = true;
    setLoading(true);
    setError("");
    setReport(null);
    resetInteractions();

    const run = async () => {
      try {
        let res: InsightReport;
        if (mode === "event") {
          res = await api<InsightReport>("/api/v2/insights", {
            method: "POST",
            body: { company_id: companyId, event_id: id, role },
          });
          if (active && !scopedCompanyId) {
            window.history.replaceState(window.history.state, "", `#/insight/${res.id}`);
          }
        } else {
          res = await api<InsightReport>(`/api/v2/insights/${encodeURIComponent(id)}`);
        }
        if (!active) {
          if (res.status === "draft") {
            addPendingInsight(res.id, res.headline || "");
          }
          return;
        }
        if (!scopedCompanyId && res.company_id && res.company_id !== companyId) {
          setCompanyId(res.company_id);
        }
        setReport(res);
        if (res.status === "draft") {
          addPendingInsight(res.id, res.headline || "");
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    };
    run();
    return () => {
      active = false;
    };
  }, [id, mode, resetInteractions, scopedCompanyId]);

  // Poll draft insight until ready
  useEffect(() => {
    if (!report || report.status !== "draft") return;
    let active = true;
    let cleanupVisibility: (() => void) | undefined;
    const timer = setTimeout(async () => {
      try {
        const d = await api<InsightReport>(
          `/api/v2/insights/${encodeURIComponent(report.id)}`
        );
        if (!active) return;
        if (d.status !== "draft") {
          setReport(d);
          if (document.hidden) {
            const prevTitle = document.title;
            document.title = "✓ Разбор готов — Бизнес-радар";
            const onReturn = () => {
              if (!document.hidden) {
                document.title = prevTitle;
                showToast("✓ Разбор готов — выводы и источники проверены");
                document.removeEventListener("visibilitychange", onReturn);
              }
            };
            document.addEventListener("visibilitychange", onReturn);
            cleanupVisibility = () => {
              document.title = prevTitle;
              document.removeEventListener("visibilitychange", onReturn);
            };
          } else {
            showToast("✓ Разбор готов — выводы и источники проверены");
          }
        } else {
          setReport({ ...d });
        }
      } catch {
        // Повторный опрос через 1.8 с при кратковременном обрыве сети
        if (active) setReport((prev) => (prev ? { ...prev } : prev));
      }
    }, 1800);
    return () => {
      active = false;
      clearTimeout(timer);
      cleanupVisibility?.();
    };
  }, [report, showToast]);

  return { report, loading, error, stageIdx, elapsedSec, isComposing };
}
