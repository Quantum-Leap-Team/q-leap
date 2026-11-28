import { fetchCalendar } from "../../api/calendar";
import React from "react";
import { useQuery } from "@tanstack/react-query";
import { CAL_KIND, fmtDay, unent } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";

import { calHref, calWhen, selectCalendarFocus } from "../../features/calendar/calendarDates";
import { calItemKey, loadHiddenMap } from "../../features/calendar/hiddenCalendarItems";
export const UpcomingDatesWidget: React.FC = () => {
  const companyId = useAppStore((s) => s.companyId);
  const demo = useAppStore((s) => s.demo);

  const { data } = useQuery({
    queryKey: ["calendar", companyId, demo],
    enabled: Boolean(companyId),
    queryFn: () => fetchCalendar(companyId, 120, demo),
  });

  if (!data) return null;
  const hidden = new Set(loadHiddenMap()[companyId] || []);
  const { next: item } = selectCalendarFocus(data.items.filter((x) => !hidden.has(calItemKey(x))), data.today);
  if (!item) return null;
  const href = calHref(item) || "/calendar";

  return (
    <section className="w cal">
      <div className="w__head">
        <h3>Ближайшие даты</h3>
        <a href="#/calendar" aria-label="Календарь">
          ›
        </a>
      </div>
      <ul className="w__list">
        <li>
          <div className={`cal__row cal--${item.kind}`}>
            <span className="cal__date">{fmtDay(item.date)}<small>{calWhen(item.date)}</small></span>
            <span>
              <span className="cal-pill">{CAL_KIND[item.kind]?.[0]}</span>{" "}
              <a href={`#${href}`}>{unent(item.title)}</a>
            </span>
          </div>
        </li>
      </ul>
    </section>
  );
};
