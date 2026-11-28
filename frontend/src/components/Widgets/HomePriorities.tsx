import { ArrowRight, CalendarDays, ChevronRight, Info, Radar } from "lucide-react";
import { Link } from "react-router-dom";
import type { CalendarResponse, CompanyDetail, ScoredEventItem } from "../../types/api";
import { rateMeetingImpact } from "../../api/calendar";
import { calHref, selectCalendarFocus } from "../../features/calendar/calendarDates";
import { calItemKey, loadHiddenMap } from "../../features/calendar/hiddenCalendarItems";
import { useAppStore } from "../../store/useAppStore";
import { homeSummarySignals } from "../../features/home/homeSummarySignals";
import { fmtDay, newsHeadline, unent, WEAK_RELEVANCE } from "../../utils/format";
import { RadarNewsSummary } from "./RadarNewsSummary";
import styles from "./HomePriorities.module.css";

import type { RadarPeriod } from "../../store/radarStore";

interface Props {
  items: ScoredEventItem[];
  period: RadarPeriod;
  onOpenCategory: (category: "risk" | "opportunity") => void;
  company: CompanyDetail;
  onOpenCompany: () => void;
  calendar?: CalendarResponse;
  calendarLoading: boolean;
  calendarFailed: boolean;
  onRunBrief?: () => void;
  briefLoading?: boolean;
}

export function HomePriorities({ items, period, onOpenCategory, onOpenCompany, company, calendar, calendarLoading, calendarFailed, onRunBrief, briefLoading }: Props) {
  const companyId = useAppStore((s) => s.companyId);
  const setPeriod = useAppStore((s) => s.setPeriod);
  const { risks, opportunities } = homeSummarySignals(items);
  const riskCount = items.filter((item) => item.relevance >= WEAK_RELEVANCE && ["risk", "mixed"].includes(item.impact)).length;
  const opportunityCount = items.filter((item) => item.relevance >= WEAK_RELEVANCE && item.impact === "opportunity").length;
  const hiddenDates = new Set(loadHiddenMap()[companyId] || []);
  const visibleDates = calendar?.items.filter((item) => !hiddenDates.has(calItemKey(item))) || [];
  const nearest = calendar && (selectCalendarFocus(visibleDates, calendar.today).next
    || visibleDates.find((item) => item.kind === "cbr" && item.date >= calendar.today));
  const decisionLink = nearest ? calHref(nearest, "home") || "/calendar" : "/calendar";
  const decisionSignal = nearest?.event_id ? items.find((item) => item.event.id === nearest.event_id) : undefined;
  const rateImpact = rateMeetingImpact(company.profile_flags);
  const decisionTitle = nearest?.kind === "cbr" ? rateImpact.title : decisionSignal && nearest?.kind === "norm"
    ? newsHeadline(decisionSignal) : unent(nearest?.title || "");
  const decisionStep = nearest?.kind === "cbr" ? rateImpact.step
    : nearest?.kind === "norm" ? "Проверить применимость требования." : undefined;
  const decisionLabel = nearest?.kind === "remind" ? "Ближайшее напоминание"
    : nearest?.kind === "task" ? "Ближайшая задача" : "Ближайшее решение";

  return (
    <section id="radar-priorities" className={styles.overview} aria-label="Риски и возможности компании">
      <section className={styles.company} aria-labelledby="radar-title">
        <h1 id="radar-title"><Radar size={14} aria-hidden="true" /> Бизнес-радар</h1>
        <div className={styles.companyName}>{unent(company.demo_label || company.okved || company.id)}</div>
        <p className={styles.companyMeta}>{[company.id, company.city || company.region].filter(Boolean).join(" · ")}</p>
        <div className={styles.companyFoot}>
          <div className={styles.revenueChip}>
            <span>Выручка</span>
            <strong>{company.revenue_fmt}</strong>
          </div>
          <button type="button" className={styles.companyButton} aria-haspopup="dialog" onClick={onOpenCompany}>
            <Info size={13} aria-hidden="true" />
            Профиль
            <ChevronRight size={13} aria-hidden="true" />
          </button>
        </div>
      </section>
      <RadarNewsSummary period={period} onChangePeriod={setPeriod}
        risks={risks.map(({ item }) => item)} opportunities={opportunities.map(({ item }) => item)}
        riskCount={riskCount} opportunityCount={opportunityCount} onOpenCategory={onOpenCategory}
        onRunBrief={onRunBrief} briefLoading={briefLoading} />
      <section className={styles.decision} aria-labelledby="home-decision">
        <div className={styles.decisionCopy}>
          <h2 id="home-decision"><CalendarDays size={16} aria-hidden="true" /> {decisionLabel}</h2>
          {nearest ? (
            <>
              <Link className={styles.decisionTitle} to={decisionLink}>{decisionTitle}</Link>
              {decisionStep && <p>{decisionStep}</p>}
            </>
          ) : <p>{calendarLoading ? "Загружаем календарь…" : calendarFailed ? "Календарь не загрузился." : "На ближайшие 90 дней дат нет."}</p>}
        </div>
        <div className={styles.decisionAction}>
          {nearest && <time dateTime={nearest.date}>{fmtDay(nearest.date)}</time>}
          <Link to={decisionLink}>
            {nearest?.kind === "task" ? "К задаче" : decisionLink === "/calendar" ? "В календарь" : "К разбору"}
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </div>
      </section>
    </section>
  );
}
