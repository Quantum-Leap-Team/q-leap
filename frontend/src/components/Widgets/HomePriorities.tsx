import type { ReactNode } from "react";
import { ArrowRight, CalendarDays, ChevronRight, CircleAlert, TrendingUp } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import type { CalendarResponse, CompanyDetail, ScoredEventItem } from "../../types/api";
import { rateMeetingImpact } from "../../api/calendar";
import { calHref, selectCalendarFocus } from "../../features/calendar/calendarDates";
import { calItemKey, loadHiddenMap } from "../../features/calendar/hiddenCalendarItems";
import { useAppStore } from "../../store/useAppStore";
import { fmtDay, newsHeadline, unent, WEAK_RELEVANCE } from "../../utils/format";
import styles from "./HomePriorities.module.css";

interface Props {
  items: ScoredEventItem[];
  hasCompany: boolean;
  period: "day" | "week";
  profileFlags?: CompanyDetail["profile_flags"];
  loading: boolean;
  failed: boolean;
  retry: () => void;
  calendar?: CalendarResponse;
  calendarLoading: boolean;
  calendarFailed: boolean;
  weeklyBrief?: ReactNode;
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

function distinctSignals(items: ScoredEventItem[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const headline = newsHeadline(item).trim().toLocaleLowerCase("ru-RU").replace(/\s+/g, " ");
    const key = JSON.stringify([headline, item.business_signal?.effective_date ?? null]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function SignalRow({ item }: { item: ScoredEventItem }) {
  const signal = item.business_signal;
  const reason = item.reasons?.find((reason) => reason.type === "factor" && reason.impact === item.impact)
    || item.reasons?.find((reason) => reason.type === "factor");
  const process = signal?.process || reason?.label;
  const date = signal?.effective_date;
  // The sanctions headline already offers the same action when there is no business signal.
  const next = reason?.factor === "sanctions" && !item.ai_headline && !signal?.headline
    ? undefined : NEXT_STEPS[reason?.factor || ""];
  return (
    <li className={styles.signal}>
      <Link className={styles.row} to={`/event/${encodeURIComponent(item.event.id)}`}>
        <div className={styles.rowCopy}>
          <strong className={styles.title}>{newsHeadline(item)}</strong>
          {(process || next) && <div className={styles.context}>
            {process && <span className={styles.meta}>{unent(process)}</span>}
            {next && <span className={styles.next}>{next}</span>}
          </div>}
        </div>
        <div className={styles.rowEnd}>
          {date && <time dateTime={date} className={styles.date}>{fmtDay(date)}</time>}
          <ChevronRight size={16} aria-hidden="true" />
        </div>
      </Link>
    </li>
  );
}

export function HomePriorities({ items, hasCompany, period, profileFlags, loading, failed, retry, calendar, calendarLoading, calendarFailed, weeklyBrief }: Props) {
  const navigate = useNavigate();
  const companyId = useAppStore((s) => s.companyId);
  const setPeriod = useAppStore((s) => s.setPeriod);
  const setFilter = useAppStore((s) => s.setFilter);
  const relevant = items.filter((item) => item.relevance >= WEAK_RELEVANCE);
  const risks = distinctSignals(relevant.filter((item) => item.impact === "risk" || item.impact === "mixed"));
  const opportunities = distinctSignals(relevant.filter((item) => item.impact === "opportunity"));
  const hiddenDates = new Set(loadHiddenMap()[companyId] || []);
  const visibleDates = calendar?.items.filter((item) => !hiddenDates.has(calItemKey(item))) || [];
  const nearest = calendar && (selectCalendarFocus(visibleDates, calendar.today).next
    || visibleDates.find((item) => item.kind === "cbr" && item.date >= calendar.today));
  const decisionLink = nearest ? calHref(nearest) || "/calendar" : "/calendar";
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
          {weeklyBrief && <div className={styles.weeklyBrief}>{weeklyBrief}</div>}
          <div className={styles.inbox}>
            <header className={styles.header}>
              <h2>Что важно для компании</h2>
              <div className={styles.period} role="group" aria-label="Период сигналов">
                <button type="button" aria-pressed={period === "day"} onClick={() => setPeriod("day")}>День</button>
                <button type="button" aria-pressed={period === "week"} onClick={() => setPeriod("week")}>Неделя</button>
              </div>
            </header>
            <section className={styles.group}>
              <h2><button type="button" onClick={() => openRadar("risk")}><CircleAlert className={styles.risk} size={17} aria-hidden="true" /> Риски <ArrowRight className={styles.groupArrow} size={15} aria-hidden="true" /></button></h2>
              {loading ? <p className={styles.empty} role="status">Загружаем…</p> : failed ? <p className={styles.empty}>Риски не загрузились.</p> : risks.length ? (
                <ul>{risks.slice(0, 3).map((item) => <SignalRow key={item.event.id} item={item} />)}</ul>
              ) : <p className={styles.empty}>Нет рисков за выбранный период.</p>}
            </section>
            <section className={styles.group}>
              <h2><button type="button" onClick={() => openRadar("opportunity")}><TrendingUp className={styles.opportunity} size={17} aria-hidden="true" /> Возможности <ArrowRight className={styles.groupArrow} size={15} aria-hidden="true" /></button></h2>
              {loading ? <p className={styles.empty} role="status">Загружаем…</p> : failed ? <p className={styles.empty}>Возможности не загрузились.</p> : opportunities.length ? (
                <ul>{opportunities.slice(0, 2).map((item) => <SignalRow key={item.event.id} item={item} />)}</ul>
              ) : <p className={styles.empty}>Нет возможностей за выбранный период.</p>}
            </section>
            {failed && <button className="btn btn--small" type="button" onClick={retry}>Повторить загрузку</button>}
          </div>
        </>
      )}
    </section>
  );
}
