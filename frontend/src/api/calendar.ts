import { api, type ApiRequestOptions } from "./client";
import type { CalendarResponse, CompanyDetail } from "../types/api";

export function rateMeetingImpact(flags?: CompanyDetail["profile_flags"]) {
  if (flags?.floating_rate === true) return {
    title: "Решение ЦБ может изменить платежи по кредитам с плавающей ставкой",
    step: "Сверить даты пересмотра ставок в договорах.",
  };
  if (flags?.has_deposits === true) return {
    title: "Решение ЦБ может изменить доходность новых размещений компании",
    step: "Проверить даты окончания депозитов и условия продления.",
  };
  return {
    title: "Ключевая ставка может изменить стоимость нового финансирования компании",
    step: "Сверить планы заимствований перед заседанием ЦБ.",
  };
}

export function fetchCalendar(companyId: string, days: number, demo: boolean, options?: ApiRequestOptions) {
  return api<CalendarResponse>(
    `/api/v2/calendar?company_id=${encodeURIComponent(companyId)}&days=${days}&demo=${demo}`, options,
  );
}
