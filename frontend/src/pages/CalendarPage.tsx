import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/PageHeader";
import { fetchCalendar } from "../api/calendar";
import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  RefreshCw,
  Sparkles,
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
import { calCls, calHref, calWhen, selectCalendarFocus } from "../features/calendar/calendarDates";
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

export const CalendarPage: React.FC = () => {
  const navigate = useNavigate();
  const me = useAppStore((s) => s.me);
  const companyId = useAppStore((s) => s.companyId);
  const demo = useAppStore((s) => s.demo);
  const openChat = useAppStore((s) => s.openChat);
  const showToast = useAppStore((s) => s.showToast);

  const [monthOffset, setMonthOffset] = useState(0);
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [syncPrefs, setSyncPrefs] = useState<CalendarSyncPrefs>(loadSyncPrefs);
  const [syncConfigOpen, setSyncConfigOpen] = useState(false);
  const [copiedFeed, setCopiedFeed] = useState(false);
  const [hiddenMap, setHiddenMap] = useState<Record<string, string[]>>(loadHiddenMap);

  const qc = useQueryClient();
  const { data: c, isLoading } = useQuery({
    queryKey: ["calendar", companyId, demo],
    enabled: Boolean(companyId),
    queryFn: () => fetchCalendar(companyId, 120, demo),
  });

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
        ? `${p?.name || "Календарь"} подключён (демо-синхронизация активна)`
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

  const connectedCount = Object.values(syncPrefs.providers).filter(Boolean).length;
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
    if (!hiddenKeys.size) return c.items;
    return c.items.filter((x) => !hiddenKeys.has(calItemKey(x)));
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

  const selectDay = (day: string) => setSelectedDay((previous) => (previous === day ? null : day));

  const counts = Object.keys(CAL_KIND).map(
    (k) =>
      [k, visibleItems.filter((x) => x.kind === k).length] as [string, number]
  );

  const { next: nextUpcoming, overdue } = selectCalendarFocus(visibleItems, c.today);
  const selectedDayEvents = selectedDay ? byDay[selectedDay] || [] : [];

  const agendaItems = selectedDay
    ? filteredItems.filter((x) => x.date === selectedDay)
    : filteredItems;

  const groupedByMonth: Array<{
    monthTitle: string;
    items: CalendarEventItem[];
  }> = [];
  agendaItems.forEach((x) => {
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


  return (
    <div className="cal-page">
      {/* Шапка раздела */}
      <PageHeader
        title="Деловой календарь"
        description={<>
            Ключевые даты для «{compName}» на {c.horizon_days}{" "}
            {plural(c.horizon_days, "день", "дня", "дней")}: заседания Банка
            России по ключевой ставке, вступление законов и норм, дедлайны задач
            и ваши напоминания.
          </>}
        status={c.source_available === false && (
            <p role="status">Расписание заседаний Банка России временно недоступно.</p>
          )}
        actions={<>
          <Button
            type="button"
            variant="secondary"
            compact
            aria-expanded={syncConfigOpen}
            onClick={() => setSyncConfigOpen((v) => !v)}
          >
            <RefreshCw size={15} aria-hidden="true" />
            <span>
              {connectedCount > 0
                ? `Синхронизация (${connectedCount})`
                : "Настроить синхронизацию"}
            </span>
            {syncConfigOpen ? (
              <ChevronUp size={15} aria-hidden="true" />
            ) : (
              <ChevronDown size={15} aria-hidden="true" />
            )}
          </Button>
          <Button
            type="button"
            compact
            className="cal-ics-btn"
            onClick={handleExportIcs}
          >
            <Download size={15} aria-hidden="true" />
            <span>Скачать .ics</span>
          </Button>
        </>}
      />

      <section className={`cal-spotlight ${nextUpcoming ? calCls(nextUpcoming) : ""}`} aria-label="Ближайшее важное событие">
        <div className="cal-spotlight__left">
          <span className="cal-spotlight__badge">
            <Clock size={13} aria-hidden="true" />
            {nextUpcoming ? `${fmtDay(nextUpcoming.date)} · ${calWhen(nextUpcoming.date)}` : "Ближайшие сроки"}
          </span>
          <b className="cal-spotlight__title">
            {nextUpcoming ? unent(nextUpcoming.title) : "Предстоящих важных сроков нет"}
          </b>
          {nextUpcoming && <p className="small muted">
            {nextUpcoming.kind === "norm" ? "Подтверждённое требование для компании" : CAL_KIND[nextUpcoming.kind]?.[0]}
            {(nextUpcoming.company_reason || nextUpcoming.note) && ` · ${unent(nextUpcoming.company_reason || nextUpcoming.note || "")}`}
            {nextUpcoming.demo && <span className="demo-tag">Демо</span>}
          </p>}
        </div>
        {nextUpcoming && (
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => {
              if (nextUpcoming.kind === "remind") {
                setKindFilter(nextUpcoming.kind);
                setSelectedDay(nextUpcoming.date);
                const [year, month] = nextUpcoming.date.split("-").map(Number);
                setMonthOffset((year - t.getFullYear()) * 12 + month - 1 - t.getMonth());
                return;
              }
              const href = calHref(nextUpcoming);
              if (href) navigate(href);
            }}
          >
            {nextUpcoming.kind === "task" ? "Открыть задачу" : nextUpcoming.kind === "remind" ? "Показать напоминание" : nextUpcoming.kind === "cbr" ? "Подробнее о заседании" : "Открыть разбор"}
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        )}
        {nextUpcoming && (
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() =>
              openChat(
                `Что нужно подготовить компании к дате ${nextUpcoming.date} по событию «${short(
                  unent(nextUpcoming.title),
                  90
                )}»?`,
                true
              )
            }
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>Уточнить у AI</span>
          </button>
        )}
      </section>

      {overdue.length > 0 && (
        <details className="cal-overdue">
          <summary>Просрочено · {overdue.length}</summary>
          <ul>
            {overdue.map((item) => (
              <li key={item.task_id ? `task:${item.task_id}` : `remind:${item.reminder_id}`}>
                {fmtDay(item.date)} · {item.task_id ? <a href={`#${calHref(item)}`}>{unent(item.title)}</a> : unent(item.title)}
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Карточка интеграции с внешними календарями (мок + реальная выгрузка .ics) */}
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

      {c.items.length > 0 ? (
        <>
          {/* Фильтры категорий + управление сеткой */}
          <div className="cal-toolbar">
            <div className="cal-filters" role="tablist" aria-label="Тип дат">
              <button
                type="button"
                className={`cal-fchip ${kindFilter === "all" ? "is-on" : ""}`}
                onClick={() => setKindFilter("all")}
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
                  onClick={() =>
                    setKindFilter((prev) => (prev === k ? "all" : k))
                  }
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
                onClick={() => setMonthOffset(Math.max(minOff, monthOffset - 1))}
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
                onClick={() => setMonthOffset(Math.min(maxOff, monthOffset + 1))}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>

          {/* Двухмесячная сетка — сразу под фильтрами */}
          <section className="panel cal-card">
            <div className="cal-hint-bar">
              <span>
                Нажмите на подсвеченную дату, чтобы раскрыть подробности.
                Шаги из «Моих действий» и напоминания из разборов попадают сюда автоматически.
              </span>
            </div>
            <div className="cg-wrap">
              <CalendarMonth month={monthA} today={c.today} byDay={byDay} selectedDay={selectedDay} onSelectDay={selectDay} />
              <CalendarMonth month={monthB} today={c.today} byDay={byDay} selectedDay={selectedDay} onSelectDay={selectDay} />
            </div>

            {selectedDay && (
              <div className="cal-selected-box">
                <div className="cal-selected-box__head">
                  <b>
                    Выбрана дата:{" "}
                    {new Date(selectedDay + "T00:00:00").toLocaleDateString(
                      "ru-RU",
                      {
                        weekday: "long",
                        day: "numeric",
                        month: "long",
                      }
                    )}{" "}
                    ({calWhen(selectedDay)})
                  </b>
                  <button
                    type="button"
                    className="btn btn--ghost btn--small"
                    onClick={() => setSelectedDay(null)}
                  >
                    <X size={14} aria-hidden="true" />
                    <span>Показать все даты</span>
                  </button>
                </div>

                {selectedDayEvents.length > 0 && (
                  <div className="cal-selected-box__list">
                    {selectedDayEvents.map((ev, i) => {
                      const href = calHref(ev);
                      return (
                        <div key={i} className={`cp ${calCls(ev)}`}>
                          <div className="cp__band" />
                          <div className="cp__body">
                            <div className="cp__top">
                              <span className="cal-pill">
                                {(CAL_KIND[ev.kind] || [ev.kind])[0]}
                              </span>
                              {ev.demo && (
                                <span className="demo-tag">Демо</span>
                              )}
                              <button
                                type="button"
                                className="cal-item__del"
                                title={removeEventTitle(ev)}
                                aria-label={removeEventTitle(ev)}
                                onClick={() => handleRemoveEvent(ev)}
                              >
                                <Trash2 size={13} aria-hidden="true" />
                              </button>
                            </div>
                            <b>{unent(ev.title)}</b>
                            {ev.note && <p>{short(unent(ev.note), 240)}</p>}
                            {href && (
                              <button
                                type="button"
                                className="cp__cta-btn"
                                onClick={() => navigate(href)}
                              >
                                {ev.kind === "task"
                                  ? "Перейти к задаче →"
                                  : "Открыть разбор события →"}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Хронологическая повестка */}
          <CalendarAgenda
            selectedDay={selectedDay}
            hiddenCount={hiddenCount}
            restoreHiddenItems={restoreHiddenItems}
            setSelectedDay={setSelectedDay}
            filteredItems={filteredItems}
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

      {/* Интеграция с внешними календарями — внизу, чтобы не перекрывать сам календарь */}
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
