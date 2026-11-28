import { ArrowRight, CalendarDays, ChevronRight, TrendingUp } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import type { CalendarResponse, CompanyDetail, PeriodBriefResponse, ScoredEventItem } from "../../types/api";
import { rateMeetingImpact } from "../../api/calendar";
import { calHref, selectCalendarFocus } from "../../features/calendar/calendarDates";
import { calItemKey, loadHiddenMap } from "../../features/calendar/hiddenCalendarItems";
import { BusinessSignalCard } from "../../features/radar/BusinessSignalCard";
import { useAppStore } from "../../store/useAppStore";
import { fmtDay, newsHeadline, OWNER, unent } from "../../utils/format";
import { homeSummarySignals, showSeparateHomeDecision } from "../../features/home/homeSummarySignals";
import type { HomeSummarySignal } from "../../features/home/homeSummarySignals";
import styles from "./HomePriorities.module.css";

interface Props {
  items: ScoredEventItem[];
  hasCompany: boolean;
  company: string;
  period: "day" | "week";
  profileFlags?: CompanyDetail["profile_flags"];
  loading: boolean;
  failed: boolean;
  retry: () => void;
  calendar?: CalendarResponse;
  calendarLoading: boolean;
  calendarFailed: boolean;
  weeklyBrief?: PeriodBriefResponse;
  weeklyReportPath?: string;
}

const NEXT_STEPS: Record<string, string> = {
  key_rate: "Сверить ставки и даты пересмотра договоров.",
  inflation: "Пересчитать маржу с учётом новых затрат.",
  sanctions: "Проверить ключевых контрагентов и маршруты платежей.",
  fx_rub: "Сверить ближайшие валютные платежи с актуальным курсом.",
  fx_cny: "Сверить суммы и даты платежей в юанях.",
  fx_regulation: "Уточнить у банка требования к ближайшим валютным платежам.",
  tax_burden: "Сверить новые условия с налоговым календарём компании.",
  compliance_legal: "Проверить, подпадают ли операции компании под новые требования.",
  logistics: "Уточнить сроки и тарифы у перевозчиков по действующим маршрутам.",
  consumer_demand: "Сверить динамику продаж по затронутым категориям.",
};

function SignalRow({ row, featured = false }: { row: HomeSummarySignal; featured?: boolean }) {
  const { item, brief, deadline } = row;
  const signal = item.business_signal;
  const reason = item.reasons?.find((reason) => reason.type === "factor" && reason.impact === item.impact)
    || item.reasons?.find((reason) => reason.type === "factor");
  const process = brief?.next_step ? undefined : signal?.process || reason?.label;
  const date = deadline?.date || brief?.effective_date || signal?.effective_date;
  // The sanctions headline already offers the same action when there is no business signal.
  const next = brief?.next_step?.text ?? (
    reason?.factor === "sanctions" && !item.ai_headline && !signal?.headline
      ? undefined : NEXT_STEPS[reason?.factor || ""]
  ) ?? (deadline ? "Проверить применимость требования." : undefined);
  const owner = OWNER[brief?.next_step?.owner_role || ""];
  return (
    <li className={styles.signal}>
      <Link className={featured ? `${styles.row} ${styles.featured}` : styles.row}
        to={deadline ? calHref(deadline) : `/event/${encodeURIComponent(item.event.id)}`}>
        <div className={styles.rowCopy}>
          <strong className={styles.title}>{unent(brief?.headline) || newsHeadline(item)}</strong>
          {(process || next) && <div className={styles.context}>
            {(owner || process) && <span className={styles.meta}>{owner || unent(process)}</span>}
            {next && <span className={styles.next}>{unent(next)}</span>}
          </div>}
        </div>
        <div className={styles.rowEnd}>
          {date && <time dateTime={date} className={styles.date} aria-label={deadline ? `Ближайший срок, ${fmtDay(date)}` : undefined}>{fmtDay(date)}</time>}
          <ChevronRight size={16} aria-hidden="true" />
        </div>
      </Link>
    </li>
  );
}

