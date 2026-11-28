import { useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ImpactTag } from "../components/Widgets/Badges";
import { RiskGauge } from "../components/Widgets/RiskGauge";
import { PortfolioRiskMatrix } from "../features/portfolio/PortfolioRiskMatrix";
import { PortfolioDirections, PortfolioSignalCard } from "../features/portfolio/PortfolioSignalCard";
import type { PortfolioInsightContext, PortfolioMatrixState, PortfolioView } from "../features/portfolio/portfolioNavigation";
import { usePortfolio, usePortfolioMatrix } from "../features/portfolio/usePortfolio";
import "../features/portfolio/portfolio.css";
import { useAppStore } from "../store/useAppStore";
import { fmtDate, IMPACT, PERIOD_GEN, PERIOD_LABEL, plural, unent } from "../utils/format";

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
  const moveToMatrix = useRef(false);

  const period = useAppStore((s) => s.period);
  const setPeriod = useAppStore((s) => s.setPeriod);
  const filter = useAppStore((s) => s.pfFilter);
  const setFilter = useAppStore((s) => s.setPfFilter);
  const selectCompany = useAppStore((s) => s.selectCompany);
  const [openSignalId, setOpenSignalId] = useState(returnView?.openSignalId ?? null);
  const [matrixState, setMatrixState] = useState(returnView?.matrix ?? DEFAULT_MATRIX);
  const selectedPeriod = returnView && restoredEntry.current !== location.key ? returnView.period : period;
  const effectivePeriod = selectedPeriod === "hour" ? "day" : selectedPeriod;
  const overview = usePortfolio(effectivePeriod);
  const matrix = usePortfolioMatrix(effectivePeriod, matrixState.open && Boolean(overview.data));
  const data = overview.data;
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
  const items = data?.items.filter((item) =>
    filter === "all" || (filter === "multi" ? item.strong >= 2 : isRisk(item))) ?? [];

  return (
    <div className="portfolio-overview">
      <header className="panel portfolio-overview__head">
        <div>
          <h1>Все мои компании</h1>
          {data && <p className="muted">
            {data.companies.length} {plural(data.companies.length, "юрлицо", "юрлица", "юрлиц")} ·{" "}
            {data.total} {plural(data.total, "событие", "события", "событий")} за {PERIOD_GEN[effectivePeriod]} · {data.multi} по нескольким юрлицам
          </p>}
        </div>
        <div className="seg" role="group" aria-label="Период">
          {(["day", "week", "month"] as const).map((key) => (
            <button key={key} type="button" aria-pressed={effectivePeriod === key}
              className={`seg__btn ${effectivePeriod === key ? "is-on" : ""}`}
              onClick={() => {
                if (effectivePeriod === key) return;
                setPeriod(key);
                setOpenSignalId(null);
                setMatrixState((previous) => ({ ...previous, cell: null, scrollLeft: 0 }));
              }}>
              {PERIOD_LABEL[key]}
            </button>
          ))}
        </div>
      </header>

      {overview.isError && !data && <div className="state" role="alert">
        <h2>Не удалось загрузить обзор группы</h2>
        <button className="btn" type="button" onClick={() => void overview.refetch()}>Повторить</button>
      </div>}
      {overview.isPending && <div role="status" aria-label="Загружаем обзор группы">
        <div className="skeleton-row skeleton-row--l" />
        <div className="skeleton-row" />
      </div>}

      {data && <>
        <section className="portfolio-section" aria-labelledby="portfolio-attention">
          <div className="portfolio-section__heading">
            <h2 id="portfolio-attention">Требует внимания</h2>
            {data.companies.length > 0 && <button type="button" className="portfolio-link"
              aria-expanded={matrixState.open} aria-controls="portfolio-matrix"
              onClick={() => {
                moveToMatrix.current = !matrixState.open;
                setMatrixState({ ...matrixState, open: !matrixState.open });
              }}>
              {matrixState.open ? "Свернуть матрицу" : "Посмотреть по компаниям и факторам"}
            </button>}
          </div>
          {data.priority_signals.length > 0 ? <div className="portfolio-signals">
            {data.priority_signals.map((signal) => <PortfolioSignalCard key={signal.event_id} signal={signal}
              risk={data.risk} period={effectivePeriod} indexCompany={indexCompany} open={openSignalId === signal.event_id}
              onToggle={() => setOpenSignalId(openSignalId === signal.event_id ? null : signal.event_id)}
              onOpenReport={openReport} />)}
          </div> : <p className="panel portfolio-overview__notice">
            {data.status === "no_data" ? "Нет данных за выбранный период" : "За выбранный период нет приоритетных рисков"}
          </p>}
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

        {data.directions.length > 0 && <PortfolioDirections directions={data.directions} onOpenReport={openReport} />}

        <section className="portfolio-section" aria-labelledby="portfolio-events">
          <h2 id="portfolio-events">События группы</h2>
          <div className="tabs">
            <div className="tabs__list">
              {([["all", "Все", data.total], ["multi", "Несколько компаний", data.multi], ["risk", "Риски", data.risk_count]] as const)
                .map(([key, label, count]) => <button key={key} type="button" aria-pressed={filter === key}
                  className={`tab ${filter === key ? "is-on" : ""}`} onClick={() => setFilter(key)}>
                  {label}<sup>{count}</sup>
                </button>)}
            </div>
          </div>
          <div className="board">
            <div className="feed">
              {items.slice(0, 40).map((item) => {
                const event = item.event;
                return <article key={event.id} className={`item item--${item.impact}`}>
                  <div className="item__top">
                    <ImpactTag impact={item.impact} />
                    {item.strong >= 2 && <span className="multi">
                      {item.strong} {plural(item.strong, "компания", "компании", "компаний")}
                    </span>}
                    <span>{event.is_synthetic ? "Демо" : event.source_tag}</span>
                    <span>{fmtDate(event.published)}</span>
                  </div>
                  <button type="button" className="item__title portfolio-link"
                    onClick={() => openReport(item.companies[0].id, event.id, event.title)}>{unent(event.title)}</button>
                  <div className="hits">
                    {item.companies.slice(0, 7).map((company) => <button key={company.id} type="button" className="hit"
                      title={IMPACT[company.impact]} onClick={() => openReport(company.id, event.id, event.title)}>
                      <span className={`dot dot--${company.impact}`} />{company.label}
                    </button>)}
                  </div>
                </article>;
              })}
              {!items.length && <div className="state"><h3>Событий нет</h3><p>Выберите другой период или фильтр.</p></div>}
            </div>
            {data.risk && <aside className="widgets"><RiskGauge risk={data.risk} period={effectivePeriod} indexCompany={indexCompany} /></aside>}
          </div>
        </section>
      </>}
    </div>
  );
}
