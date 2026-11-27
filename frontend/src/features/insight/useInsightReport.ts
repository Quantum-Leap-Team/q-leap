import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { InsightReport } from "../../types/api";
import { useAppStore } from "../../store/useAppStore";

export const STAGES = [
  "Загружаю профиль компании, группу и контрагентов",
  "Классифицирую событие и оцениваю релевантность",
  "Планирую анализ и ищу позицию Альфа-Банка",
  "Прослеживаю цепочку через контрагентов и связанные события",
  "Формирую интерпретацию",
  "Проверяю выводы по источникам и при необходимости исправляю",
];

type InsightRouteMode = "event" | "insight";

export function useInsightReport(
  id: string | undefined,
  mode: InsightRouteMode,
  resetInteractions: () => void
) {
  const showToast = useAppStore((state) => state.showToast);

  const [stageIdx, setStageIdx] = useState(0);
  const [report, setReport] = useState<InsightReport | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  // Stage animation timer while loading
  useEffect(() => {
    if (!loading) return;
    setStageIdx(0);
    const timer = setInterval(() => {
      setStageIdx((prev) => (prev < STAGES.length - 1 ? prev + 1 : prev));
    }, 5500);
    return () => clearInterval(timer);
  }, [loading, id]);

  // Load or generate insight
  useEffect(() => {
    if (!id) return;
    // Capture the profile for this route without regenerating when the report
    // selects a different company in the global switcher.
    const { companyId, role, setCompanyId, addPendingInsight } = useAppStore.getState();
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
          if (active) {
            window.history.replaceState(null, "", `#/insight/${res.id}`);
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
        if (res.company_id && res.company_id !== companyId) {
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
  }, [id, mode, resetInteractions]);

  // Poll draft insight until ready
  useEffect(() => {
    if (!report || report.status !== "draft") return;
    const timer = setTimeout(async () => {
      try {
        const d = await api<InsightReport>(
          `/api/v2/insights/${encodeURIComponent(report.id)}`
        );
        if (d.status !== "draft") {
          setReport(d);
          showToast(d.mode === "llm" ? "Разбор уточнён AI" : "Разбор готов");
        } else {
          setReport({ ...d });
        }
      } catch {
        // retry
      }
    }, 1800);
    return () => clearTimeout(timer);
  }, [report, showToast]);

  return { report, loading, error, stageIdx };
}
