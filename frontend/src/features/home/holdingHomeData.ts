import type { CalendarResponse, PortfolioCompanyStat, PortfolioPrioritySignal, TaskRecord, UserCompanyBrief } from "../../types/api";
import { calItemKey } from "../calendar/hiddenCalendarItems";

export function holdingCompanyRows(companies: UserCompanyBrief[], stats: PortfolioCompanyStat[]) {
  const byId = new Map(stats.map((stat) => [stat.id, stat]));
  return companies.map((company) => ({
    id: company.id,
    label: company.demo_label || company.okved || company.id,
    stat: byId.get(company.id),
  })).sort((a, b) => (b.stat?.risk.index ?? -1) - (a.stat?.risk.index ?? -1));
}

export function holdingRevenue(companies: UserCompanyBrief[]) {
  if (!companies.length || companies.some(({ revenue }) => typeof revenue !== "number" || !Number.isFinite(revenue) || revenue < 0)) {
    return null;
  }
  return companies.reduce((sum, company) => sum + (company.revenue ?? 0), 0);
}

export function holdingSignals(signals: PortfolioPrioritySignal[], companyIds: string[]) {
  const allowed = new Set(companyIds);
  return signals.filter((signal) => allowed.has(signal.lead_company_id)).slice(0, 5);
}

export function holdingTasks(tasks: TaskRecord[], companyIds: string[]) {
  const allowed = new Set(companyIds);
  return tasks.filter((task) => allowed.has(task.company_id) && task.status !== "done")
    .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999") || a.id - b.id).slice(0, 3);
}

export function holdingDeadline(calendars: Array<{ companyId: string; data: CalendarResponse }>, hiddenByCompany: Record<string, string[]>) {
  const deadlines = calendars.flatMap(({ companyId, data }) => {
    const hidden = new Set(hiddenByCompany[companyId] ?? []);
    return data.items.filter((item) => item.date >= data.today && !item.late && !hidden.has(calItemKey(item))
      && (item.kind === "task" || (item.kind === "norm" && item.applicability_confirmed)))
      .map((item) => ({ companyId, item }));
  });
  return deadlines.sort((a, b) => a.item.date.localeCompare(b.item.date)
    || Number(b.item.kind === "norm") - Number(a.item.kind === "norm"))[0];
}
