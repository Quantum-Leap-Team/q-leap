import { fetchCalendar } from "../../api/calendar";
import React from "react";
import { useQuery } from "@tanstack/react-query";
import type { CalendarEventItem } from "../../types/api";
import { CAL_KIND, daysTo, fmtDay, plural, short } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";

// ---------------------------------------------------------------- "Ближайшие даты" Widget
export const UpcomingDatesWidget: React.FC = () => {
  const companyId = useAppStore((s) => s.companyId);
  const demo = useAppStore((s) => s.demo);

  const { data } = useQuery({
    queryKey: ["calendar-widget", companyId, demo],
    enabled: Boolean(companyId),
    queryFn: () => fetchCalendar(companyId, 90, demo),
  });

  if (!data) return null;
  const xs = data.items.filter((x) => x.date >= data.today || x.late).slice(0, 5);
  if (!xs.length) return null;

  const calWhen = (iso: string) => {
    const n = daysTo(iso);
    return n === 0
      ? "сегодня"
      : n > 0
        ? `через ${n} ${plural(n, "день", "дня", "дней")}`
        : `${-n} ${plural(-n, "день", "дня", "дней")} назад`;
  };
  const calHref = (x: CalendarEventItem) =>
    x.kind === "task"
      ? "#/actions"
      : x.event_id
        ? `#/event/${x.event_id}`
        : x.kind === "remind"
          ? "#/calendar"
          : "";

  return (
    <section className="w cal">
      <div className="w__head">
        <h3>Ближайшие даты</h3>
        <a href="#/calendar" aria-label="Календарь">
          ›
        </a>
      </div>
      <ul className="w__list">
        {xs.map((x, idx) => {
          const href = calHref(x);
          const pillLabel = (CAL_KIND[x.kind] || [x.kind])[0];
          return (
            <li key={`${x.date}-${idx}`}>
              <div className={`cal__row cal--${x.kind}${x.late ? " cal--late" : ""}`}>
                <span className="cal__date">
                  {fmtDay(x.date)}
                  <small className={x.late ? "bad" : ""}>
                    {x.late ? "срок прошёл" : calWhen(x.date)}
                  </small>
                </span>
                <span>
                  <span className="cal-pill">{pillLabel}</span>{" "}
                  {href ? (
                    <a href={href}>{short(x.title, 90)}</a>
                  ) : (
                    <b>{short(x.title, 90)}</b>
                  )}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
};
