import { useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Calendar,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FileText,
  LayoutGrid,
  Radar,
  Search,
  SlidersHorizontal,
  TrendingUp,
} from "lucide-react";
import { useCompanyContext } from "../api/companyContext";
import { Button } from "../components/ui/Button";
import { PortfolioEventCard } from "../features/portfolio/PortfolioEventCard";
import { RiskGauge } from "../components/Widgets/RiskGauge";
import { BankStoriesWidget } from "../components/Widgets/BankStoriesWidget";
import { PortfolioRiskMatrix } from "../features/portfolio/PortfolioRiskMatrix";
import type {
  PortfolioInsightContext,
  PortfolioMatrixState,
  PortfolioView,
} from "../features/portfolio/portfolioNavigation";
import { usePortfolio, usePortfolioMatrix } from "../features/portfolio/usePortfolio";
import "../features/portfolio/portfolio.css";
import priorityStyles from "../components/Widgets/HomePriorities.module.css";
import radarStyles from "./RadarPage.module.css";
import { useAppStore } from "../store/useAppStore";
import {
  BRIEF_LABEL,
  fmtDay,
  newsHeadline,
  PERIOD_GEN,
  PERIOD_LABEL,
  plural,
  short,
  unent,
} from "../utils/format";

const DEFAULT_MATRIX: PortfolioMatrixState = {
  open: false, mode: "factors", expanded: false, cell: null, scrollLeft: 0,
};

export function PortfolioPage() {
  const userId = useAppStore((s) => s.me?.user.id);
  return <PortfolioContent key={userId} userId={userId || ""} />;
}

