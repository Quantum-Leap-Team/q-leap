import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { PeriodBriefResponse } from "../../types/api";
import { PERIOD_GEN, short } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";
import { useCallback } from "react";
import type { RadarPeriod } from "../../store/radarStore";

export function usePeriodBrief(
  companyId: string,
  role: string,
  period: RadarPeriod,
  demo: boolean
) {
  const autoBrief = useAppStore((state) => state.autoBrief);
  const setAutoBrief = useAppStore((state) => state.setAutoBrief);
  const cachedBrief = useAppStore((state) => state.cachedBrief);
  const setCachedBrief = useAppStore((state) => state.setCachedBrief);
  const showToast = useAppStore((state) => state.showToast);
  const addNote = useAppStore((state) => state.addNote);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState("");

  const briefKey = `${companyId}:${period}:${demo}`;
  const activeBrief = cachedBrief && cachedBrief.key === briefKey ? cachedBrief.data : null;

  // Poll draft period brief in background
  useEffect(() => {
    if (!activeBrief || activeBrief.status !== "draft") return;
    const timer = setTimeout(async () => {
      try {
        const d = await api<PeriodBriefResponse>(
          `/api/v2/briefs/${encodeURIComponent(activeBrief.id)}`
        );
        if (d && d.status !== "draft") {
          setCachedBrief({ key: briefKey, data: d });
          showToast(d.mode === "llm" ? "Сводка уточнена AI" : "Сводка готова");
          addNote(
            `Сводка за ${PERIOD_GEN[d.period] || "период"}: ${short(d.headline || "", 90)}`,
            `#/brief/${d.id}`
          );
        }
      } catch {
        // retry on next tick
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [activeBrief, briefKey, setCachedBrief, showToast, addNote]);

  const runBrief = useCallback(
    async (refresh = false) => {
      setBriefLoading(true);
      setBriefError("");
      try {
        const data = await api<PeriodBriefResponse>("/api/v2/period-brief", {
          method: "POST",
          body: {
            company_id: companyId,
            role,
            period,
            demo,
            refresh,
          },
        });
        setCachedBrief({ key: briefKey, data });
      } catch (e) {
        setBriefError((e as Error).message);
      } finally {
        setBriefLoading(false);
      }
    },
    [companyId, role, period, demo, briefKey, setCachedBrief]
  );

  useEffect(() => {
    if (autoBrief && companyId) {
      setAutoBrief(false);
      runBrief(false);
    }
  }, [autoBrief, companyId, setAutoBrief, runBrief]);

  return { activeBrief, briefLoading, briefError, runBrief };
}
