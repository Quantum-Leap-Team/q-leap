import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import type { CalendarEventItem, CalendarResponse } from "../types/api";
import {
  CAL_KIND,
  daysTo,
  plural,
  safeUrl,
  short,
  unent,
} from "../utils/format";
import { useAppStore } from "../store/useAppStore";

const CAL_WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

function calYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(d.getDate()).padStart(2, "0")}`;
}

function calWhen(iso: string): string {
  const n = daysTo(iso);
  return n === 0
    ? "сегодня"
    : n > 0
    ? `через ${n} ${plural(n, "день", "дня", "дней")}`
    : `${-n} ${plural(-n, "день", "дня", "дней")} назад`;
}

function calHref(x: CalendarEventItem): string {
  if (x.kind === "task") return "/actions";
  if (x.event_id) return `/event/${x.event_id}`;
  return "";
}

function calCls(x: CalendarEventItem): string {
  return `cal--${x.kind}${x.late ? " cal--late" : ""}`;
}

export const CalendarPage: React.FC = () => {
  const navigate = useNavigate();
  const companyId = useAppStore((s) => s.companyId);
  const demo = useAppStore((s) => s.demo);
  const [monthOffset, setMonthOffset] = useState(0);
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);

  const { data: c, isLoading } = useQuery({
    queryKey: ["calendar", companyId, demo],
    enabled: Boolean(companyId),
    queryFn: () =>
      api<CalendarResponse>(
        `/api/v2/calendar?company_id=${encodeURIComponent(
          companyId
        )}&days=120&demo=${demo}`
      ),
  });

  if (isLoading || !c) {
    return (
      <div>
        <div className="skeleton-row" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );
  }

  const byDay: Record<string, CalendarEventItem[]> = {};
  c.items.forEach((x) => {
    byDay[x.date] = byDay[x.date] || [];
    byDay[x.date].push(x);
  });

  const t = new Date(c.today + "T00:00:00");
  const idx = (iso: string) => {
    const d = new Date(iso + "T00:00:00");
    return (
      (d.getFullYear() - t.getFullYear()) * 12 + d.getMonth() - t.getMonth()
    );
  };
  const minOff = c.items.length
    ? Math.min(0, ...c.items.map((x) => idx(x.date)))
    : 0;
  const maxOff = c.items.length
    ? Math.max(0, ...c.items.map((x) => idx(x.date) - 1))
    : 0;

  const renderMonth = (year: number, month: number) => {
    const first = new Date(year, month, 1);
    const last = new Date(year, month + 1, 0);
    const lead = (first.getDay() + 6) % 7;
    const title = first.toLocaleDateString("ru-RU", {
      month: "long",
      year: "numeric",
    });

    const days: React.ReactNode[] = [];
    for (let i = 0; i < lead; i++) {
      days.push(
        <span
          key={`empty-${i}`}
          className="cg-d cg-d--empty"
          aria-hidden="true"
        />
      );
    }

    for (let d = 1; d <= last.getDate(); d++) {
      const key = calYmd(new Date(year, month, d));
      const evs = byDay[key] || [];
      const wd = (lead + d - 1) % 7;
      const cls = [
        "cg-d",
        evs.length ? `cg-d--has ${calCls(evs[0])}` : "",
        key === c.today ? "cg-d--today" : "",
        key < c.today ? "cg-d--past" : "",
        wd > 4 ? "cg-d--we" : "",
      ]
        .filter(Boolean)
        .join(" ");

      if (evs.length) {
        days.push(
          <button
            key={key}
            type="button"
            className={cls}
            onMouseEnter={() => setHoveredDay(key)}
            onFocus={() => setHoveredDay(key)}
            onClick={() => {
              const targetEv = evs.find((e) => calHref(e));
              if (targetEv) {
                navigate(calHref(targetEv));
                return;
              }
              const el = document.querySelector(
                `.cal-item[data-cdate="${key}"]`
              );
              if (el) {
                el.scrollIntoView({ behavior: "smooth", block: "center" });
              }
            }}
          >
            <b>{d}</b>
            <span className="cg-t">
              {(CAL_KIND[evs[0].kind] || ["", evs[0].kind])[1]}
            </span>
            {evs.length > 1 && <i className="cg-n">+{evs.length - 1}</i>}
          </button>
        );
      } else {
        days.push(
          <span key={key} className={cls}>
            <b>{d}</b>
          </span>
        );
      }
    }

    return (
      <div className="cg-month">
        <div className="cg-title">
          {title[0].toUpperCase() + title.slice(1)}
        </div>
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
  };

  const monthA = new Date(t.getFullYear(), t.getMonth() + monthOffset, 1);
  const monthB = new Date(t.getFullYear(), t.getMonth() + monthOffset + 1, 1);

  const counts = Object.keys(CAL_KIND).map(
    (k) =>
      [k, c.items.filter((x) => x.kind === k).length] as [string, number]
  );

  // Group chronological items by month
  const groupedByMonth: Array<{ monthTitle: string; items: CalendarEventItem[] }> = [];
  c.items.forEach((x) => {
    const d = new Date(x.date + "T00:00:00");
    const mth = d.toLocaleDateString("ru-RU", {
      month: "long",
      year: "numeric",
    });
    const capMth = mth[0].toUpperCase() + mth.slice(1);
    const lastGrp = groupedByMonth[groupedByMonth.length - 1];
    if (!lastGrp || lastGrp.monthTitle !== capMth) {
      groupedByMonth.push({ monthTitle: capMth, items: [x] });
    } else {
      lastGrp.items.push(x);
    }
  });

  const hoveredEvents = hoveredDay ? byDay[hoveredDay] || [] : [];

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Календарь</h1>
          <p>
            Ключевые даты компании {companyId} на {c.horizon_days}{" "}
            {plural(c.horizon_days, "день", "дня", "дней")}:
            заседания Банка России по ставке с позицией Альфа-Банка, нормы и
            изменения из новостей, которые вступают в силу и касаются компании,
            сроки ваших действий и напоминания из разборов.
          </p>
        </div>
      </div>

      {c.items.length > 0 ? (
        <>
          <div className="kpis">
            {counts.map(([k, n]) => (
              <div key={k} className="kpi">
                <div className="kpi__v">{n}</div>
                <div className="kpi__l">{CAL_KIND[k][0]}</div>
              </div>
            ))}
          </div>

          <section
            className="panel cal-card"
            onMouseLeave={() => setHoveredDay(null)}
          >
            <div className="cg">
              <div className="cg-nav">
                <button
                  className="btn btn--ghost btn--small"
                  type="button"
                  disabled={monthOffset <= minOff}
                  onClick={() =>
                    setMonthOffset(Math.max(minOff, monthOffset - 1))
                  }
                >
                  ‹
                </button>
                <div className="cg-legend small">
                  {Object.entries(CAL_KIND).map(([k, [l]]) => (
                    <span key={k} className={`cal--${k}`}>
                      {l}
                    </span>
                  ))}
                </div>
                <button
                  className="btn btn--ghost btn--small"
                  type="button"
                  disabled={monthOffset >= maxOff}
                  onClick={() =>
                    setMonthOffset(Math.min(maxOff, monthOffset + 1))
                  }
                >
                  ›
                </button>
              </div>

              <div className="cg-wrap">
                {renderMonth(monthA.getFullYear(), monthA.getMonth())}
                {renderMonth(monthB.getFullYear(), monthB.getMonth())}
              </div>

              {hoveredDay && hoveredEvents.length > 0 && (
                <div
                  className="cg-pop"
                  role="tooltip"
                  style={{
                    position: "relative",
                    marginTop: 12,
                    width: "100%",
                  }}
                >
                  {hoveredEvents.map((x, idx) => {
                    const d = new Date(hoveredDay + "T00:00:00");
                    const href = calHref(x);
                    return (
                      <div key={idx} className={`cp ${calCls(x)}`}>
                        <div className="cp__band" />
                        <div className="cp__body">
                          <div className="cp__top">
                            <span className="cal-pill">
                              {(CAL_KIND[x.kind] || [x.kind])[0]}
                            </span>
                            <span className="small muted">
                              {d.toLocaleDateString("ru-RU", {
                                weekday: "long",
                                day: "numeric",
                                month: "long",
                              })}{" "}
                              · {calWhen(hoveredDay)}
                            </span>
                          </div>
                          <b>{unent(x.title)}</b>
                          {x.note && <p>{short(x.note, 220)}</p>}
                          {x.demo && <span className="demo-tag">Демо</span>}
                          {href && (
                            <span
                              className="cp__cta"
                              style={{ cursor: "pointer" }}
                              onClick={() => navigate(href)}
                            >
                              Нажмите —{" "}
                              {x.kind === "task"
                                ? "к «Моим действиям»"
                                : "открыть разбор"}{" "}
                              →
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          <section className="panel">
            <div className="panel__title">События по датам</div>
            {groupedByMonth.map((grp) => (
              <React.Fragment key={grp.monthTitle}>
                <h3 className="cal-month">{grp.monthTitle}</h3>
                <ul className="cal-list">
                  {grp.items.map((x, idx) => {
                    const d = new Date(x.date + "T00:00:00");
                    const href = calHref(x);
                    return (
                      <li
                        key={`${x.date}-${idx}`}
                        className={`cal-item ${calCls(x)}`}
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
                              className={`small ${x.late ? "bad" : "muted"}`}
                            >
                              {x.late ? "срок прошёл · " : ""}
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
                            <div className="small muted">
                              {short(x.note, 260)}
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </React.Fragment>
            ))}

            <p className="small muted" style={{ marginTop: 14 }}>
              Даты заседаний —{" "}
              <a
                href={safeUrl(c.source_url)}
                target="_blank"
                rel="noopener noreferrer"
              >
                календарь Банка России
              </a>
              . Даты вступления в силу извлекаются из текста новостей правилами
              (без AI) и показываются, если событие касается компании. Сроки —
              из «Моих действий». Напоминания — кнопка «Напомнить» в разборе
              события.
            </p>
          </section>
        </>
      ) : (
        <div className="state">
          <h3>Ключевых дат нет</h3>
          <p>
            В ближайшие {c.horizon_days}{" "}
            {plural(c.horizon_days, "день", "дня", "дней")} нет заседаний ЦБ,
            норм, вступающих
            в силу, и сроков действий.
          </p>
        </div>
      )}
    </div>
  );
};
