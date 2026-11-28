import { fetchCalendar } from "../../api/calendar";
import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import type { CalendarEventItem } from "../../types/api";
import { CAL_KIND, daysTo, fmtDay, plural, short, unent } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";

const MONTHS_SHORT = [
  "янв", "фев", "мар", "апр", "май", "июн",
  "июл", "авг", "сен", "окт", "ноя", "дек",
];

function splitDateTile(iso: string): { day: string; mon: string } {
  const parts = iso.slice(0, 10).split("-");
  const day = String(Number(parts[2] || "0"));
  const mon = MONTHS_SHORT[Math.max(0, Math.min(11, Number(parts[1] || "1") - 1))] || "";
  return { day, mon };
}

// ---------------------------------------------------------------- "Ближайшие даты" Widget
export const UpcomingDatesWidget: React.FC = () => {
  const companyId = useAppStore((s) => s.companyId);
  const demo = useAppStore((s) => s.demo);
  const openChat = useAppStore((s) => s.openChat);

  const { data } = useQuery({
    queryKey: ["calendar-widget", companyId, demo],
    enabled: Boolean(companyId),
    queryFn: () => fetchCalendar(companyId, 90, demo),
  });

  if (!data) return null;
  const xs = data.items.filter((x) => x.date >= data.today || x.late).slice(0, 4);
  if (!xs.length) return null;

  const calWhen = (iso: string) => {
    const n = daysTo(iso);
    return n === 0
      ? "Сегодня"
      : n > 0
        ? `Через ${n} ${plural(n, "день", "дня", "дней")}`
        : `Просрочено на ${-n} ${plural(-n, "день", "дня", "дней")}`;
  };
  const calHref = (x: CalendarEventItem) =>
    x.kind === "task"
      ? "#/actions"
      : x.event_id
        ? `#/event/${x.event_id}`
        : x.kind === "remind"
          ? "#/calendar"
          : "";

  const nearest = xs[0];
  const rest = xs.slice(1, 3);
  const nearestTile = splitDateTile(nearest.date);
  const nearestHref = calHref(nearest);
  const nearestKind = (CAL_KIND[nearest.kind] || [nearest.kind])[0];

  return (
    <section className="w cal">
      <div className="w__head">
        <h3>Ближайшие даты</h3>
        <a href="#/calendar" aria-label="Календарь">
          ›
        </a>
      </div>

      {/* Главное ближайшее событие: чистая плитка даты + 2 строки без визуального шума */}
      <div className={`cal-spot ${nearest.late ? "is-late" : ""}`}>
        <div className="cal-spot__tile" aria-hidden="true">
          <span className="cal-spot__day">{nearestTile.day}</span>
          <span className="cal-spot__mon">{nearestTile.mon}</span>
        </div>
        <div className="cal-spot__body">
          <div className="cal-spot__meta">
            <span className={nearest.late ? "cal-spot__when is-late" : "cal-spot__when"}>
              {calWhen(nearest.date)}
            </span>
            <span>·</span>
            <span>{nearestKind}</span>
          </div>
          <div className="cal-spot__title">
            {nearestHref ? (
              <a href={nearestHref}>{short(unent(nearest.title), 68)}</a>
            ) : (
              <span>{short(unent(nearest.title), 68)}</span>
            )}
          </div>
          <button
            type="button"
            className="cal-spot__ai"
            onClick={() =>
              openChat(
                `Что важно учесть нашей компании к ${fmtDay(nearest.date)} по событию «${short(
                  unent(nearest.title),
                  90
                )}»?`,
                true
              )
            }
          >
            <Sparkles size={12} aria-hidden="true" />
            <span>Подготовиться с AI</span>
          </button>
        </div>
      </div>

      {/* Компактные следующие даты в 1 строку */}
      {rest.length > 0 && (
        <ul className="cal-mini-list">
          {rest.map((x, idx) => {
            const href = calHref(x);
            return (
              <li key={`${x.date}-${idx}`} className="cal-mini-row">
                <span className="cal-mini-row__date">{fmtDay(x.date)}</span>
                <span className="cal-mini-row__title" title={unent(x.title)}>
                  {href ? (
                    <a href={href}>{unent(x.title)}</a>
                  ) : (
                    unent(x.title)
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
