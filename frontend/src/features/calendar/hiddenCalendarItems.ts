import type { CalendarEventItem } from "../../types/api";

const CAL_HIDDEN_KEY = "qleap.calendar.hidden.v1";

export function loadHiddenMap(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(CAL_HIDDEN_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveHiddenMap(map: Record<string, string[]>): void {
  try {
    localStorage.setItem(CAL_HIDDEN_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function calItemKey(x: CalendarEventItem): string {
  return `${x.kind}:${x.date}:${x.event_id || x.title}`;
}
