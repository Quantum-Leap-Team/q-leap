import { useCompanyContext } from "../api/companyContext";
import React, { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, FileText, Radar, Sparkles } from "lucide-react";
import { api } from "../api/client";
import type { FeedResponse } from "../types/api";
import {
  BRIEF_LABEL,
  fmtDate,
  newsHeadline,
  PERIOD_GEN,
  plural,
  short,
  unent,
  WEAK_RELEVANCE,
} from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import { ImpactTag } from "../components/Widgets/Badges";
import { RiskGauge } from "../components/Widgets/RiskGauge";
import { BankStoriesWidget } from "../components/Widgets/BankStoriesWidget";
import { SectorBenchmarkWidget } from "../components/Widgets/SectorBenchmarkWidget";
import { TodoAttentionCard } from "../components/Widgets/TodoAttentionCard";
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
  const openChat = useAppStore((s) => s.openChat);

  const { data: feed, isLoading: feedLoading } = useQuery({
    queryKey: ["feed", companyId, role, demo, period],
    enabled: Boolean(companyId),
    queryFn: () =>
      api<FeedResponse>(
        `/api/v2/feed?company_id=${encodeURIComponent(
          companyId
        )}&role=${role}&limit=80&demo=${demo}&period=${period}`
      ),
  });

  const { data: ctx, isLoading: ctxLoading } = useCompanyContext(companyId, role);

  useEffect(() => {
    if (feed) {
      checkNewRisks(feed);
    }
  }, [feed, checkNewRisks]);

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
  // Та же лента, что на радаре: слабые события отфильтрованы, скрытия
  // пользователя применены — счётчики карточки «Требует внимания»
  // совпадают с табами фильтров на радаре (хаб-задача #10).
  const items = applyHidden(
    feed.items.filter((x) => x.relevance >= WEAK_RELEVANCE),
    companyId
  ).sort((a, b) => {
    const rankTier = (x: typeof a) => {
      if (x.impact === "risk" && (x.priority_level === "high" || x.relevance >= 55)) return 4;
      if (x.impact === "risk") return 3;
      if (x.impact === "mixed") return 2;
      if (x.impact === "opportunity") return 1;
      return 0;
    };
    const tierDiff = rankTier(b) - rankTier(a);
    if (tierDiff !== 0) return tierDiff;
    return (b.relevance || 0) - (a.relevance || 0);
  });
  const top = items[0];
  const otherEvents = items.filter((item) => item.event.id !== top?.event.id).slice(0, 5);

  return (
    <div>
      <div className="actions actions--scroll">
        <a className="act" href="#/radar">
          <Radar size={16} aria-hidden="true" /> Бизнес-радар
        </a>
        <button
          className="act"
          type="button"
          onClick={() => openChat()}
        >
          <Sparkles size={16} aria-hidden="true" /> Уточнить у AI
        </button>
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

        <TodoAttentionCard items={items} asLinks />

        <div className="hero__card promo">
          <span className="badge-new promo__tag">Новое</span>
          <div>
            <h3>Бизнес-радар</h3>
            <p>
              {top
                ? `Главный сигнал за ${PERIOD_GEN[period]}: ${short(
                    top.event.title,
                    90
                  )}`
                : "AI отбирает события под профиль компании и объясняет последствия для бизнеса."}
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
          {otherEvents.length > 0 ? (
            <ul className="w__list">
              {otherEvents.map((x) => (
                <li key={x.event.id} className="w__ev-row">
                  <div className="w__head-line">
                    <ImpactTag impact={x.impact} />
                    <a className="w__title" href={`#/event/${x.event.id}`}>
                      {newsHeadline(x)}
                    </a>
                  </div>
                  <div className="w__meta">
                    <span className="w__trigger-sub">
                      {x.event.is_synthetic
                        ? "Демо"
                        : x.event.source_tag || ""}
                      , {fmtDate(x.event.published)}
                    </span>
                    <button
                      type="button"
                      className="w__ai-link"
                      onClick={() =>
                        openChat(
                          `Как новость «${short(unent(x.event.title), 90)}» касается нашей компании и что сделать в первую очередь?`,
                          true
                        )
                      }
                    >
                      <Sparkles size={12} aria-hidden="true" />
                      <span>Уточнить у AI</span>
                    </button>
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
          <UpcomingDatesWidget />
          <RiskGauge risk={feed.risk} />
          <SectorBenchmarkWidget companyId={companyId} />
          <BankStoriesWidget ctx={ctx} />
        </aside>
      </div>
    </div>
  );
};
