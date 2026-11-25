import React, { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, FileText, Radar } from "lucide-react";
import { api } from "../api/client";
import type { CompanyContextResponse, FeedResponse, ForecastsResponse } from "../types/api";
import {
  BRIEF_LABEL,
  fmtDate,
  PERIOD_GEN,
  plural,
  short,
  unent,
  WEAK_RELEVANCE,
} from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import { ImpactTag } from "../components/Widgets/Badges";
import { RiskGauge } from "../components/Widgets/RiskGauge";
import { BusinessBrief } from "../components/Widgets/BusinessBrief";
import {
  BankStoriesWidget,
  SectorBenchmarkWidget,
  TodoAttentionCard,
  UpcomingDatesWidget,
} from "../components/Widgets/DashboardWidgets";

export const HomePage: React.FC = () => {
  const navigate = useNavigate();
  const companyId = useAppStore((s) => s.companyId);
  const role = useAppStore((s) => s.role);
  const newsAsOf = useAppStore((s) => s.status?.news_as_of);
  const period = useAppStore((s) => s.period);
  const setPeriod = useAppStore((s) => s.setPeriod);
  const demo = useAppStore((s) => s.demo);
  const setAutoBrief = useAppStore((s) => s.setAutoBrief);
  const checkNewRisks = useAppStore((s) => s.checkNewRisks);

  const { data: feed, isLoading: feedLoading, error: feedError, refetch: refetchFeed } = useQuery({
    queryKey: ["feed", companyId, role, demo, period],
    refetchInterval: 60_000,
    enabled: Boolean(companyId),
    queryFn: () =>
      api<FeedResponse>(
        `/api/v2/feed?company_id=${encodeURIComponent(
          companyId
        )}&role=${role}&limit=80&demo=${demo}&period=${period}`
      ),
  });

  const { data: ctx, isLoading: ctxLoading, error: ctxError, refetch: refetchCtx } = useQuery({
    queryKey: ["company-context", companyId, role],
    enabled: Boolean(companyId),
    queryFn: () =>
      api<CompanyContextResponse>(
        `/api/v2/companies/${encodeURIComponent(companyId)}/context?role=${role}`
      ),
  });

  const { data: forecasts } = useQuery({
    queryKey: ["forecasts", companyId],
    enabled: Boolean(companyId),
    queryFn: () => api<ForecastsResponse>(`/api/v2/forecasts?company_id=${encodeURIComponent(companyId)}`),
  });

  useEffect(() => {
    if (feed) {
      checkNewRisks(feed);
    }
  }, [feed, checkNewRisks]);

  if (feedError || ctxError) {
    return <div className="state state--error" role="alert">
      <h2>Не удалось загрузить бриф</h2>
      <p>{(feedError || ctxError)?.message}</p>
      <button type="button" className="btn" onClick={() => { void refetchFeed(); void refetchCtx(); }}>Повторить</button>
    </div>;
  }

  if (feedLoading || ctxLoading || !feed || !ctx) {
    return (
      <div>
        <div className="skeleton-row skeleton-row--s" />
        <div className="skeleton-row skeleton-row--l" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );
  }

  const c = ctx.company;
  const p = ctx.payments;
  const items = feed.items.filter((x) => x.relevance >= WEAK_RELEVANCE);
  const top = items[0];

  return (
    <div>
      <BusinessBrief key={`${companyId}:${role}`} company={c} role={role}
        roleLabel={ctx.role_label || role} items={feed.brief_signals || []}
        newsAsOf={newsAsOf} period={period} onPeriodChange={setPeriod}
        revisions={(forecasts?.changed || []).filter((revision) => revision.date && !revision.stale)} />
      <div className="actions actions--scroll">
        <a className="act" href="#/radar">
          <Radar size={16} aria-hidden="true" /> Бизнес-радар
        </a>
        <button
          className="act"
          id="homeBrief"
          type="button"
          onClick={() => {
            setAutoBrief(true);
            navigate("/radar");
          }}
        >
          <FileText size={16} aria-hidden="true" /> Сводка за{" "}
          {BRIEF_LABEL[period] || BRIEF_LABEL.month}
        </button>
        <a className="act" href="#/search">Поиск по новостям и аналитике</a>
        <a className="act" href="#/digest">Дайджест</a>
        <a className="act" href="#/history">
          <Download size={16} aria-hidden="true" /> Отчёты в PDF
        </a>
      </div>

      <section className="hero">
        <div className="hero__card">
          <div className="hero__kicker">
            Выручка компании
            {c.group?.size > 1
              ? `, в группе ${c.group.size} ${plural(
                  c.group.size,
                  "юрлицо",
                  "юрлица",
                  "юрлиц"
                )}`
              : ""}
          </div>
          <div className="hero__big">{c.revenue_fmt}</div>
          {c.group?.size > 1 ? (
            <div className="hero__sub">
              ↳ {c.group.revenue_fmt} суммарно по группе
            </div>
          ) : (
            <div className="hero__sub">{short(c.okved, 70)}</div>
          )}
          <div className="hero__tiles">
            <div className="hero__tile">
              <div>
                <b>{p.incoming_fmt}</b>
                <small>
                  Поступления, {p.unique_payers}{" "}
                  {plural(
                    p.unique_payers,
                    "плательщик",
                    "плательщика",
                    "плательщиков"
                  )}
                </small>
              </div>
            </div>
            <div className="hero__tile">
              <div>
                <b>{p.outgoing_fmt}</b>
                <small>
                  Платежи, {p.unique_beneficiaries}{" "}
                  {plural(
                    p.unique_beneficiaries,
                    "получатель",
                    "получателя",
                    "получателей"
                  )}
                </small>
              </div>
            </div>
          </div>
        </div>

        <TodoAttentionCard items={items} risk={feed.risk} asLinks />

        <div className="hero__card promo">
          <span className="badge-new promo__tag">Новое</span>
          <div>
            <h3>Бизнес-радар</h3>
            <p>
              {top
                ? `Главное за ${PERIOD_GEN[period]}: ${short(
                    top.event.title,
                    90
                  )}`
                : "AI отбирает новости, важные именно для вашей компании, и объясняет последствия."}
            </p>
          </div>
          <a className="btn btn--small" href="#/radar">
            Открыть радар
          </a>
        </div>
      </section>

      <div className="tabs">
        <div className="tabs__list">
          <button className="tab is-on" type="button">
            Сводка
          </button>
          <a
            className="tab"
            href="#/radar"
            style={{ textDecoration: "none" }}
          >
            Вся лента{items.length ? <sup>{items.length}</sup> : null}
          </a>
        </div>
      </div>

      <div className="board">
        <section className="w">
          <div className="w__head">
            <h3>Главные события за {PERIOD_GEN[period]}</h3>
            <a href="#/radar" aria-label="Вся лента">
              ›
            </a>
          </div>
          {items.length > 0 ? (
            <ul className="w__list">
              {items.slice(0, 5).map((x) => (
                <li key={x.event.id}>
                  <a className="w__title" href={`#/event/${x.event.id}`}>
                    {unent(x.event.title)}
                  </a>
                  <div className="w__meta">
                    <span>
                      {x.event.is_synthetic
                        ? "Демо"
                        : x.event.source_tag || ""},
                      {fmtDate(x.event.published)}
                    </span>
                    <span>
                      <ImpactTag impact={x.impact} />
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="state">
              <h3>За {PERIOD_GEN[period]} значимых событий нет</h3>
              <p>Расширьте период, чтобы увидеть более ранние события.</p>
              <button
                className="btn"
                type="button"
                onClick={() => setPeriod("month")}
              >
                Показать за месяц
              </button>
            </div>
          )}
        </section>

        <aside className="widgets">
          <RiskGauge risk={feed.risk} />
          <SectorBenchmarkWidget companyId={companyId} />
          <UpcomingDatesWidget />
          <BankStoriesWidget ctx={ctx} />
        </aside>
      </div>
    </div>
  );
};
