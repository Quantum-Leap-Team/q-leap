import { useCompanyContext } from "../api/companyContext";
import React, { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, FileText, Radar } from "lucide-react";
import { api } from "../api/client";
import type { FeedResponse } from "../types/api";
import {
  BRIEF_LABEL,
  fmtDate,
  PERIOD_GEN,
  plural,
  scoredEventHeadline,
  short,
  WEAK_RELEVANCE,
  whyLine,
} from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import { ImpactTag } from "../components/Widgets/Badges";
import { RiskGauge } from "../components/Widgets/RiskGauge";
import { BankStoriesWidget } from "../components/Widgets/BankStoriesWidget";
import { SectorBenchmarkWidget } from "../components/Widgets/SectorBenchmarkWidget";
import { TodoAttentionCard } from "../components/Widgets/TodoAttentionCard";
import { BusinessSignalCard } from "../features/radar/BusinessSignalCard";
import { UpcomingDatesWidget } from "../components/Widgets/UpcomingDatesWidget";

export const HomePage: React.FC = () => {
  const navigate = useNavigate();
  const companyId = useAppStore((s) => s.companyId);
  const role = useAppStore((s) => s.role);
  const period = useAppStore((s) => s.period);
  const setPeriod = useAppStore((s) => s.setPeriod);
  const demo = useAppStore((s) => s.demo);
  const setAutoBrief = useAppStore((s) => s.setAutoBrief);
  const checkNewRisks = useAppStore((s) => s.checkNewRisks);
  const applyHidden = useAppStore((s) => s.applyHidden);
  const hiddenRevision = useAppStore((s) => s.hiddenRevision);

  const feedQuery = useQuery<FeedResponse>({
    queryKey: ["feed", companyId, role, demo, period, false],
    enabled: Boolean(companyId),
    refetchInterval: (query) =>
      query.state.data?.selection?.headlines_pending || query.state.data?.selection?.rerank_pending ? 1000 : false,
    queryFn: ({ signal }) =>
      api<FeedResponse>(
        `/api/v2/feed?company_id=${encodeURIComponent(
          companyId
        )}&role=${role}&limit=80&demo=${demo}&period=${period}&include_weak=false&weak_limit=100`, { signal }
      ),
  });

  const contextQuery = useCompanyContext(companyId, role);
  const { data: ctx } = contextQuery;
  const { data: feed } = feedQuery;
  const companyName = useAppStore((s) => s.me?.companies.find((c) => c.id === companyId)?.demo_label);

  useEffect(() => {
    if (feed) {
      checkNewRisks(feed);
    }
  }, [feed, checkNewRisks]);

  if (contextQuery.isError && !ctx) {
    return (
      <div className="state" role="alert">
        Не удалось загрузить компанию.
        <button type="button" className="btn" onClick={() => void contextQuery.refetch()}>Повторить</button>
      </div>
    );
  }
  if (!ctx) {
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
  void hiddenRevision;
  const items = applyHidden(
    (feed?.items || []).filter((x) => x.relevance >= WEAK_RELEVANCE),
    companyId
  );
  const top = items.find((item) => item.business_signal);
  const otherEvents = c.is_large_business ? items.filter((item) => item !== top) : items;

  return (
    <div>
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

        {c.is_large_business ? (
          <BusinessSignalCard
            company={companyName || c.id}
            item={feedQuery.isError ? undefined : top}
            pending={feedQuery.isPending}
            failed={feedQuery.isError}
            retry={() => void feedQuery.refetch()}
          />
        ) : (c.revenue == null || c.group.revenue == null) && (
          <p className="small muted">Сегмент компании не определён</p>
        )}
      </section>

      {feed && <TodoAttentionCard items={items} asLinks />}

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
          {feedQuery.isPending ? (
            <p role="status" className="small muted">Подбираем новости для вашей компании…</p>
          ) : feedQuery.isError && !feed ? (
            <p role="status">
              Не удалось загрузить новости.{" "}
              <button type="button" className="linklike" onClick={() => void feedQuery.refetch()}>Повторить</button>
            </p>
          ) : otherEvents.length > 0 ? (
            <ul className="w__list">
              {otherEvents.slice(0, 5).map((x) => (
                <li key={x.event.id}>
                  <a className="w__title" href={`#/event/${x.event.id}`}>
                    {scoredEventHeadline(x)}
                  </a>
                  {!x.business_signal && <p className="small muted">{whyLine(x)}</p>}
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
              <h3>{top ? "Других значимых событий нет" : `За ${PERIOD_GEN[period]} значимых событий нет`}</h3>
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
          {feed && <RiskGauge risk={feed.risk} />}
          <SectorBenchmarkWidget companyId={companyId} />
          <UpcomingDatesWidget />
          <BankStoriesWidget ctx={ctx} />
        </aside>
      </div>
    </div>
  );
};
