import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import type { InsightReport } from "../../types/api";
import { useAppStore } from "../../store/useAppStore";
import { loadInsightReport } from "./loadInsightReport";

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
  const navigate = useNavigate();
  const company = useAppStore((state) => state.companyId);
  const role = useAppStore((state) => state.role);
  const scope = useAppStore((state) => state.scope);
  const eventCompany = mode === "event" ? scopedCompanyId ?? company : undefined;
  const reportCompany = eventCompany ?? company;
  const eventRole = mode === "event" ? role : undefined;
  const showToast = useAppStore((state) => state.showToast);

  const [stageIdx, setStageIdx] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [report, setReport] = useState<InsightReport | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [requestVersion, setRequestVersion] = useState(0);
  const current = report?.company_id === reportCompany
    && (mode === "event" ? report.event_id === id && report.role === role : report.id === id)
    ? report : null;
  const isComposing = loading || Boolean(report && !current) || current?.status === "draft";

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
    if (!id || (mode === "event" && !eventCompany)) return;
    const { companyId, setCompanyId, addPendingInsight } = useAppStore.getState();
    const abort = new AbortController();
    let targetCompany = companyId;
    const stop = useAppStore.subscribe((state, previous) => {
      if (mode === "insight" && state.companyId !== previous.companyId && state.companyId !== targetCompany) {
        abort.abort();
        navigate("/radar", { replace: true });
      }
    });
    setLoading(true);
    setError("");
    setReport(null);
    resetInteractions();

    const run = async () => {
      try {
        const res = await loadInsightReport(id, abort.signal,
          eventCompany && eventRole ? { companyId: eventCompany, role: eventRole } : undefined);
        if (abort.signal.aborted) return;
        if (mode === "event") {
          const selected = useAppStore.getState();
          if ((!scopedCompanyId && selected.companyId !== eventCompany) || selected.role !== eventRole) return;
          if (!scopedCompanyId) window.history.replaceState(window.history.state, "", `#/insight/${res.id}`);
        } else if (res.company_id !== companyId) {
          targetCompany = res.company_id;
          setCompanyId(targetCompany);
        }
        if (res.status === "draft") addPendingInsight(res.id, res.headline || "");
        setReport(res);
      } catch (e) {
        if (!abort.signal.aborted) setError((e as Error).message);
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    };
    void run();
    return () => {
      stop();
      abort.abort();
    };
  }, [id, mode, eventCompany, eventRole, scopedCompanyId, scope, navigate, resetInteractions, requestVersion]);

  const draftId = current?.status === "draft" ? current.id : undefined;
  useEffect(() => {
    if (!draftId) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await api<InsightReport>(`/api/v2/insights/${encodeURIComponent(draftId)}`, { signal: abort.signal });
        if (abort.signal.aborted || (!scopedCompanyId && useAppStore.getState().companyId !== reportCompany)) return;
        if (next.company_id !== reportCompany) return;
        if (next.status !== "draft") {
          setReport((visible) => visible?.id === draftId ? next : visible);
          if (next.mode === "llm") showToast("Разбор уточнён AI");
          return;
        }
      } catch {
        if (abort.signal.aborted) return;
      }
      timer = setTimeout(poll, 700);
    };
    timer = setTimeout(poll, 700);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [draftId, reportCompany, scopedCompanyId, showToast]);

  const retry = () => {
    setLoading(true);
    setError("");
    setRequestVersion((version) => version + 1);
  };

  return { report: current, error, stageIdx, elapsedSec, isComposing, retry };
}
