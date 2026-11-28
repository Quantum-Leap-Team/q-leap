import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ChevronRight } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { fetchCalendar } from "../../api/calendar";
import { fetchTasks } from "../../api/tasks";
import { RiskGauge } from "../../components/Widgets/RiskGauge";
import { useAppStore } from "../../store/useAppStore";
import { fmtDay, PERIOD_LABEL, plural, RISK_LVL, unent } from "../../utils/format";
import { calHref } from "../calendar/calendarDates";
import { loadHiddenMap } from "../calendar/hiddenCalendarItems";
import { PortfolioSignalCard } from "../portfolio/PortfolioSignalCard";
import type { HoldingHomeView, PortfolioInsightContext } from "../portfolio/portfolioNavigation";
import { usePortfolio } from "../portfolio/usePortfolio";
import { HomeQuickActions } from "./HomeQuickActions";
import { holdingCompanyRows, holdingDeadline, holdingRevenue, holdingSignals, holdingTasks } from "./holdingHomeData";
import styles from "./HoldingHome.module.css";
import "../portfolio/portfolio.css";

const MINE_HEADERS = { "X-Qleap-Scope": "mine" };
const REVENUE_FORMAT = new Intl.NumberFormat("ru-RU", {
  style: "currency", currency: "RUB", notation: "compact", maximumFractionDigits: 1,
});

type OpenReport = (companyId: string, eventId: string, title: string) => void;