function PortfolioContent({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const path = location.pathname === "/radar" ? "/radar" : "/portfolio";
  const candidate = (location.state as { portfolioReturn?: PortfolioView } | null)?.portfolioReturn;
  const returnView = candidate?.userId === userId && (candidate.path ?? "/portfolio") === path ? candidate : undefined;
  const restoredEntry = useRef<string | null>(null);
  const matrixHeading = useRef<HTMLHeadingElement>(null);
  const matrixScroll = useRef<HTMLDivElement>(null);
  const feedSectionRef = useRef<HTMLElement>(null);
  const moveToMatrix = useRef(false);

  const period = useAppStore((s) => s.period);
  const setPeriod = useAppStore((s) => s.setPeriod);
  const role = useAppStore((s) => s.role);
  const filter = useAppStore((s) => s.pfFilter);
  const setFilter = useAppStore((s) => s.setPfFilter);
  const selectCompany = useAppStore((s) => s.selectCompany);
  const setOwnOpen = useAppStore((s) => s.setOwnOpen);
  const [openSignalId, setOpenSignalId] = useState(returnView?.openSignalId ?? null);
  const [matrixState, setMatrixState] = useState(returnView?.matrix ?? DEFAULT_MATRIX);
  const [expandedStories, setExpandedStories] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [openMenu, setOpenMenu] = useState<"cat" | "period" | null>(null);
  const selectedPeriod = returnView && restoredEntry.current !== location.key ? returnView.period : period;
  const effectivePeriod = selectedPeriod === "hour" ? "day" : selectedPeriod;
  const overview = usePortfolio(effectivePeriod);
  const matrix = usePortfolioMatrix(effectivePeriod, matrixState.open && Boolean(overview.data));
  const data = overview.data;
  const primaryCompanyId = data?.companies[0]?.id || "";
  const { data: primaryCtx } = useCompanyContext(primaryCompanyId, role);
  const indexCompany = data?.companies.find((company) => company.risk.index === data.risk?.index)?.label;

  useLayoutEffect(() => {
    if (!returnView || restoredEntry.current === location.key) return;
    if (period !== returnView.period) setPeriod(returnView.period);
    if (filter !== returnView.filter) setFilter(returnView.filter);
    if (period !== returnView.period || filter !== returnView.filter) return;
    if (!data || (matrixState.open && matrix.isPending)) return;
    if (matrixScroll.current) matrixScroll.current.scrollLeft = returnView.matrix.scrollLeft;
    window.scrollTo({ top: returnView.scrollY, behavior: "instant" });
    restoredEntry.current = location.key;
  }, [data, filter, location.key, matrix.isPending, matrixState.open, period, returnView, setFilter, setPeriod]);

  useLayoutEffect(() => {
    if (matrixState.open && moveToMatrix.current) {
      matrixHeading.current?.focus();
      moveToMatrix.current = false;
    }
  }, [matrixState.open]);

  const openReport = (companyId: string, eventId: string, title: string) => {
    if (!data) return;
    const signal = data.priority_signals.find((entry) => entry.event_id === eventId)?.item ||
      data.items.find((item) => item.event.id === eventId);
    const companies = signal?.companies || (matrix.data?.companies ?? []).flatMap((company) => {
      const cell = matrix.data?.event_cells[company.id]?.[eventId];
      return cell ? [{ id: company.id, label: company.label, ...cell }] : [];
    });
    const hits = companies.some((company) => company.id === companyId) ? companies : [
      ...companies, { id: companyId, label: data.companies.find((company) => company.id === companyId)?.label || companyId,
        relevance: 0, impact: "" },
    ];
    const view: PortfolioView = {
      path, userId, period, filter, openSignalId, scrollY: window.scrollY,
      matrix: { ...matrixState, scrollLeft: matrixScroll.current?.scrollLeft ?? 0 },
    };
    const portfolioInsight: PortfolioInsightContext = {
      eventId, companyId, eventTitle: signal?.event.title || title, companies: hits, returnView: view,
    };
    navigate(path, { replace: true, state: { portfolioReturn: view } });
    navigate(`/event/${encodeURIComponent(eventId)}`, { state: { portfolioInsight } });
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  const isRisk = (item: { impact: string }) => item.impact === "risk" || item.impact === "mixed";
  const allItems = data?.items ?? [];
  const riskItems = allItems.filter(isRisk);
  const oppItems = allItems.filter((item) => item.impact === "opportunity");
  const q = searchQuery.trim().toLowerCase();
  const items = allItems.filter((item) => {
    const matchCat = filter === "all" || (filter === "multi" ? item.strong >= 2 : isRisk(item));
    if (!matchCat) return false;
    if (!q) return true;
    const hay = `${item.event.title} ${item.event.source_tag || ""} ${item.companies.map((c) => c.label).join(" ")}`.toLowerCase();
    return hay.includes(q);
  });

  // Ближайший срок: ищем событие с подтверждённой датой вступления в силу, иначе главный приоритетный сигнал
  const datedItem = allItems.find(
    (item) => item.event.verified_notice?.effective_date || (item.event.effective_dates && item.event.effective_dates.length > 0)
  );
  const topSignalItem = datedItem || data?.priority_signals[0]?.item || riskItems[0] || allItems[0];
  const topSignalCompanyId = topSignalItem?.companies[0]?.id || primaryCompanyId;
  const nearestDate = topSignalItem?.event.verified_notice?.effective_date || topSignalItem?.event.effective_dates?.[0];
  const nearestTopic =
    topSignalItem?.event.verified_notice?.process ||
    topSignalItem?.event.factors?.[0]?.label ||
    (topSignalItem ? `Затронуто ${topSignalItem.companies.length} ${plural(topSignalItem.companies.length, "юрлицо", "юрлица", "юрлиц")}` : "");

  const jumpToFilter = (next: "all" | "multi" | "risk") => {
    setFilter(next);
    feedSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const catLabels: Record<"all" | "multi" | "risk", string> = {
    all: "Все события",
    multi: "Несколько компаний",
    risk: "Риски",
  };
  const catCounts: Record<"all" | "multi" | "risk", number> = {
    all: data?.total ?? 0,
    multi: data?.multi ?? 0,
    risk: data?.risk_count ?? 0,
  };

  return (
    <div className="portfolio-overview">
      {overview.isError && !data && <div className="state" role="alert">
        <h2>Не удалось загрузить обзор группы</h2>
        <button className="btn" type="button" onClick={() => void overview.refetch()}>Повторить</button>
      </div>}
      {overview.isPending && <div role="status" aria-label="Загружаем обзор группы">
        <div className="skeleton-row skeleton-row--l" />
        <div className="skeleton-row" />
      </div>}

      {data && <>
        {/* Верхняя информационная плашка — 1-в-1 с плашкой 1 компании */}
        <section id="radar-priorities" className={priorityStyles.overview} aria-label="Риски и возможности холдинга">
          <section className={priorityStyles.company} aria-labelledby="portfolio-title">
            <h1 id="portfolio-title">
              <Radar size={14} aria-hidden="true" /> Бизнес-радар · Холдинг
            </h1>
            <div className={priorityStyles.companyName}>Все мои компании</div>
            <p className={priorityStyles.companyMeta}>
              {data.companies.slice(0, 3).map((c) => short(c.label, 26)).join(" · ")}
              {data.companies.length > 3 ? ` · +${data.companies.length - 3}` : ""}
            </p>
            <div className={priorityStyles.companyFoot}>
              <div className={priorityStyles.revenueChip}>
                <span>За {PERIOD_GEN[effectivePeriod]}</span>
                <strong>
                  {data.companies.length} {plural(data.companies.length, "юрлицо", "юрлица", "юрлиц")} · {data.total} {plural(data.total, "событие", "события", "событий")}
                </strong>
              </div>
              {data.companies.length > 0 && (
                <button
                  type="button"
                  className={priorityStyles.companyButton}
                  aria-expanded={matrixState.open}
                  aria-controls="portfolio-matrix"
                  onClick={() => {
                    moveToMatrix.current = !matrixState.open;
                    setMatrixState({ ...matrixState, open: !matrixState.open });
                  }}
                >
                  <LayoutGrid size={13} aria-hidden="true" />
                  {matrixState.open ? "Скрыть матрицу" : "Матрица"}
                  <ChevronRight size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          </section>

          <div className={priorityStyles.inbox}>
            <header className={priorityStyles.header}>
              <h2>Сводка новостей</h2>
              <div className="seg" role="group" aria-label="Период сигналов">
                {(["day", "week", "month"] as const).map((key) => (
                  <button
                    key={key}
                    className={`seg__btn ${effectivePeriod === key ? "is-on" : ""}`}
                    type="button"
                    aria-pressed={effectivePeriod === key}
                    onClick={() => {
                      if (effectivePeriod === key) return;
                      setPeriod(key);
                      setOpenSignalId(null);
                      setMatrixState((previous) => ({ ...previous, cell: null, scrollLeft: 0 }));
                    }}
                  >
                    {PERIOD_LABEL[key]}
                  </button>
                ))}
              </div>
            </header>

            <section className={priorityStyles.group}>
              <h2>
                <button type="button" onClick={() => jumpToFilter("risk")}>
                  <CircleAlert className={priorityStyles.risk} size={17} aria-hidden="true" />
                  Риски <span className={priorityStyles.count}>{riskItems.length}</span>
                  <ArrowRight className={priorityStyles.groupArrow} size={15} aria-hidden="true" />
                </button>
              </h2>
              {riskItems.length ? (
                <ul>
                  {riskItems.slice(0, 2).map((item) => {
                    const cid = item.companies[0]?.id || primaryCompanyId;
                    return (
                      <li key={item.event.id} className={priorityStyles.signal}>
                        <a
                          className={priorityStyles.row}
                          href={`#/event/${encodeURIComponent(item.event.id)}`}
                          onClick={(e) => {
                            e.preventDefault();
                            openReport(cid, item.event.id, item.event.title);
                          }}
                        >
                          <strong className={priorityStyles.title}>{newsHeadline(item)}</strong>
                          <div className={priorityStyles.rowEnd}>
                            {item.strong > 1 && (
                              <span className={priorityStyles.date}>{item.strong} комп.</span>
                            )}
                            <ChevronRight size={16} aria-hidden="true" />
                          </div>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className={priorityStyles.empty}>Нет рисков за выбранный период.</p>
              )}
            </section>

            <section className={priorityStyles.group}>
              <h2>
                <button type="button" onClick={() => jumpToFilter("all")}>
                  <TrendingUp className={priorityStyles.opportunity} size={17} aria-hidden="true" />
                  Возможности <span className={priorityStyles.count}>{oppItems.length}</span>
                  <ArrowRight className={priorityStyles.groupArrow} size={15} aria-hidden="true" />
                </button>
              </h2>
              {oppItems.length ? (
                <ul>
                  {oppItems.slice(0, 1).map((item) => {
                    const cid = item.companies[0]?.id || primaryCompanyId;
                    return (
                      <li key={item.event.id} className={priorityStyles.signal}>
                        <a
                          className={priorityStyles.row}
                          href={`#/event/${encodeURIComponent(item.event.id)}`}
                          onClick={(e) => {
                            e.preventDefault();
                            openReport(cid, item.event.id, item.event.title);
                          }}
                        >
                          <strong className={priorityStyles.title}>{newsHeadline(item)}</strong>
                          <div className={priorityStyles.rowEnd}>
                            {item.strong > 1 && (
                              <span className={priorityStyles.date}>{item.strong} комп.</span>
                            )}
                            <ChevronRight size={16} aria-hidden="true" />
                          </div>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className={priorityStyles.empty}>Нет возможностей за выбранный период.</p>
              )}
            </section>
          </div>

          <section
            className={priorityStyles.decision}
            aria-labelledby="portfolio-focus"
            style={{
              background:
                "linear-gradient(155deg, color-mix(in srgb, var(--surface) 78%, transparent) 0%, color-mix(in srgb, var(--red) 8%, var(--surface)) 100%)",
            }}
          >
            <div className={priorityStyles.decisionCopy}>
              <h2 id="portfolio-focus">
                <CalendarDays size={16} aria-hidden="true" /> Ближайший срок
              </h2>
              {topSignalItem ? (
                <>
                  <a
                    className={priorityStyles.decisionTitle}
                    href={`#/event/${encodeURIComponent(topSignalItem.event.id)}`}
                    onClick={(e) => {
                      e.preventDefault();
                      openReport(topSignalCompanyId, topSignalItem.event.id, topSignalItem.event.title);
                    }}
                  >
                    {newsHeadline(topSignalItem)}
                  </a>
                  {nearestTopic && <p>{unent(nearestTopic)}</p>}
                </>
              ) : (
                <p>
                  {data.status === "no_data"
                    ? "Нет данных за выбранный период."
                    : "За выбранный период нет приоритетных сроков."}
                </p>
              )}
            </div>
            {topSignalItem && (
              <div className={priorityStyles.decisionAction}>
                {nearestDate ? (
                  <time dateTime={nearestDate}>{fmtDay(nearestDate)}</time>
                ) : (
                  <span>{data.multi} общих</span>
                )}
                <a
                  href={`#/event/${encodeURIComponent(topSignalItem.event.id)}`}
                  onClick={(e) => {
                    e.preventDefault();
                    openReport(topSignalCompanyId, topSignalItem.event.id, topSignalItem.event.title);
                  }}
                >
                  К разбору
                  <ArrowRight size={15} aria-hidden="true" />
                </a>
              </div>
            )}
          </section>
        </section>

        <section id="portfolio-matrix" className="panel hx-card portfolio-matrix" hidden={!matrixState.open}
          aria-labelledby="portfolio-matrix-title">
          <h2 id="portfolio-matrix-title" ref={matrixHeading} tabIndex={-1}>Компании и факторы</h2>
          {matrixState.open && <>
            {matrix.isPending && <p role="status">Загружаем матрицу…</p>}
            {matrix.isError && <div role="alert">
              <p>Не удалось загрузить матрицу</p>
              <button className="btn" type="button" onClick={() => void matrix.refetch()}>Повторить</button>
            </div>}
            {matrix.data && <PortfolioRiskMatrix matrix={matrix.data} state={matrixState} scrollRef={matrixScroll}
              onChange={setMatrixState} openReport={openReport} goCompany={(companyId) => {
                selectCompany(companyId);
                navigate("/radar");
              }} />}
          </>}
        </section>

        <section ref={feedSectionRef} className="portfolio-section" aria-labelledby="portfolio-events">
          <header className={radarStyles.feedHeader}>
            <h2 id="portfolio-events" className={radarStyles.feedTitle}>Лента событий</h2>
          </header>

          {/* Панель действий как на экране 1 компании */}
          <div className="actions actions--bar">
            <Button
              className="act act--primary"
              type="button"
              onClick={() => {
                if (primaryCompanyId) {
                  selectCompany(primaryCompanyId);
                  navigate("/radar");
                }
              }}
            >
              <FileText size={16} aria-hidden="true" />
              <span>Сводка за {BRIEF_LABEL[effectivePeriod] || "сутки"}</span>
            </Button>

            <Button
              className="act"
              variant="secondary"
              type="button"
              onClick={() => {
                if (primaryCompanyId) {
                  selectCompany(primaryCompanyId);
                  setOwnOpen(true);
                  navigate("/radar");
                }
              }}
            >
              <Search size={16} aria-hidden="true" />
              <span className="act__lbl-full">Проверить свою новость</span>
              <span className="act__lbl-short">Своя новость</span>
            </Button>

            <Button
              className="act"
              variant="secondary"
              type="button"
              onClick={() => {
                moveToMatrix.current = !matrixState.open;
                setMatrixState({ ...matrixState, open: !matrixState.open });
              }}
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
              <span>{matrixState.open ? "Скрыть матрицу" : "Ещё"}</span>
            </Button>
          </div>

          {/* Поиск и фильтры как на экране 1 компании */}
          <div className="filter-bar">
            <div className="search-box">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Поиск по событиям, источникам и темам…"
                aria-label="Поиск по событиям группы"
              />
            </div>

            <div className="filter-dd">
              <button
                type="button"
                className="filter-dd__btn"
                aria-expanded={openMenu === "cat"}
                onClick={() => setOpenMenu(openMenu === "cat" ? null : "cat")}
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                <span>{catLabels[filter]}</span>
                <span className="filter-dd__cnt">{catCounts[filter]}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {openMenu === "cat" && (
                <div className="filter-dd__menu" role="menu">
                  {(["all", "multi", "risk"] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="menuitemradio"
                      aria-checked={filter === key}
                      className={`filter-dd__opt ${filter === key ? "is-on" : ""}`}
                      onClick={() => {
                        setFilter(key);
                        setOpenMenu(null);
                      }}
                    >
                      <span>{catLabels[key]}</span>
                      <span className="filter-dd__cnt">{catCounts[key]}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="filter-dd">
              <button
                type="button"
                className="filter-dd__btn"
                aria-expanded={openMenu === "period"}
                onClick={() => setOpenMenu(openMenu === "period" ? null : "period")}
              >
                <Calendar size={15} aria-hidden="true" />
                <span>За {PERIOD_GEN[effectivePeriod]}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {openMenu === "period" && (
                <div className="filter-dd__menu" role="menu">
                  {(["day", "week", "month"] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="menuitemradio"
                      aria-checked={effectivePeriod === key}
                      className={`filter-dd__opt ${effectivePeriod === key ? "is-on" : ""}`}
                      onClick={() => {
                        setPeriod(key);
                        setOpenMenu(null);
                      }}
                    >
                      <span>За {PERIOD_GEN[key]}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="board">
            <div className="feed">
              {items.slice(0, 40).map((item) => (
                <PortfolioEventCard
                  key={item.event.id}
                  item={item}
                  storyExpanded={Boolean(expandedStories[item.event.id])}
                  onToggleStory={() =>
                    setExpandedStories((prev) => ({
                      ...prev,
                      [item.event.id]: !prev[item.event.id],
                    }))
                  }
                  onOpenReport={openReport}
                />
              ))}
              {!items.length && <div className="state"><h3>Событий нет</h3><p>Выберите другой период или фильтр.</p></div>}
            </div>
            <aside className="widgets" aria-label="Риск и истории банка">
              {data.risk && <RiskGauge risk={data.risk} period={effectivePeriod} indexCompany={indexCompany} />}
              {primaryCtx && <BankStoriesWidget ctx={primaryCtx} />}
            </aside>
          </div>
        </section>
      </>}
    </div>
  );
}
