import type { CalendarEventItem } from "../../types/api";
import { daysTo, plural } from "../../utils/format";

export type RateMeetingSection = "home" | "calendar";

export function calYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(d.getDate()).padStart(2, "0")}`;
}

export function calWhen(iso: string): string {
  const n = daysTo(iso);
  return n === 0
    ? "сегодня"
    : n > 0
      ? `через ${n} ${plural(n, "день", "дня", "дней")}`
      : `${-n} ${plural(-n, "день", "дня", "дней")} назад`;
}

export function calHref(x: CalendarEventItem, rateSection: RateMeetingSection = "calendar"): string {
  if (x.kind === "task") return x.task_id ? `/actions?task=${x.task_id}` : "/actions";
  if (x.kind === "cbr") return `/${rateSection}/rate/${x.date}`;
  if (x.event_id) return `/event/${x.event_id}`;
  return "";
}

export function calCls(x: CalendarEventItem): string {
  return `cal--${x.kind}${x.late ? " cal--late" : ""}`;
}

export function selectCalendarFocus(items: CalendarEventItem[], today: string) {
  const upcoming = items.filter((item) => item.date >= today && !item.late);
  const byDate = (a: CalendarEventItem, b: CalendarEventItem) => a.date.localeCompare(b.date);
  const deadlines = upcoming.filter((item) => item.kind === "task" || (
    item.kind === "norm" && item.applicability_confirmed
  )).sort((a, b) => byDate(a, b) || Number(b.kind === "norm") - Number(a.kind === "norm"));
  return {
    next: deadlines[0]
      || upcoming.filter((item) => item.kind === "remind").sort(byDate)[0]
      || upcoming.filter((item) => item.kind === "cbr" && item.company_relevant).sort(byDate)[0],
    overdue: items.filter((item) => item.late && ["task", "remind"].includes(item.kind)).sort(byDate),
  };
}
