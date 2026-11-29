import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/PageHeader";
import { fetchCalendar } from "../api/calendar";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Download,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type { CalendarEventItem } from "../types/api";
import { CAL_KIND, fmtDay, plural, short, unent } from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import { CalendarSyncCard } from "../features/calendar/CalendarSyncCard";
import { CalendarAgenda } from "../features/calendar/CalendarAgenda";

import { CalendarMonth } from "../features/calendar/CalendarMonth";
import {
  calCls,
  calHref,
  calWhen,
  selectCalendarFocus,
} from "../features/calendar/calendarDates";
import { buildIcsContent } from "../features/calendar/calendarExport";
import {
  PROVIDERS,
  loadSyncPrefs,
  saveSyncPrefs,
  type CalendarSyncPrefs,
  type CalKindKey,
  type ProviderId,
} from "../features/calendar/calendarSync";
import {
  calItemKey,
  loadHiddenMap,
  saveHiddenMap,
} from "../features/calendar/hiddenCalendarItems";

interface PopoverPos {
  top: number;
  left: number;
  placeAbove: boolean;
  bottomOffset: number;
}

export const CalendarPage: React.FC = () => {
  const me = useAppStore((s) => s.me);
  const companyId = useAppStore((s) => s.companyId);
  const demo = useAppStore((s) => s.demo);
  const showToast = useAppStore((s) => s.showToast);

  const [monthOffset, setMonthOffset] = useState(0);
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [popPos, setPopPos] = useState<PopoverPos | null>(null);
  const [syncPrefs, setSyncPrefs] = useState<CalendarSyncPrefs>(loadSyncPrefs);
  const [syncConfigOpen, setSyncConfigOpen] = useState(false);
  const [copiedFeed, setCopiedFeed] = useState(false);
  const [hiddenMap, setHiddenMap] = useState<Record<string, string[]>>(loadHiddenMap);

  const cardRef = useRef<HTMLElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const qc = useQueryClient();
  const { data: c, isLoading } = useQuery({
    queryKey: ["calendar", companyId, demo],
    enabled: Boolean(companyId),
    queryFn: () => fetchCalendar(companyId, 120, demo),
  });

  useEffect(() => {
    if (!selectedDay) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedDay(null);
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if ((target as HTMLElement).closest?.(".cal-cell--has")) return;
      setSelectedDay(null);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [selectedDay]);

  const deleteReminder = async (id: number) => {
    try {
      await api(`/api/v2/reminders/${id}`, { method: "DELETE" });
      showToast("Напоминание удалено из календаря");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["calendar"] }),
      ]);
    } catch (e) {
      showToast(`Не удалось удалить: ${(e as Error).message}`, true);
    }
  };

  const removeTaskFromCalendar = async (taskId: number) => {
    try {
      await api(`/api/v2/tasks/${taskId}`, {
        method: "PATCH",
        body: { due: "" },
      });
      showToast("Убрано из календаря (задача осталась в «Моих действиях»)");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["calendar"] }),
        qc.invalidateQueries({ queryKey: ["tasks-requests"] }),
      ]);
    } catch (e) {
      showToast(`Не удалось убрать из календаря: ${(e as Error).message}`, true);
    }
  };

  const hideCalendarItem = (item: CalendarEventItem) => {
    const cid = companyId || "_global";
    const key = calItemKey(item);
    const cur = hiddenMap[cid] || [];
    if (cur.includes(key)) return;
    const next = { ...hiddenMap, [cid]: [...cur, key] };
    setHiddenMap(next);
    saveHiddenMap(next);
    showToast("Событие убрано из календаря");
  };

  const restoreHiddenItems = () => {
    const cid = companyId || "_global";
    if (!(hiddenMap[cid] || []).length) return;
    const next = { ...hiddenMap, [cid]: [] };
    setHiddenMap(next);
    saveHiddenMap(next);
    showToast("Скрытые события возвращены в календарь");
  };

  const handleRemoveEvent = (item: CalendarEventItem) => {
    if (item.kind === "remind" && item.reminder_id) {
      void deleteReminder(item.reminder_id);
      return;
    }
    if (item.kind === "task" && item.task_id) {
      void removeTaskFromCalendar(item.task_id);
      return;
    }
    hideCalendarItem(item);
  };

  const removeEventTitle = (item: CalendarEventItem) => {
    if (item.kind === "remind") return "Удалить напоминание из календаря";
    if (item.kind === "task")
      return "Убрать из календаря (задача останется в «Моих действиях»)";
    return "Убрать событие из календаря";
  };

  const compBrief = me?.companies?.find((comp) => comp.id === companyId);
  const compName = compBrief?.demo_label || companyId;

  const updateSyncPrefs = (next: CalendarSyncPrefs) => {
    setSyncPrefs(next);
    saveSyncPrefs(next);
  };

  const toggleProvider = (pid: ProviderId) => {
    const p = PROVIDERS.find((x) => x.id === pid);
    const nextVal = !syncPrefs.providers[pid];
    updateSyncPrefs({
      ...syncPrefs,
      providers: {
        ...syncPrefs.providers,
        [pid]: nextVal,
      },
    });
    showToast(
      nextVal
        ? `${p?.name || "Календарь"} подключён`
        : `Синхронизация с ${p?.name || "календарём"} отключена`
    );
  };

  const toggleLayer = (layer: CalKindKey) => {
    updateSyncPrefs({
      ...syncPrefs,
      layers: {
        ...syncPrefs.layers,
        [layer]: !syncPrefs.layers[layer],
      },
    });
  };

  const webcalUrl = `webcal://business.alfabank.ru/api/cal/${companyId || "company"}/radar.ics`;

  const handleCopyWebcal = async () => {
    try {
      await navigator.clipboard.writeText(webcalUrl);
      setCopiedFeed(true);
      showToast("Ссылка iCal-подписки скопирована");
      setTimeout(() => setCopiedFeed(false), 2200);
    } catch {
      showToast("Не удалось скопировать ссылку", true);
    }
  };

  const hiddenKeys = useMemo(
    () => new Set(hiddenMap[companyId || "_global"] || []),
    [hiddenMap, companyId]
  );

  const visibleItems = useMemo(() => {
    if (!c) return [];
    const seen = new Set<string>();
    const deduped: CalendarEventItem[] = [];
    for (const x of c.items) {
      if (hiddenKeys.has(calItemKey(x))) continue;
      const cleanTitle = x.title
        .replace(/^(Риск|Возможность|Под наблюдением|Смешанное влияние)\s*·\s*/i, "")
        .trim();
      const sig = `${x.date}|${cleanTitle.toLowerCase().slice(0, 72)}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      deduped.push(cleanTitle === x.title ? x : { ...x, title: cleanTitle });
    }
    return deduped;
  }, [c, hiddenKeys]);

  const hiddenCount = c ? c.items.length - visibleItems.length : 0;

  const handleExportIcs = () => {
    if (!c) return;
    const toExport = visibleItems.filter(
      (item) => syncPrefs.layers[item.kind as CalKindKey] ?? true
    );
    if (!toExport.length) {
      showToast("Выберите хотя бы один тип событий для выгрузки", true);
      return;
    }
    const content = buildIcsContent(toExport, compName, syncPrefs.alertBefore);
    const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `alfa_radar_${companyId || "calendar"}.ics`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(
      `Файл .ics скачан (${toExport.length} ${plural(
        toExport.length,
        "событие",
        "события",
        "событий"
      )})`
    );
  };

  const filteredItems = useMemo(() => {
    if (kindFilter === "all") return visibleItems;
    return visibleItems.filter((x) => x.kind === kindFilter);
  }, [visibleItems, kindFilter]);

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
  filteredItems.forEach((x) => {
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
    ? Math.max(2, ...c.items.map((x) => idx(x.date) - 1))
    : 2;

  const monthA = new Date(t.getFullYear(), t.getMonth() + monthOffset, 1);
  const monthB = new Date(t.getFullYear(), t.getMonth() + monthOffset + 1, 1);

  const selectDay = (day: string, anchorEl: HTMLButtonElement) => {
    if (selectedDay === day) {
      setSelectedDay(null);
      return;
    }
    const cardEl = cardRef.current;
    if (cardEl) {
      const cardRect = cardEl.getBoundingClientRect();
      const cellRect = anchorEl.getBoundingClientRect();
      const popWidth = Math.min(380, Math.max(280, cardRect.width - 24));
      const rawLeft =
        cellRect.left - cardRect.left + cellRect.width / 2 - popWidth / 2;
      const clampedLeft = Math.max(
        12,
        Math.min(rawLeft, cardRect.width - popWidth - 12)
      );
      const cellTopRel = cellRect.top - cardRect.top;
      const cellBottomRel = cellRect.bottom - cardRect.top;
      const viewportSpaceBelow = window.innerHeight - cellRect.bottom;
      const placeAbove = viewportSpaceBelow < 240 && cellRect.top > 260;

      setPopPos({
        top: cellBottomRel + 8,
        left: clampedLeft,
        placeAbove,
        bottomOffset: cardRect.height - cellTopRel + 8,
      });
    } else {
      setPopPos(null);
    }
    setSelectedDay(day);
  };

  const counts = Object.keys(CAL_KIND).map(
    (k) =>
      [k, visibleItems.filter((x) => x.kind === k).length] as [string, number]
  );

  const { overdue } = selectCalendarFocus(visibleItems, c.today);

  // Повестка снизу всегда остаётся стабильной (без исчезновения остальных дат при клике на ячейку)
  const groupedByMonth: Array<{
    monthTitle: string;
    items: CalendarEventItem[];
  }> = [];
  filteredItems.forEach((x) => {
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

  const selectedEvents = selectedDay ? byDay[selectedDay] || [] : [];
  const selectedDateFormatted = selectedDay
    ? new Date(selectedDay + "T00:00:00").toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "long",
        weekday: "long",
      })
    : "";

  return (
    <div className="cal-page">
      <PageHeader
        title="Деловой календарь"
        description={
          <>
            Ключевые даты для «{compName}» на {c.horizon_days}{" "}
            {plural(c.horizon_days, "день", "дня", "дней")}: заседания Банка
            России по ключевой ставке, вступление законов и норм, дедлайны задач
            и ваши напоминания.
          </>
        }
        status={
          c.source_available === false && (
            <p role="status">Расписание заседаний Банка России временно недоступно.</p>
          )
        }
        actions={
          <Button
            type="button"
            compact
            className="cal-ics-btn"
            onClick={handleExportIcs}
          >
            <Download size={15} aria-hidden="true" />
            <span>Скачать .ics</span>
          </Button>
        }
      />

      {c.items.length > 0 ? (
        <>
          <div className="cal-toolbar">
            <div className="cal-filters" role="tablist" aria-label="Тип дат">
              <button
                type="button"
                className={`cal-fchip ${kindFilter === "all" ? "is-on" : ""}`}
                onClick={() => {
                  setKindFilter("all");
                  setSelectedDay(null);
                }}
              >
                <span>Все</span>
                <b>{visibleItems.length}</b>
              </button>
              {counts.map(([k, n]) => (
                <button
                  key={k}
                  type="button"
                  className={`cal-fchip cal--${k} ${
                    kindFilter === k ? "is-on" : ""
                  }`}
                  onClick={() => {
                    setKindFilter((prev) => (prev === k ? "all" : k));
                    setSelectedDay(null);
                  }}
                >
                  <i className="cal-fchip__dot" aria-hidden="true" />
                  <span>{CAL_KIND[k][0]}</span>
                  <b>{n}</b>
                </button>
              ))}
            </div>

            <div className="cal-month-nav">
              <button
                className="cal-nav-btn"
                type="button"
                aria-label="Предыдущий месяц"
                disabled={monthOffset <= minOff}
                onClick={() => {
                  setMonthOffset(Math.max(minOff, monthOffset - 1));
                  setSelectedDay(null);
                }}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                className="cal-nav-today"
                type="button"
                onClick={() => {
                  setMonthOffset(0);
                  setSelectedDay(null);
                }}
              >
                Сегодня
              </button>
              <button
                className="cal-nav-btn"
                type="button"
                aria-label="Следующий месяц"
                disabled={monthOffset >= maxOff}
                onClick={() => {
                  setMonthOffset(Math.min(maxOff, monthOffset + 1));
                  setSelectedDay(null);
                }}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>

          <section className="panel cal-card" ref={cardRef}>
            <div className="cal-hint-bar">
              <span>
                Нажмите на подсвеченную дату в сетке — откроется всплывающая карточка с деталями и переходом к разбору.
              </span>
            </div>
            <div className="cg-wrap">
              <CalendarMonth
                month={monthA}
                today={c.today}
                byDay={byDay}
                selectedDay={selectedDay}
                onSelectDay={selectDay}
              />
              <CalendarMonth
                month={monthB}
                today={c.today}
                byDay={byDay}
                selectedDay={selectedDay}
                onSelectDay={selectDay}
              />
            </div>

            {selectedDay && selectedEvents.length > 0 && (
              <div
                ref={popoverRef}
                role="dialog"
                aria-label={`События на ${selectedDateFormatted}`}
                className="cal-popover"
                style={
                  popPos
                    ? popPos.placeAbove
                      ? { left: popPos.left, bottom: popPos.bottomOffset }
                      : { left: popPos.left, top: popPos.top }
                    : undefined
                }
              >
                <div className="cal-popover__head">
                  <div>
                    <div className="cal-popover__date">{selectedDateFormatted}</div>
                    <div className="cal-popover__sub">
                      {calWhen(selectedDay)}
                      {selectedEvents.length > 1
                        ? `, ${selectedEvents.length} ${plural(
                            selectedEvents.length,
                            "событие",
                            "события",
                            "событий"
                          )}`
                        : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="cal-popover__close"
                    aria-label="Закрыть карточку даты"
                    onClick={() => setSelectedDay(null)}
                  >
                    <X size={15} strokeWidth={2} />
                  </button>
                </div>

                <div className="cal-popover__body">
                  {selectedEvents.map((ev, i) => {
                    const href = calHref(ev);
                    return (
                      <div
                        key={`${ev.date}-${i}`}
                        className={`cal-pop-item ${calCls(ev)}`}
                      >
                        <div className="cal-pop-item__top">
                          <span className="cal-pill">
                            {(CAL_KIND[ev.kind] || [ev.kind])[0]}
                          </span>
                          <button
                            type="button"
                            className="cal-pop-item__del"
                            title={removeEventTitle(ev)}
                            aria-label={removeEventTitle(ev)}
                            onClick={() => {
                              handleRemoveEvent(ev);
                              if (selectedEvents.length <= 1) {
                                setSelectedDay(null);
                              }
                            }}
                          >
                            <Trash2 size={13} strokeWidth={1.9} />
                          </button>
                        </div>

                        <div className="cal-pop-item__title">{unent(ev.title)}</div>

                        {ev.note && (
                          <p className="cal-pop-item__note">
                            {short(unent(ev.note), 200)}
                          </p>
                        )}

                        {href && (
                          <a className="cal-pop-item__cta" href={`#${href}`}>
                            <span>
                              {ev.kind === "task"
                                ? "Перейти к поручению"
                                : "Открыть полный разбор"}
                            </span>
                            <ArrowUpRight size={13} strokeWidth={2} />
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {overdue.length > 0 && (
            <details className="cal-overdue">
              <summary>Просрочено ({overdue.length})</summary>
              <ul>
                {overdue.map((item) => (
                  <li key={item.task_id ? `task:${item.task_id}` : `remind:${item.reminder_id}`}>
                    {fmtDay(item.date)} —{" "}
                    {item.task_id ? (
                      <a href={`#${calHref(item)}`}>{unent(item.title)}</a>
                    ) : (
                      unent(item.title)
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <CalendarAgenda
            selectedDay={selectedDay}
            hiddenCount={hiddenCount}
            restoreHiddenItems={restoreHiddenItems}
            groupedByMonth={groupedByMonth}
            c={c}
            removeEventTitle={removeEventTitle}
            handleRemoveEvent={handleRemoveEvent}
          />
        </>
      ) : (
        <div className="state">
          <h3>Ключевых дат пока нет</h3>
          <p>
            В ближайшие {c.horizon_days}{" "}
            {plural(c.horizon_days, "день", "дня", "дней")} нет запланированных
            заседаний ЦБ, норм или открытых дедлайнов по компании.
          </p>
        </div>
      )}

      <CalendarSyncCard
        syncConfigOpen={syncConfigOpen}
        setSyncConfigOpen={setSyncConfigOpen}
        syncPrefs={syncPrefs}
        toggleProvider={toggleProvider}
        toggleLayer={toggleLayer}
        updateSyncPrefs={updateSyncPrefs}
        webcalUrl={webcalUrl}
        handleCopyWebcal={handleCopyWebcal}
        copiedFeed={copiedFeed}
      />
    </div>
  );
};
