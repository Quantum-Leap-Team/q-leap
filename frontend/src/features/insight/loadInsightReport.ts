import { api, ApiError } from "../../api/client";
import type { InsightReport } from "../../types/api";

type EventContext = { companyId: string; role: string };

const RETRY_DELAYS_MS = [500, 1000];

export async function loadInsightReport(id: string, signal: AbortSignal, event?: EventContext): Promise<InsightReport> {
  for (let attempt = 0; ; attempt += 1) {
    signal.throwIfAborted();
    try {
      return await (event
        ? api<InsightReport>("/api/v2/insights", {
            method: "POST",
            signal,
            body: { company_id: event.companyId, event_id: id, role: event.role },
          })
        : api<InsightReport>(`/api/v2/insights/${encodeURIComponent(id)}`, { signal }));
    } catch (error) {
      signal.throwIfAborted();
      const transient = error instanceof TypeError
        || (error instanceof ApiError && [502, 503, 504].includes(error.status));
      if (!transient) throw error;
      const delay = RETRY_DELAYS_MS[attempt];
      if (delay === undefined) {
        throw new Error("Связь с сервером прервалась. Попробуйте ещё раз.");
      }
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  }
}
