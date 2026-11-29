import { AudioBriefing } from "../decision/AudioBriefing";
import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  BarChart3,
  Calendar,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { fetchCalendar } from "../../api/calendar";
import { fetchTasks } from "../../api/tasks";
import { Button } from "../../components/ui/Button";
import { RadarNewsSummary } from "../../components/Widgets/RadarNewsSummary";
import { BankStoriesWidget } from "../../components/Widgets/BankStoriesWidget";
import radarStyles from "../../components/Widgets/HomePriorities.module.css";
import { RiskGauge } from "../../components/Widgets/RiskGauge";
import { useAppStore } from "../../store/useAppStore";
import { fmtDay, plural, unent } from "../../utils/format";
import { calHref } from "../calendar/calendarDates";
import { loadHiddenMap } from "../calendar/hiddenCalendarItems";
import { PortfolioEventCard } from "../portfolio/PortfolioEventCard";
import type { HoldingHomeView, PortfolioInsightContext } from "../portfolio/portfolioNavigation";
import { usePortfolio } from "../portfolio/usePortfolio";
import { holdingCompanyRows, holdingDeadline, holdingRevenue, holdingTasks } from "./holdingHomeData";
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
  const setOwnOpen = useAppStore((state) => state.setOwnOpen);
  const userId = me?.user.id ?? "";
  const companies = me?.companies ?? [];
  const ids = companies.map((company) => company.id);
  const candidate = (location.state as { holdingReturn?: HoldingHomeView } | null)?.holdingReturn;
  const returnView = candidate?.userId === userId ? candidate : undefined;
  const restoredEntry = useRef<string | null>(null);
  const period = returnView && restoredEntry.current !== location.key ? returnView.period : storedPeriod === "day" ? "day" : "week";
  const [search, setSearch] = useState(returnView?.search ?? "");
  const [filter, setFilter] = useState<"all" | "risk" | "opportunity">(returnView?.filter ?? "all");
  const [openMenu, setOpenMenu] = useState<"cat" | "period" | "more" | null>(null);
  const overview = usePortfolio(period);
  const data = overview.data;
  const rows = holdingCompanyRows(companies, data?.companies ?? []);
  const labels = new Map(rows.map((row) => [row.id, row.label]));
  const revenue = holdingRevenue(companies);
  const feedRef = useRef<HTMLElement>(null);
  const query = search.trim().toLocaleLowerCase("ru-RU");
  const events = (data?.items ?? []).filter(({ event, impact, companies }) => {
    const matchesCategory = filter === "all" || impact === filter || (filter === "risk" && impact === "mixed");
    return matchesCategory && (!query || [event.title, event.source_tag, ...companies.map(({ label }) => label)]
      .some((value) => unent(value || "").toLocaleLowerCase("ru-RU").includes(query)));
  });
  const demo = useAppStore((state) => state.demo);
  const calendar = useQuery({
    queryKey: ["calendar", "holding", userId, ids, demo],
    queryFn: ({ signal }) => Promise.all(ids.map(async (companyId) => ({
      companyId, data: await fetchCalendar(companyId, 90, demo, { signal, headers: MINE_HEADERS }),
    }))),
    retry: false,
  });
  const next = calendar.data && holdingDeadline(calendar.data, loadHiddenMap());
  const groupItems = data?.items ?? [];
  const risks = groupItems.filter(({ impact }) => impact === "risk" || impact === "mixed");
  const opportunities = groupItems.filter(({ impact }) => impact === "opportunity");
  const bankTopics = [...new Set(groupItems.flatMap(({ event }) => (event.factors ?? []).map(({ label }) => label)).filter(Boolean))]
    .slice(0, 4).map((label) => ({ label }));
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
    const item = data?.items.find((entry) => entry.event.id === eventId)
      ?? data?.priority_signals.find((signal) => signal.event_id === eventId)?.item;
    const hits = item?.companies.filter((company) => ids.includes(company.id)) ?? [];
    const view: HoldingHomeView = { path: "/home", userId, period, openSignalId: null, search, filter, scrollY: window.scrollY };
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
      <div className={`${radarStyles.overview} ${styles.overview}`}>
        <section className={styles.companyPanel} aria-labelledby="holding-companies">
          <h1 id="holding-companies">Холдинг <span style={{ marginLeft: 6, fontWeight: 500 }}>{companies.length} {plural(companies.length, "юрлицо", "юрлица", "юрлиц")}</span></h1>
          <div className={styles.metrics}>
            {revenue !== null && <div><span>Выручка юрлиц</span><strong>{REVENUE_FORMAT.format(revenue)}</strong></div>}
          </div>
            {rows.length ? <ul className={styles.companyList}>
              {rows.map(({ id, label }) => (
                <li key={id}>
                  <button type="button" className={styles.companyRow} onClick={() => selectCompany(id)}>
                    <strong>{label}</strong>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul> : <p className={styles.notice}>Нет доступных компаний</p>}

          <div className={styles.holdingFoot}>
            <button
              type="button"
              className={styles.holdingAnalyticsBtn}
              onClick={() => navigate("/portfolio")}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <BarChart3 size={14} aria-hidden="true" />
                <span>Аналитика и матрица холдинга</span>
              </span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        </section>
        <RadarNewsSummary period={period} onChangePeriod={setPeriod}
          risks={risks} opportunities={opportunities} riskCount={data?.risk_count ?? risks.length} opportunityCount={opportunities.length}
          onOpenCategory={(category) => {
            setSearch("");
            setFilter(category);
            feedRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
          }}
          onOpenSignal={({ event }) => {
            const company = groupItems.find((item) => item.event.id === event.id)?.companies[0];
            if (company) openReport(company.id, event.id, event.title);
          }}
          onRunBrief={() => {
            if (ids[0]) {
              selectCompany(ids[0]);
              navigate("/radar");
            }
          }} />
        <HoldingDeadline calendar={calendar} next={next} labels={labels} />
      </div>

      <AudioBriefing
        key={`${userId}:${period}`}
        scope="Главное для холдинга"
        nextStep={next ? briefingStep(next.item, labels.get(next.companyId)) : undefined}
        onOpenTextBrief={() => {
          if (ids[0]) {
            selectCompany(ids[0]);
            navigate("/radar");
          }
        }}
        entries={groupItems.filter(({ companies }) => companies.length > 0).slice(0, 3).map(({ event, companies, impact }) => {
          const signal = data?.priority_signals.find(({ event_id }) => event_id === event.id);
          return {
            event, title: event.title, impact,
            context: companies.slice(0, 2).map(({ label }) => label).join(", "),
            effect: signal?.effect, action: signal?.next_step,
          };
        })}
      />

      <section className={styles.section} aria-labelledby="holding-feed" ref={feedRef}>
        <div className={styles.sectionHead}>
          <h2 id="holding-feed">Лента событий</h2>
          <div className="radar-dd">
            <Button
              className="act"
              variant="secondary"
              type="button"
              aria-haspopup="menu"
              aria-expanded={openMenu === "more"}
              onClick={() => setOpenMenu(openMenu === "more" ? null : "more")}
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
              <span>Ещё</span>
            </Button>
            {openMenu === "more" && (
              <div className="radar-dd__menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="radar-dd__item"
                  onClick={() => {
                    setOpenMenu(null);
                    if (ids[0]) {
                      selectCompany(ids[0]);
                      setOwnOpen(true);
                      navigate("/radar");
                    }
                  }}
                >
                  <span>Проверить свою новость</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="radar-dd__item"
                  onClick={() => {
                    setOpenMenu(null);
                    void overview.refetch();
                  }}
                >
                  <span>Обновить ленту холдинга</span>
                </button>
                {(search || filter !== "all") && (
                  <button
                    type="button"
                    role="menuitem"
                    className="radar-dd__item"
                    onClick={() => {
                      setSearch("");
                      setFilter("all");
                      setOpenMenu(null);
                    }}
                  >
                    <span>Сбросить фильтры</span>
                  </button>
                )}
                {ids[0] && (
                  <button
                    type="button"
                    role="menuitem"
                    className="radar-dd__item"
                    onClick={() => {
                      setOpenMenu(null);
                      selectCompany(ids[0]);
                      navigate("/radar");
                    }}
                  >
                    <span>Перейти к отдельной компании</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="radar-bar">
          <div className="radar-search">
            <Search size={16} className="radar-search__ico" aria-hidden="true" />
            <input
              className="radar-search__input"
              type="text"
              aria-label="Поиск по событиям холдинга"
              placeholder="Поиск по событиям, источникам и темам…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>

          <div className="radar-bar__controls">
            <div className="radar-dd">
              <button
                type="button"
                className={`radar-dd__btn ${filter !== "all" ? "is-active" : ""} ${openMenu === "cat" ? "is-open" : ""}`}
                aria-haspopup="listbox"
                aria-expanded={openMenu === "cat"}
                onClick={() => setOpenMenu(openMenu === "cat" ? null : "cat")}
              >
                <SlidersHorizontal size={14} className="radar-dd__ico" aria-hidden="true" />
                <span className="radar-dd__lbl">
                  {filter === "all" ? "Все события" : filter === "risk" ? "Риски" : "Возможности"}
                </span>
                <span className="radar-dd__cnt">
                  {filter === "all" ? groupItems.length : filter === "risk" ? risks.length : opportunities.length}
                </span>
                <ChevronDown size={14} className="radar-dd__chev" aria-hidden="true" />
              </button>
              {openMenu === "cat" && (
                <div className="radar-dd__menu" role="listbox">
                  {([
                    ["all", "Все события", groupItems.length],
                    ["risk", "Риски", risks.length],
                    ["opportunity", "Возможности", opportunities.length],
                  ] as const).map(([key, label, count]) => (
                    <button
                      key={key}
                      type="button"
                      role="option"
                      aria-selected={filter === key}
                      className={`radar-dd__item ${filter === key ? "is-on" : ""}`}
                      onClick={() => {
                        setFilter(key);
                        setOpenMenu(null);
                      }}
                    >
                      <span>{label}</span>
                      <span className="radar-dd__cnt">{count}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="radar-dd">
              <button
                type="button"
                className={`radar-dd__btn ${openMenu === "period" ? "is-open" : ""}`}
                aria-haspopup="listbox"
                aria-expanded={openMenu === "period"}
                onClick={() => setOpenMenu(openMenu === "period" ? null : "period")}
              >
                <Calendar size={14} className="radar-dd__ico" aria-hidden="true" />
                <span className="radar-dd__lbl">
                  {period === "day" ? "За день" : "За неделю"}
                </span>
                <ChevronDown size={14} className="radar-dd__chev" aria-hidden="true" />
              </button>
              {openMenu === "period" && (
                <div className="radar-dd__menu" role="listbox">
                  {([
                    ["day", "За день"],
                    ["week", "За неделю"],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      role="option"
                      aria-selected={period === key}
                      className={`radar-dd__item ${period === key ? "is-on" : ""}`}
                      onClick={() => {
                        setPeriod(key);
                        setOpenMenu(null);
                      }}
                    >
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="board">
          <div className="feed">
            {!data ? <WidgetStatus pending={overview.isPending} failed="Не удалось загрузить события" retry={() => void overview.refetch()} />
              : events.length ? events.map((item) => (
                <PortfolioEventCard key={item.event.id} item={item} onOpenReport={openReport} />
              )) : <div className="state"><h3>Событий нет</h3><p>Измените поиск, фильтр или период.</p></div>}
          </div>
          <aside className={`widgets ${styles.feedSidebar}`} aria-label="Риск, аналитика банка и действия холдинга">
            {data?.risk && <RiskGauge risk={data.risk} period={period} indexCompany={indexCompany} />}
            <BankStoriesWidget topics={bankTopics} />
            <HoldingTasks companyIds={ids} labels={labels} />
          </aside>
        </div>
      </section>
    </div>
  );
}

function briefingStep(item: NonNullable<ReturnType<typeof holdingDeadline>>["item"], company?: string) {
  const prefix = company ? `${company}. ` : "";
  if (item.kind === "norm") return `${prefix}Проверить применимость требования до ${fmtDay(item.date)}.`;
  if (item.kind === "cbr") return "Сверить планы заимствований перед заседанием ЦБ.";
  return `${prefix}${unent(item.title)}`;
}

function WidgetStatus({ pending, failed, retry }: { pending: boolean; failed: string; retry: () => void }) {
  return pending ? <p className={styles.notice} role="status">Загружаем…</p> : (
    <div className={styles.notice} role="alert">{failed} <button type="button" className="portfolio-link" onClick={retry}>Повторить</button></div>
  );
}

function HoldingDeadline({ calendar, next, labels }: {
  calendar: { data?: unknown; isPending: boolean };
  next?: ReturnType<typeof holdingDeadline>;
  labels: Map<string, string>;
}) {
  const item = next?.item;
  const decisionLink = item?.kind === "cbr" ? calHref(item, "calendar") || "/calendar" : "/calendar";
  const decisionLabel = "Ближайшее событие";
  const companyLabel = next ? labels.get(next.companyId) : undefined;
  const stepText = item?.kind === "norm"
    ? `${companyLabel ? `${companyLabel}: ` : ""}Проверить применимость требования.`
    : item?.kind === "cbr"
      ? "Сверить планы заимствований перед заседанием ЦБ."
      : companyLabel;

  return (
    <section className={radarStyles.decision} aria-labelledby="holding-deadline">
      <div className={radarStyles.decisionCopy}>
        <h2 id="holding-deadline">
          <CalendarDays size={16} aria-hidden="true" /> {decisionLabel}
        </h2>
        {!calendar.data ? (
          <p>{calendar.isPending ? "Загружаем календарь…" : "Календарь не загрузился."}</p>
        ) : !item || !next ? (
          <p>На ближайшие 90 дней дат нет.</p>
        ) : (
          <>
            <Link className={radarStyles.decisionTitle} to={decisionLink}>{unent(item.title)}</Link>
            {stepText && <p>{stepText}</p>}
          </>
        )}
      </div>
      <div className={radarStyles.decisionAction}>
        {item && <time dateTime={item.date}>{fmtDay(item.date)}</time>}
        <Link to={decisionLink}>
          В календарь
          <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </div>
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
            <small>{labels.get(task.company_id)}{task.due && <>, до {fmtDay(task.due)}</>}</small>
          </li>)}
        </ul> : <p className={styles.notice}>Открытых задач нет</p>}
    </section>
  );
}
