import { useCallback, useEffect, useState } from "react";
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

// Этапы фонового AI-уточнения после выдачи черновика (статус-бар «AI уточняет
// разбор», окно 15–45 с): динамическая смена как на экране загрузки.
export const REFINE_STAGES = [
  "AI углубляет формулировки разбора",
  "Сверяет выводы с источниками",
  "Перепроверяет позицию Альфа-Банка и количественные оценки",
  "Исправляет утверждения без подтверждения",
  "Готовит финальную версию",
];

type InsightRouteMode = "event" | "insight";

/* =========================================================================
 * Уточнённая версия разбора: применение по кнопке «Показать»
 * ========================================================================= */

/**
 * Черновики, которые прямо сейчас опрашивает открытая страница разбора.
 * Глобальный опрос в useApplicationEffects пропускает эти id,
 * чтобы не запрашивать один и тот же разбор дважды.
 */
export const activeDraftInsights = new Set<string>();

export function useInsightReport(
  id: string | undefined,
  mode: InsightRouteMode,
  resetInteractions: () => void
) {
  const showToast = useAppStore((state) => state.showToast);
  const removePendingInsight = useAppStore((state) => state.removePendingInsight);
  const readNote = useAppStore((state) => state.readNote);

  const [stageIdx, setStageIdx] = useState(0);
  const [refineIdx, setRefineIdx] = useState(0);
  const [report, setReport] = useState<InsightReport | null>(null);
  // Уточнённая версия ждёт действия пользователя: текст на экране не меняем
  const [readyReport, setReadyReport] = useState<InsightReport | null>(null);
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

  // Смена этапов в статус-баре, пока черновик уточняется и уточнённая версия
  // ещё не ждёт нажатия «Показать». В зависимостях примитивы: опрос каждые
  // 3,5 с создаёт новый объект report и не должен сбрасывать анимацию.
  const draftStatus = report?.status;
  const draftId = report?.id;
  useEffect(() => {
    if (draftStatus !== "draft" || readyReport) {
      setRefineIdx(0);
      return;
    }
    const timer = setInterval(() => {
      setRefineIdx((prev) =>
        prev < REFINE_STAGES.length - 1 ? prev + 1 : prev
      );
    }, 5500);
    return () => clearInterval(timer);
  }, [draftStatus, draftId, readyReport]);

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
    if (readyReport) return; // версия уже получена и ждёт нажатия «Показать»
    const insightId = report.id;
    // Пока страница разбора опрашивает этот id, глобальный опрос его пропускает
    activeDraftInsights.add(insightId);
    const timer = setTimeout(async () => {
      try {
        const d = await api<InsightReport>(
          `/api/v2/insights/${encodeURIComponent(insightId)}`
        );
        if (d.status !== "draft") {
          // Не подменяем разбор молча: версия ждёт явного действия читателя
          setReadyReport(d);
          // Читатель уже видит состояние «готово» на странице — фоновый трекинг не нужен
          removePendingInsight(d.id);
        } else {
          setReport({ ...d });
        }
      } catch {
        // retry
      }
    }, 3500);
    return () => {
      activeDraftInsights.delete(insightId);
      clearTimeout(timer);
    };
  }, [report, readyReport, removePendingInsight]);

  const hasUpdate = readyReport !== null;

  /**
   * Применяет уточнённую версию по нажатию «Показать».
   */
  const applyUpdate = useCallback(() => {
    const next = readyReport;
    if (!next) return;
    setReport(next);
    setReadyReport(null);
    // Читатель уже увидел новую версию — уведомление в колокольчике не копим
    removePendingInsight(next.id);
    readNote(`#/insight/${next.id}`);
    showToast(next.mode === "llm" ? "Разбор уточнён AI" : "Разбор готов");
  }, [readyReport, removePendingInsight, readNote, showToast]);

  return {
    report,
    loading,
    error,
    stageIdx,
    refineIdx,
    readyReport,
    hasUpdate,
    applyUpdate,
  };
}