export function HoldingHome() {
  const navigate = useNavigate();
  const location = useLocation();
  const me = useAppStore((state) => state.me);
  const storedPeriod = useAppStore((state) => state.period);
  const setPeriod = useAppStore((state) => state.setPeriod);
  const selectCompany = useAppStore((state) => state.selectCompany);
  const userId = me?.user.id ?? "";
  const companies = me?.companies ?? [];
  const ids = companies.map((company) => company.id);
  const candidate = (location.state as { holdingReturn?: HoldingHomeView } | null)?.holdingReturn;
  const returnView = candidate?.userId === userId ? candidate : undefined;
  const restoredEntry = useRef<string | null>(null);
  const period = returnView && restoredEntry.current !== location.key ? returnView.period : storedPeriod === "day" ? "day" : "week";
  const [openSignalId, setOpenSignalId] = useState(returnView?.openSignalId ?? null);
  const overview = usePortfolio(period);
  const data = overview.data;
  const rows = holdingCompanyRows(companies, data?.companies ?? []);
  const labels = new Map(rows.map((row) => [row.id, row.label]));
  const revenue = holdingRevenue(companies);
  const signals = holdingSignals(data?.priority_signals ?? [], ids);
  const indexCompany = data?.companies.find((company) => company.risk.index === data.risk?.index)?.label;

  useLayoutEffect(() => {
    if (!returnView || !data || restoredEntry.current === location.key) return;
    if (storedPeriod !== returnView.period) setPeriod(returnView.period);
    window.scrollTo({ top: returnView.scrollY, behavior: "instant" });
    restoredEntry.current = location.key;
  }, [data, location.key, returnView, setPeriod, storedPeriod]);

  const openReport: OpenReport = (companyId, eventId, title) => {
    const selected = rows.find((row) => row.id === companyId);
    if (!selected) return;
    const item = data?.priority_signals.find((signal) => signal.event_id === eventId)?.item
      ?? data?.items.find((entry) => entry.event.id === eventId);
    const hits = item?.companies.filter((company) => ids.includes(company.id)) ?? [];
    const view: HoldingHomeView = { path: "/home", userId, period, openSignalId, scrollY: window.scrollY };
    const portfolioInsight: PortfolioInsightContext = {
      eventId, companyId, eventTitle: item?.event.title ?? title, returnView: view,
      companies: hits.some((company) => company.id === companyId) ? hits
        : [...hits, { id: companyId, label: selected.label, relevance: 0, impact: "" }],
    };
    navigate("/home", { replace: true, state: { holdingReturn: view } });
    navigate(`/event/${encodeURIComponent(eventId)}`, { state: { portfolioInsight } });
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  return (
    <div className={styles.page}>
      <header className={`panel ${styles.header}`}>
        <div className={styles.heading}>
          <h1>Холдинг <span>· {companies.length} {plural(companies.length, "юрлицо", "юрлица", "юрлиц")}</span></h1>
          <div className="seg" role="group" aria-label="Период обзора холдинга">
            {(["day", "week"] as const).map((key) => (
              <button className={`seg__btn ${period === key ? "is-on" : ""}`} type="button" key={key}
                aria-pressed={period === key} onClick={() => { setPeriod(key); setOpenSignalId(null); }}>
                {PERIOD_LABEL[key]}
              </button>
            ))}
          </div>
        </div>
        <div className={styles.metrics}>
          {data?.risk && <>
            <RiskGauge risk={data.risk} indexCompany={indexCompany} compact />
            <div><span>Юрлица с высоким риском</span><strong>{rows.filter((row) => row.stat?.risk.level === "high").length}</strong></div>
          </>}
          {!data && overview.isPending && <p role="status">Загружаем индекс риска…</p>}
          {!data && overview.isError && <p role="alert">Индекс риска недоступен</p>}
          {data && !data.risk && <p>Нет данных об индексе риска</p>}
          {revenue !== null && <div><span>Выручка юрлиц</span><strong>{REVENUE_FORMAT.format(revenue)}</strong></div>}
        </div>
      </header>

      <section className={styles.section} aria-labelledby="holding-attention">
        <div className={styles.sectionHead}>
          <h2 id="holding-attention">Требует внимания</h2>
          <Link className={styles.link} to="/portfolio">Подробнее по холдингу <ArrowRight size={16} aria-hidden="true" /></Link>
        </div>
        {!data ? <WidgetStatus pending={overview.isPending} failed="Не удалось загрузить риски" retry={() => void overview.refetch()} />
          : signals.length ? <div className="portfolio-signals">
            {signals.map((signal) => <PortfolioSignalCard key={signal.event_id} signal={signal} risk={data.risk} period={period}
              indexCompany={indexCompany} open={openSignalId === signal.event_id} showCompanyChips
              onToggle={() => setOpenSignalId(openSignalId === signal.event_id ? null : signal.event_id)} onOpenReport={openReport} />)}
          </div> : <p className={styles.notice}>{data.status === "no_data" ? "Нет данных за выбранный период" : "Приоритетных рисков за период нет"}</p>}
      </section>

      <HomeQuickActions />
      <div className={styles.below}>
        <section className={`panel ${styles.section}`} aria-labelledby="holding-companies">
          <h2 id="holding-companies">Компании</h2>
          {!data && <WidgetStatus pending={overview.isPending} failed="Не удалось загрузить оценки компаний" retry={() => void overview.refetch()} />}
          {rows.length ? <ul className={styles.companyList}>
            {rows.map(({ id, label, stat }) => {
              const riskTitle = data?.company_risks?.[id]?.headline;
              return <li key={id}>
                <button type="button" className={styles.companyRow} onClick={() => selectCompany(id)}>
                  <strong>{label}</strong>
                  {stat && <>
                    <span className={styles.riskLevel}><span className={`dot dot--${stat.risk.level}`} />{RISK_LVL[stat.risk.level]?.[0] || "Уровень не определён"}</span>
                    <span>{stat.risks} {plural(stat.risks, "риск", "риска", "рисков")}</span>
                  </>}
                  <span className={styles.companyRisk} title={riskTitle && unent(riskTitle)}>
                    {riskTitle ? unent(riskTitle) : stat && (stat.risks ? "Откройте компанию, чтобы посмотреть риски" : "Значимых рисков нет")}
                  </span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </li>;
            })}
          </ul> : <p className={styles.notice}>Нет доступных компаний</p>}
        </section>

        <div className={styles.widgets}>
          <HoldingDeadline companyIds={ids} labels={labels} onOpenReport={openReport} />
          <HoldingTasks companyIds={ids} labels={labels} />
        </div>
      </div>
    </div>
  );
}

function WidgetStatus({ pending, failed, retry }: { pending: boolean; failed: string; retry: () => void }) {
  return pending ? <p className={styles.notice} role="status">Загружаем…</p> : (
    <div className={styles.notice} role="alert">{failed} <button type="button" className="portfolio-link" onClick={retry}>Повторить</button></div>
  );
}

function HoldingDeadline({ companyIds, labels, onOpenReport }: { companyIds: string[]; labels: Map<string, string>; onOpenReport: OpenReport }) {
  const userId = useAppStore((state) => state.me?.user.id);
  const demo = useAppStore((state) => state.demo);
  const calendar = useQuery({
    queryKey: ["calendar", "holding", userId, companyIds, demo],
    queryFn: ({ signal }) => Promise.all(companyIds.map(async (companyId) => ({
      companyId, data: await fetchCalendar(companyId, 90, demo, { signal, headers: MINE_HEADERS }),
    }))),
    retry: false,
  });
  const next = calendar.data && holdingDeadline(calendar.data, loadHiddenMap());
  const item = next?.item;
  const eventId = item?.event_id;
  return (
    <section className={`panel ${styles.section}`} aria-labelledby="holding-deadline">
      <h2 id="holding-deadline">Ближайший срок</h2>
      {!calendar.data ? <WidgetStatus pending={calendar.isPending} failed="Не удалось загрузить сроки" retry={() => void calendar.refetch()} />
        : !item || !next ? <p className={styles.notice}>Нет ближайших подтверждённых сроков</p> : <div className={styles.deadline}>
          <time dateTime={item.date}>{fmtDay(item.date)}</time>
          <div>
            {item.kind === "task" ? <Link to={calHref(item)}>{unent(item.title)}</Link>
              : eventId ? <button type="button" className="portfolio-link"
                onClick={() => onOpenReport(next.companyId, eventId, item.title)}>{unent(item.title)}</button>
              : <strong>{unent(item.title)}</strong>}
            <small>{labels.get(next.companyId)}</small>
          </div>
        </div>}
    </section>
  );
}

function HoldingTasks({ companyIds, labels }: { companyIds: string[]; labels: Map<string, string> }) {
  const userId = useAppStore((state) => state.me?.user.id);
  const query = useQuery({
    queryKey: ["tasks-requests", userId, "mine", "holding"],
    queryFn: ({ signal }) => fetchTasks({ signal, headers: MINE_HEADERS }),
    retry: false,
  });
  const tasks = holdingTasks(query.data ?? [], companyIds);
  return (
    <section className={`panel ${styles.section}`} aria-labelledby="holding-tasks">
      <div className={styles.sectionHead}>
        <h2 id="holding-tasks">Мои действия</h2>
        <Link to="/actions" className={styles.link}>К действиям <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      {!query.data ? <WidgetStatus pending={query.isPending} failed="Не удалось загрузить задачи" retry={() => void query.refetch()} />
        : tasks.length ? <ul className={styles.taskList}>
          {tasks.map((task) => <li key={task.id}>
            <Link to={`/actions?task=${task.id}`}>{unent(task.text)}</Link>
            <small>{labels.get(task.company_id)}{task.due && <> · до {fmtDay(task.due)}</>}</small>
          </li>)}
        </ul> : <p className={styles.notice}>Открытых задач нет</p>}
    </section>
  );
}
