import { api } from "./client";
import type { CalendarResponse } from "../types/api";

export function fetchCalendar(companyId: string, days: number, demo: boolean) {
  return api<CalendarResponse>(
    `/api/v2/calendar?company_id=${encodeURIComponent(companyId)}&days=${days}&demo=${demo}`
  );
}
