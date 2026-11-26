import type { CalendarEventItem } from "../../types/api";
import { daysTo, plural } from "../../utils/format";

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

export function calHref(x: CalendarEventItem): string {
  if (x.kind === "task") return "/actions";
  if (x.event_id) return `/event/${x.event_id}`;
  return "";
}

export function calCls(x: CalendarEventItem): string {
  return `cal--${x.kind}${x.late ? " cal--late" : ""}`;
}
