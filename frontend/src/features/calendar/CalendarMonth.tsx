import React from "react";
import type { CalendarEventItem } from "../../types/api";
import { CAL_KIND, unent } from "../../utils/format";
import { calCls, calYmd } from "./calendarDates";

const CAL_WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

const CELL_LABEL: Record<string, string> = {
  cbr: "Ставка",
  norm: "Закон",
  task: "Задача",
  remind: "Срок",
};

interface CalendarMonthProps {
  month: Date;
  today: string;
  byDay: Record<string, CalendarEventItem[]>;
  selectedDay: string | null;
  onSelectDay: (day: string, anchorEl: HTMLButtonElement) => void;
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
      const shortTag = CELL_LABEL[evs[0].kind] || "Дата";
      const ariaSummary = evs
        .map((e) => `${(CAL_KIND[e.kind] || [e.kind])[0]}: ${unent(e.title)}`)
        .join("; ");
      days.push(
        <button
          key={key}
          type="button"
          className={cls}
          aria-expanded={isSelected}
          aria-label={`${d} ${title} — ${ariaSummary}`}
          onClick={(e) => onSelectDay(key, e.currentTarget)}
        >
          <div className="cal-cell__top">
            <b className="cal-cell__num">{d}</b>
            {evs.length > 1 ? (
              <span className="cal-cell__more">+{evs.length - 1}</span>
            ) : (
              <span className="cal-cell__dot" aria-hidden="true" />
            )}
          </div>
          <span className="cal-cell__tag">{shortTag}</span>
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
