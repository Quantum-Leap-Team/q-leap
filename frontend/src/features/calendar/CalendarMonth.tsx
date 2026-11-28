import React from "react";
import type { CalendarEventItem } from "../../types/api";
import { CAL_KIND, unent } from "../../utils/format";
import { calCls, calYmd } from "./calendarDates";

const CAL_WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

interface CalendarMonthProps {
  month: Date;
  today: string;
  byDay: Record<string, CalendarEventItem[]>;
  selectedDay: string | null;
  onSelectDay: (day: string) => void;
}

export function CalendarMonth({
  month,
  today,
  byDay,
  selectedDay,
  onSelectDay,
}: CalendarMonthProps) {
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const first = new Date(year, monthIndex, 1);
  const last = new Date(year, monthIndex + 1, 0);
  const lead = (first.getDay() + 6) % 7;
  const title = first.toLocaleDateString("ru-RU", {
    month: "long",
    year: "numeric",
  });

  const days: React.ReactNode[] = [];
  for (let i = 0; i < lead; i++) {
    days.push(
      <span key={`empty-${i}`} className="cal-cell cal-cell--empty" aria-hidden="true" />
    );
  }

  for (let d = 1; d <= last.getDate(); d++) {
    const key = calYmd(new Date(year, monthIndex, d));
    const evs = byDay[key] || [];
    const wd = (lead + d - 1) % 7;
    const isSelected = selectedDay === key;
    const isToday = key === today;
    const cls = [
      "cal-cell",
      evs.length ? `cal-cell--has ${calCls(evs[0])}` : "",
      isToday ? "cal-cell--today" : "",
      isSelected ? "cal-cell--selected" : "",
      key < today && !isSelected ? "cal-cell--past" : "",
      wd > 4 ? "cal-cell--we" : "",
    ]
      .filter(Boolean)
      .join(" ");

    if (evs.length) {
      const tooltip = evs
        .map((e) => `${(CAL_KIND[e.kind] || [e.kind])[0]}: ${unent(e.title)}`)
        .join("\n");
      days.push(
        <button
          key={key}
          type="button"
          className={cls}
          title={tooltip}
          onClick={() => onSelectDay(key)}
        >
          <div className="cal-cell__top">
            <b className="cal-cell__num">{d}</b>
            <span className="cal-cell__dot" aria-hidden="true" />
            {evs.length > 1 && <span className="cal-cell__more">+{evs.length - 1}</span>}
          </div>
          <span className="cal-cell__tag">
            {(CAL_KIND[evs[0].kind] || ["", evs[0].kind])[1]}
          </span>
        </button>
      );
    } else {
      days.push(
        <span key={key} className={cls}>
          <div className="cal-cell__top">
            <b className="cal-cell__num">{d}</b>
          </div>
        </span>
      );
    }
  }

  return (
    <div className="cg-month">
      <div className="cg-title">{title[0].toUpperCase() + title.slice(1)}</div>
      <div className="cg-wd">
        {CAL_WD.map((w, i) => (
          <span key={w} className={i > 4 ? "cg-we" : ""}>
            {w}
          </span>
        ))}
      </div>
      <div className="cg-days">{days}</div>
    </div>
  );
}
