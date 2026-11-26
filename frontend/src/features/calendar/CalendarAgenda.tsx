import { ArrowUpRight, Trash2 } from "lucide-react";
import { CAL_KIND, safeUrl, short, unent } from "../../utils/format";
import type { Dispatch, SetStateAction } from "react";
import type { CalendarEventItem, CalendarResponse } from "../../types/api";
import { calCls, calHref, calWhen } from "./calendarDates";

interface CalendarAgendaProps {
  selectedDay: string | null;
  hiddenCount: number;
  restoreHiddenItems: () => void;
  setSelectedDay: Dispatch<SetStateAction<string | null>>;
  filteredItems: CalendarEventItem[];
  groupedByMonth: { monthTitle: string; items: CalendarEventItem[] }[];
  c: CalendarResponse;
  removeEventTitle: (item: CalendarEventItem) => string;
  handleRemoveEvent: (item: CalendarEventItem) => void;
}

export function CalendarAgenda({
  selectedDay,
  hiddenCount,
  restoreHiddenItems,
  setSelectedDay,
  filteredItems,
  groupedByMonth,
  c,
  removeEventTitle,
  handleRemoveEvent,
}: CalendarAgendaProps) {
  return (
    <section className="panel cal-agenda">
      <div className="cal-agenda__head">
        <div className="panel__title" style={{ marginBottom: 0 }}>
          {selectedDay ? "События выбранного дня" : "Расписание по датам"}
        </div>
        <div className="cal-item__actions">
          {hiddenCount > 0 && (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={restoreHiddenItems}
            >
              Вернуть скрытые ({hiddenCount})
            </button>
          )}
          {selectedDay && (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => setSelectedDay(null)}
            >
              Все даты ({filteredItems.length})
            </button>
          )}
        </div>
      </div>

      {groupedByMonth.length > 0 ? (
        groupedByMonth.map((grp) => (
          <div key={grp.monthTitle} className="cal-month-group">
            <h3 className="cal-month">{grp.monthTitle}</h3>
            <ul className="cal-list">
              {grp.items.map((x, idx) => {
                const d = new Date(x.date + "T00:00:00");
                const href = calHref(x);
                return (
                  <li
                    key={`${x.date}-${idx}`}
                    className={`cal-item cal-item--modern ${calCls(x)}`}
                    data-cdate={x.date}
                  >
                    <div className="cal-item__date">
                      <b>{d.getDate()}</b>
                      <span>
                        {d.toLocaleDateString("ru-RU", {
                          weekday: "short",
                        })}
                      </span>
                    </div>
                    <div className="cal-item__body">
                      <div className="cal-item__top">
                        <span className="cal-pill">
                          {(CAL_KIND[x.kind] || [x.kind])[0]}
                        </span>
                        <span
                          className={`cal-when-tag ${
                            x.late ? "is-late" : x.date === c.today ? "is-today" : ""
                          }`}
                        >
                          {x.late ? "просрочено, " : ""}
                          {calWhen(x.date)}
                        </span>
                        {x.demo && <span className="demo-tag">Демо</span>}
                      </div>
                      {href ? (
                        <a className="cal-item__t" href={`#${href}`}>
                          {unent(x.title)}
                        </a>
                      ) : (
                        <b className="cal-item__t">{unent(x.title)}</b>
                      )}
                      {x.note && (
                        <div className="cal-item__note">{short(unent(x.note), 260)}</div>
                      )}
                    </div>
                    <div className="cal-item__actions">
                      {href && (
                        <a className="cal-item__go" href={`#${href}`} aria-label="Открыть">
                          <span>{x.kind === "task" ? "Задачи" : "Разбор"}</span>
                          <ArrowUpRight size={14} aria-hidden="true" />
                        </a>
                      )}
                      <button
                        type="button"
                        className="cal-item__del"
                        title={removeEventTitle(x)}
                        aria-label={removeEventTitle(x)}
                        onClick={() => handleRemoveEvent(x)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))
      ) : (
        <p className="muted small" style={{ marginTop: 12 }}>
          Нет событий по выбранному фильтру.
        </p>
      )}

      <p className="cal-footnote small muted">
        График заседаний по ставке загружается с{" "}
        <a href={safeUrl(c.source_url)} target="_blank" rel="noopener noreferrer">
          официального календаря Банка России
        </a>
        . Даты вступления законов в силу извлекаются из публикаций детерминированными
        правилами и показываются только по событиям, релевантным профилю компании.
        Напоминания добавляются кнопкой «Напомнить в календаре» в разборе события и
        удаляются здесь кнопкой удаления.
      </p>
    </section>
  );
}