export function HomePriorities({
  items, hasCompany, company, period, profileFlags,
  loading, failed, retry, calendar, calendarLoading, calendarFailed, weeklyBrief, weeklyReportPath,
}: Props) {
  const navigate = useNavigate();
  const companyId = useAppStore((s) => s.companyId);
  const setPeriod = useAppStore((s) => s.setPeriod);
  const setFilter = useAppStore((s) => s.setFilter);
  const hiddenDates = new Set(loadHiddenMap()[companyId] || []);
  const visibleDates = calendar?.items.filter((item) => !hiddenDates.has(calItemKey(item))) || [];
  const nearest = calendar && (selectCalendarFocus(visibleDates, calendar.today).next
    || visibleDates.find((item) => item.kind === "cbr" && item.date >= calendar.today));
  const { risks, opportunities, hasNearestInSummary } = homeSummarySignals(items, nearest, period === "week" ? weeklyBrief : undefined);
  const showDecision = showSeparateHomeDecision(nearest, { calendarLoading, feedLoading: loading, hasNearestInSummary });
  const decisionLink = nearest ? calHref(nearest, "home") || "/calendar" : "/calendar";
  const decisionSignal = nearest?.event_id ? items.find((item) => item.event.id === nearest.event_id) : undefined;
  const rateImpact = rateMeetingImpact(profileFlags);
  const decisionTitle = nearest?.kind === "cbr" ? rateImpact.title : decisionSignal && nearest?.kind === "norm"
    ? newsHeadline(decisionSignal) : unent(nearest?.title || "");
  const decisionStep = nearest?.kind === "cbr" ? rateImpact.step
    : nearest?.kind === "norm" ? "Проверить применимость требования." : undefined;
  const decisionLabel = nearest?.kind === "remind" ? "Ближайшее напоминание"
    : nearest?.kind === "task" ? "Ближайшая задача" : "Ближайшее решение";

  function openRadar(filter: "risk" | "opportunity") {
    setPeriod(period);
    setFilter(filter);
    navigate("/radar");
  }

  return (
    <section className={styles.overview} aria-label="Приоритеты компании">
      {!hasCompany ? <p className={styles.empty}>Выберите компанию.</p> : (
        <>
          {showDecision && <section className={styles.decision} aria-labelledby="home-decision">
            <div className={styles.decisionCopy}>
              <h2 id="home-decision"><CalendarDays size={16} aria-hidden="true" /> {decisionLabel}</h2>
              {nearest ? (
                <>
                  <Link className={styles.decisionTitle} to={decisionLink}>{decisionTitle}</Link>
                  {decisionStep && <p>{decisionStep}</p>}
                </>
              ) : <p>{calendarFailed ? "Календарь не загрузился." : "На ближайшие 90 дней дат нет."}</p>}
            </div>
            <div className={styles.decisionAction}>
              {nearest && <time dateTime={nearest.date}>{fmtDay(nearest.date)}</time>}
              <Link to={decisionLink}>
                {nearest?.kind === "task" ? "К задаче" : decisionLink === "/calendar" ? "В календарь" : "К разбору"}
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </div>
          </section>}
          <section className={styles.inbox} aria-labelledby="home-summary">
            <header className={styles.header}>
              <h2 id="home-summary">{period === "week" ? "Сводка за неделю" : "Сводка за день"}</h2>
              <div className={styles.headerActions}>
                <div className={styles.period} role="group" aria-label="Период сводки">
                  <button type="button" aria-pressed={period === "day"} onClick={() => setPeriod("day")}>День</button>
                  <button type="button" aria-pressed={period === "week"} onClick={() => setPeriod("week")}>Неделя</button>
                </div>
                {weeklyReportPath && <Link className={styles.reportLink} to={weeklyReportPath}>
                  {period === "week" ? "Открыть отчёт" : "Отчёт за неделю"}
                  <ArrowRight size={15} aria-hidden="true" />
                </Link>}
              </div>
            </header>
            {loading ? <p className={styles.inboxState} role="status">Загружаем сигналы…</p>
              : failed ? <p className={styles.inboxState}>Сигналы не загрузились.</p> : <>
                <section className={styles.group} aria-label="Риски">
                  {risks.length ? (
                    <ul>{risks.map(({ item, deadline, brief }, index) => (
                      <li className={`${styles.signal} ${styles.riskSignal}${index === 0 ? ` ${styles.featured}` : ""}`}
                        key={`${companyId}:${period}:${item.event.id}`}>
                        <BusinessSignalCard companyId={companyId} company={company} period={period} item={item}
                          deadline={deadline?.date} nextStep={brief?.next_step} />
                      </li>
                    ))}</ul>
                  ) : <p className={styles.inboxState}>Нет рисков за выбранный период.</p>}
                  <div className={styles.groupFooter}>
                    <button className={styles.radarLink} type="button" aria-label="В Бизнес-радар, фильтр рисков"
                      onClick={() => openRadar("risk")}>
                      В Бизнес-радар <ArrowRight size={15} aria-hidden="true" />
                    </button>
                  </div>
                </section>
                <section className={styles.group}>
                  <h2><button type="button" onClick={() => openRadar("opportunity")}><TrendingUp className={styles.opportunity} size={17} aria-hidden="true" /> Возможности <ArrowRight className={styles.groupArrow} size={15} aria-hidden="true" /></button></h2>
                  {opportunities.length ? (
                    <ul>{opportunities.map((row) => <SignalRow key={row.item.event.id} row={row} featured={Boolean(row.deadline)} />)}</ul>
                  ) : <p className={styles.empty}>Нет возможностей за выбранный период.</p>}
                </section>
              </>}
            {failed && <button className="btn btn--small" type="button" onClick={retry}>Повторить загрузку</button>}
          </section>
        </>
      )}
    </section>
  );
}
