import type { CalendarEventItem } from "../../types/api";
import { CAL_KIND, unent } from "../../utils/format";
import { calYmd } from "./calendarDates";
import { type CalendarSyncPrefs } from "./calendarSync";

function escapeIcsText(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

export function buildIcsContent(
  items: CalendarEventItem[],
  companyName: string,
  alertBefore: CalendarSyncPrefs["alertBefore"]
): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const trigger = alertBefore === "3d" ? "-P3D" : alertBefore === "1d" ? "-P1D" : "PT9H";

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Alfa-Business//Business Radar Calendar//RU",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:Бизнес-радар — ${escapeIcsText(companyName)}`,
  ];

  items.forEach((item, idx) => {
    const startDate = new Date(item.date + "T00:00:00");
    const endDate = new Date(startDate);
    endDate.setDate(endDate.getDate() + 1);
    const dtStart = calYmd(startDate).replace(/-/g, "");
    const dtEnd = calYmd(endDate).replace(/-/g, "");
    const kindLabel = (CAL_KIND[item.kind] || [item.kind])[0];
    const summary = `[${kindLabel}] ${unent(item.title)}`;
    const desc = item.note ? unent(item.note) : kindLabel;

    lines.push(
      "BEGIN:VEVENT",
      `UID:qleap-${dtStart}-${idx}@alfabank.ru`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${dtStart}`,
      `DTEND;VALUE=DATE:${dtEnd}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `DESCRIPTION:${escapeIcsText(desc)}`,
      "BEGIN:VALARM",
      `TRIGGER:${trigger}`,
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeIcsText(summary)}`,
      "END:VALARM",
      "END:VEVENT"
    );
  });

  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}
