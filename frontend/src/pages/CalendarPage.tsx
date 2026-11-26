import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Link2,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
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
const CAL_SYNC_KEY = "qleap.calendar.sync.v1";
const CAL_HIDDEN_KEY = "qleap.calendar.hidden.v1";

function loadHiddenMap(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(CAL_HIDDEN_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveHiddenMap(map: Record<string, string[]>): void {
  try {
    localStorage.setItem(CAL_HIDDEN_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function calItemKey(x: CalendarEventItem): string {
  return `${x.kind}:${x.date}:${x.event_id || x.title}`;
}

type ProviderId = "google" | "outlook" | "apple" | "yandex";
type CalKindKey = "cbr" | "norm" | "task" | "remind";

interface CalendarSyncPrefs {
  providers: Record<ProviderId, boolean>;
  layers: Record<CalKindKey, boolean>;
  alertBefore: "1d" | "3d" | "same";
}

const DEFAULT_SYNC_PREFS: CalendarSyncPrefs = {
  providers: {
    google: false,
    outlook: false,
    apple: false,
    yandex: false,
  },
  layers: {
    cbr: true,
    norm: true,
    task: true,
    remind: true,
  },
  alertBefore: "1d",
};

const PROVIDERS: Array<{
  id: ProviderId;
  name: string;
  sub: string;
  badge: string;
  accent: string;
}> = [
  {
    id: "google",
    name: "Google Calendar",
    sub: "Google Workspace и Gmail",
    badge: "G",
    accent: "#2F80ED",
  },
  {
    id: "outlook",
    name: "Microsoft Outlook",
    sub: "Exchange и Office 365",
    badge: "O",
    accent: "#0078D4",
  },
  {
    id: "apple",
    name: "Apple Календарь",
    sub: "iCloud, macOS и iOS",
    badge: "iCal",
    accent: "#5E5CE6",
  },
  {
    id: "yandex",
    name: "Яндекс Календарь",
    sub: "Яндекс 360 для бизнеса",
    badge: "Я",
    accent: "#EF3124",
  },
];

function loadSyncPrefs(): CalendarSyncPrefs {
  try {
    const raw = localStorage.getItem(CAL_SYNC_KEY);
    if (!raw) return DEFAULT_SYNC_PREFS;
    const parsed = JSON.parse(raw);
    return {
      providers: { ...DEFAULT_SYNC_PREFS.providers, ...(parsed.providers || {}) },
      layers: { ...DEFAULT_SYNC_PREFS.layers, ...(parsed.layers || {}) },
      alertBefore: parsed.alertBefore || "1d",
    };
  } catch {
    return DEFAULT_SYNC_PREFS;
  }
}

function saveSyncPrefs(prefs: CalendarSyncPrefs): void {
  try {
    localStorage.setItem(CAL_SYNC_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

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

function escapeIcsText(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function buildIcsContent(
  items: CalendarEventItem[],
  companyName: string,
  alertBefore: CalendarSyncPrefs["alertBefore"]
): string {
  const stamp =
    new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const trigger =
    alertBefore === "3d"
      ? "-P3D"
      : alertBefore === "1d"
      ? "-P1D"
      : "PT9H";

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

export const CalendarPage: React.FC = () => {
  const navigate = useNavigate();
  const me = useAppStore((s) => s.me);
  const companyId = useAppStore((s) => s.companyId);
  const demo = useAppStore((s) => s.demo);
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
    queryFn: () =>
      api<CalendarResponse>(
        `/api/v2/calendar?company_id=${encodeURIComponent(
          companyId
        )}&days=120&demo=${demo}`
      ),
  });

  const deleteReminder = async (id: number) => {
    try {
      await api(`/api/v2/reminders/${id}`, { method: "DELETE" });
      showToast("Напоминание удалено из календаря");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["calendar"] }),
        qc.invalidateQueries({ queryKey: ["calendar-widget"] }),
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
        qc.invalidateQueries({ queryKey: ["calendar-widget"] }),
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

  const counts = Object.keys(CAL_KIND).map(
    (k) =>
      [k, visibleItems.filter((x) => x.kind === k).length] as [string, number]
  );

  const nextUpcoming = filteredItems.find((x) => x.date >= c.today);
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
          className="cal-cell cal-cell--empty"
          aria-hidden="true"
        />
      );
    }

    for (let d = 1; d <= last.getDate(); d++) {
      const key = calYmd(new Date(year, month, d));
      const evs = byDay[key] || [];
      const wd = (lead + d - 1) % 7;
      const isSelected = selectedDay === key;
      const isToday = key === c.today;
      const cls = [
        "cal-cell",
        evs.length ? `cal-cell--has ${calCls(evs[0])}` : "",
        isToday ? "cal-cell--today" : "",
        isSelected ? "cal-cell--selected" : "",
        key < c.today && !isSelected ? "cal-cell--past" : "",
        wd > 4 ? "cal-cell--we" : "",
      ]
        .filter(Boolean)
        .join(" ");

      if (evs.length) {
        days.push(
          <button
            key={key}
            type="button"
            className={cls}
            onClick={() =>
              setSelectedDay((prev) => (prev === key ? null : key))
            }
          >
            <div className="cal-cell__top">
              <b className="cal-cell__num">{d}</b>
              {evs.length > 1 && (
                <span className="cal-cell__more">+{evs.length - 1}</span>
              )}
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

  return (
    <div className="cal-page">
      {/* Шапка раздела */}
      <div className="cal-head">
        <div className="cal-head__copy">
          <h1>Деловой календарь</h1>
          <p>
            Ключевые даты для «{compName}» на {c.horizon_days}{" "}
            {plural(c.horizon_days, "день", "дня", "дней")}: заседания Банка
            России по ключевой ставке, вступление законов и норм, дедлайны задач
            и ваши напоминания.
          </p>
          {c.source_available === false && (
            <p role="status">Расписание заседаний Банка России временно недоступно.</p>
          )}
        </div>
        <div className="cal-head__actions">
          <button
            type="button"
            className="cal-sync-btn"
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
          </button>
          <button
            type="button"
            className="btn btn--small cal-ics-btn"
            onClick={handleExportIcs}
          >
            <Download size={15} aria-hidden="true" />
            <span>Скачать .ics</span>
          </button>
        </div>
      </div>

      {/* Карточка интеграции с внешними календарями (мок + реальная выгрузка .ics) */}
      <section className="panel cal-sync-card">
        <div className="cal-sync-card__top">
          <div className="cal-sync-card__title">
            <span className="cal-sync-card__ico" aria-hidden="true">
              <CalendarIcon size={17} />
            </span>
            <div>
              <div className="cal-sync-card__h">
                <b>Интеграция с внешними календарями</b>
                <span className="demo-tag">Демо + экспорт .ics</span>
              </div>
              <p className="small muted">
                Подключите рабочий календарь руководителя или скачайте файл
                событий в формате iCalendar
              </p>
            </div>
          </div>

          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => setSyncConfigOpen((v) => !v)}
          >
            <Link2 size={14} aria-hidden="true" />
            <span>{syncConfigOpen ? "Скрыть параметры" : "Ссылка iCal и слои"}</span>
          </button>
        </div>

        <div className="cal-prov-grid">
          {PROVIDERS.map((p) => {
            const isOn = syncPrefs.providers[p.id];
            return (
              <div
                key={p.id}
                className={`cal-prov ${isOn ? "is-connected" : ""}`}
              >
                <div className="cal-prov__head">
                  <span
                    className="cal-prov__ava"
                    style={{
                      background: `color-mix(in srgb, ${p.accent} 16%, var(--surface))`,
                      color: p.accent,
                      borderColor: `color-mix(in srgb, ${p.accent} 32%, var(--line))`,
                    }}
                  >
                    {p.badge}
                  </span>
                  <div className="cal-prov__meta">
                    <b>{p.name}</b>
                    <span>{p.sub}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className={`cal-prov__btn ${isOn ? "is-on" : ""}`}
                  onClick={() => toggleProvider(p.id)}
                >
                  {isOn ? (
                    <>
                      <Check size={14} aria-hidden="true" />
                      <span>Подключено</span>
                    </>
                  ) : (
                    <span>Подключить</span>
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {syncConfigOpen && (
          <div className="cal-sync-drawer">
            <div className="cal-sync-drawer__col">
              <div className="cal-sync-lbl">Какие события передавать</div>
              <div className="cal-layer-checks">
                {(Object.keys(CAL_KIND) as CalKindKey[]).map((k) => (
                  <label key={k} className="cal-layer-chk">
                    <input
                      type="checkbox"
                      checked={syncPrefs.layers[k]}
                      onChange={() => toggleLayer(k)}
                    />
                    <span>{CAL_KIND[k][0]}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="cal-sync-drawer__col">
              <div className="cal-sync-lbl">Уведомление в календаре</div>
              <div className="seg">
                {(
                  [
                    ["1d", "За 1 день"],
                    ["3d", "За 3 дня"],
                    ["same", "В 09:00 в день"],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    className={`seg__btn ${
                      syncPrefs.alertBefore === val ? "is-on" : ""
                    }`}
                    onClick={() =>
                      updateSyncPrefs({ ...syncPrefs, alertBefore: val })
                    }
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="cal-sync-drawer__feed">
              <div className="cal-sync-lbl">
                Персональная ссылка подписки (CalDAV / iCal)
              </div>
              <div className="cal-feed-row">
                <input
                  type="text"
                  className="alfa-input cal-feed-input"
                  readOnly
                  value={webcalUrl}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={handleCopyWebcal}
                >
                  {copiedFeed ? (
                    <Check size={14} aria-hidden="true" />
                  ) : (
                    <Copy size={14} aria-hidden="true" />
                  )}
                  <span>{copiedFeed ? "Скопировано" : "Скопировать URL"}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {c.items.length > 0 ? (
        <>
          {/* Ближайшее событие (фокус руководителя) */}
          {nextUpcoming && (
            <div className={`cal-spotlight ${calCls(nextUpcoming)}`}>
              <div className="cal-spotlight__left">
                <span className="cal-spotlight__badge">
                  <Clock size={13} aria-hidden="true" />
                  Ближайшая дата ({calWhen(nextUpcoming.date)})
                </span>
                <span className="cal-pill">
                  {(CAL_KIND[nextUpcoming.kind] || [nextUpcoming.kind])[0]}
                </span>
                <b className="cal-spotlight__title">
                  {unent(nextUpcoming.title)}
                </b>
              </div>
              {calHref(nextUpcoming) && (
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => navigate(calHref(nextUpcoming))}
                >
                  <span>
                    {nextUpcoming.kind === "task"
                      ? "К задачам"
                      : "Открыть разбор"}
                  </span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          )}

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

          {/* Двухмесячная сетка */}
          <section className="panel cal-card">
            <div className="cg-wrap">
              {renderMonth(monthA.getFullYear(), monthA.getMonth())}
              {renderMonth(monthB.getFullYear(), monthB.getMonth())}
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
                                  x.late
                                    ? "is-late"
                                    : x.date === c.today
                                    ? "is-today"
                                    : ""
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
                              <div className="cal-item__note">
                                {short(unent(x.note), 260)}
                              </div>
                            )}
                          </div>
                          <div className="cal-item__actions">
                            {href && (
                              <a
                                className="cal-item__go"
                                href={`#${href}`}
                                aria-label="Открыть"
                              >
                                <span>
                                  {x.kind === "task" ? "Задачи" : "Разбор"}
                                </span>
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
              <a
                href={safeUrl(c.source_url)}
                target="_blank"
                rel="noopener noreferrer"
              >
                официального календаря Банка России
              </a>
              . Даты вступления законов в силу извлекаются из публикаций
              детерминированными правилами и показываются только по событиям,
              релевантным профилю компании. Напоминания добавляются кнопкой
              «Напомнить в календаре» в разборе события и удаляются здесь
              кнопкой удаления.
            </p>
          </section>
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
    </div>
  );
};
