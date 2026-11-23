import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Play, RefreshCw, Search, Star, X } from "lucide-react";
import { api, track } from "../api/client";
import type {
  CompanyContextResponse,
  EventCard,
  FeedResponse,
  PeriodBriefResponse,
  ScoredEventItem,
  StatusResponse,
} from "../types/api";
import {
  BRIEF_LABEL,
  fmtDate,
  IMPACT,
  PERIOD_GEN,
  PERIOD_LABEL,
  plural,
  safeUrl,
  short,
  unent,
  WEAK_RELEVANCE,
  whyLine,
} from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import {
  EffectiveDateTag,
  ImpactTag,
  ModelImportanceChip,
  ScoreBadge,
  TrustTag,
} from "../components/Widgets/Badges";
import { RiskGauge } from "../components/Widgets/RiskGauge";
import {
  BankStoriesWidget,
  PeriodBriefPanel,
  TodoAttentionCard,
} from "../components/Widgets/DashboardWidgets";

const MODEL_LEVEL: Record<string, string> = {
  high: "высокая",
  medium: "средняя",
  low: "низкая",
};

export const RadarPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const companyId = useAppStore((s) => s.companyId);
  const role = useAppStore((s) => s.role);
  const period = useAppStore((s) => s.period);
  const setPeriod = useAppStore((s) => s.setPeriod);
  const filter = useAppStore((s) => s.filter);
  const setFilter = useAppStore((s) => s.setFilter);
  const demo = useAppStore((s) => s.demo);
  const setDemo = useAppStore((s) => s.setDemo);
  const search = useAppStore((s) => s.search);
  const setSearch = useAppStore((s) => s.setSearch);
  const shown = useAppStore((s) => s.shown);
  const setShown = useAppStore((s) => s.setShown);
  const previewEventId = useAppStore((s) => s.previewEventId);
  const setPreviewEventId = useAppStore((s) => s.setPreviewEventId);
  const ownOpen = useAppStore((s) => s.ownOpen);
  const setOwnOpen = useAppStore((s) => s.setOwnOpen);
  const autoBrief = useAppStore((s) => s.autoBrief);
  const setAutoBrief = useAppStore((s) => s.setAutoBrief);
  const cachedBrief = useAppStore((s) => s.cachedBrief);
  const setCachedBrief = useAppStore((s) => s.setCachedBrief);
  const seenPrev = useAppStore((s) => s.seenPrev);
  const savedEvents = useAppStore((s) => s.savedEvents);
  const toggleSaved = useAppStore((s) => s.toggleSaved);
  const isSaved = useAppStore((s) => s.isSaved);
  const getHidden = useAppStore((s) => s.getHidden);
  const hideEvent = useAppStore((s) => s.hideEvent);
  const unhideEvent = useAppStore((s) => s.unhideEvent);
  const resetHidden = useAppStore((s) => s.resetHidden);
  const applyHidden = useAppStore((s) => s.applyHidden);
  const hiddenRevision = useAppStore((s) => s.hiddenRevision);
  const status = useAppStore((s) => s.status);
  const setStatus = useAppStore((s) => s.setStatus);
  const checkNewRisks = useAppStore((s) => s.checkNewRisks);
  const openDrawer = useAppStore((s) => s.openDrawer);
  const showToast = useAppStore((s) => s.showToast);
  const addNote = useAppStore((s) => s.addNote);
  const setQuickScore = useAppStore((s) => s.setQuickScore);

  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [ownText, setOwnText] = useState("");
  const [ownSubmitting, setOwnSubmitting] = useState(false);
  const [ownResult, setOwnResult] = useState("");
  const [refreshingNews, setRefreshingNews] = useState(false);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState("");

  const prefetchedKeys = useRef<Set<string>>(new Set());
  const splitRef = useRef<HTMLDivElement | null>(null);
  const briefRef = useRef<HTMLDivElement | null>(null);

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

  const { data: ctx, isLoading: ctxLoading } = useQuery({
    queryKey: ["company-context", companyId, role],
    enabled: Boolean(companyId),
    queryFn: () =>
      api<CompanyContextResponse>(
        `/api/v2/companies/${encodeURIComponent(companyId)}/context?role=${role}`
      ),
  });

  useEffect(() => {
    if (feed) {
      checkNewRisks(feed);
    }
  }, [feed, checkNewRisks]);

  // Background top-2 insight prefetch when LLM is available
  useEffect(() => {
    if (!feed || !status?.llm?.available) return;
    const all = applyHidden(
      feed.items.filter((x) => x.relevance >= WEAK_RELEVANCE)
    );
    const pfKey = `${companyId}:${period}`;
    if (!prefetchedKeys.current.has(pfKey) && all.length > 0) {
      prefetchedKeys.current.add(pfKey);
      api("/api/v2/insights/prefetch", {
        method: "POST",
        body: {
          company_id: companyId,
          role,
          event_ids: all.slice(0, 2).map((x) => x.event.id),
        },
      }).catch(() => {});
    }
  }, [feed, status, companyId, period, role, applyHidden]);

  const briefKey = `${companyId}:${period}:${demo}`;
  const activeBrief =
    cachedBrief && cachedBrief.key === briefKey ? cachedBrief.data : null;

  // Poll draft period brief in background
  useEffect(() => {
    if (!activeBrief || activeBrief.status !== "draft") return;
    const timer = setTimeout(async () => {
      try {
        const d = await api<PeriodBriefResponse>(
          `/api/v2/briefs/${encodeURIComponent(activeBrief.id)}`
        );
        if (d && d.status !== "draft") {
          setCachedBrief({ key: briefKey, data: d });
          showToast(
            d.mode === "llm" ? "Сводка уточнена AI" : "Сводка готова"
          );
          addNote(
            `Сводка за ${PERIOD_GEN[d.period] || "период"}: ${short(
              d.headline || "",
              90
            )}`,
            `#/brief/${d.id}`
          );
        }
      } catch {
        // retry on next tick
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [activeBrief, briefKey, setCachedBrief, showToast, addNote]);

  const runBrief = async (refresh = false) => {
    setBriefLoading(true);
    setBriefError("");
    try {
      const data = await api<PeriodBriefResponse>("/api/v2/period-brief", {
        method: "POST",
        body: {
          company_id: companyId,
          role,
          period,
          demo,
          refresh,
        },
      });
      setCachedBrief({ key: briefKey, data });
    } catch (e) {
      setBriefError((e as Error).message);
    } finally {
      setBriefLoading(false);
    }
  };

  useEffect(() => {
    if (autoBrief && companyId) {
      setAutoBrief(false);
      runBrief(false);
    }
  }, [autoBrief, companyId]);

  if (feedLoading || ctxLoading || !feed || !ctx) {
    return (
      <div>
        <div className="skeleton-row skeleton-row--s" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );
  }

  const c = ctx.company;
  // Re-evaluate when hiddenRevision changes
  void hiddenRevision;
  const all = applyHidden(
    feed.items.filter((x) => x.relevance >= WEAK_RELEVANCE),
    companyId
  );

  const isNew = (x: ScoredEventItem) =>
    Boolean(
      seenPrev &&
        x.event.published &&
        String(x.event.published).slice(0, 19) > seenPrev
    );

  const count = (fn: (x: ScoredEventItem) => boolean) => all.filter(fn).length;
  const nNew = count(isNew);
  const nSaved = Object.keys(savedEvents).length;
  const nBy = (imp: string) =>
    count((x) =>
      imp === "risk"
        ? x.impact === "risk" || x.impact === "mixed"
        : x.impact === imp
    );

  const categories: Array<
    [
      "all" | "risk" | "opportunity" | "watch" | "new" | "saved",
      string,
      number
    ]
  > = [
    ["all", "Все", all.length],
    ["risk", "Риски", nBy("risk")],
    ["opportunity", "Возможности", nBy("opportunity")],
    ["watch", "Под наблюдением", nBy("watch")],
    ...(seenPrev && nNew
      ? ([["new", "Новое", nNew]] as Array<["new", string, number]>)
      : []),
    ["saved", "Избранное", nSaved],
  ];

  const lead = all[0];
  const asOf = status?.news_as_of;
  const lastAt = status?.news_refresh?.last_at;
  const hiddenCount = Object.keys(getHidden(companyId).events).length;

  // Filter items by selected tab & search query
  const q = search.trim().toLowerCase();
  let byCat: ScoredEventItem[];
  if (filter === "saved") {
    byCat = Object.values(savedEvents).sort((a, b) =>
      String(b.saved_at || "").localeCompare(String(a.saved_at || ""))
    );
  } else {
    byCat = all.filter(
      (x) =>
        filter === "all" ||
        (filter === "new"
          ? isNew(x)
          : x.impact === filter || (filter === "risk" && x.impact === "mixed"))
    );
  }
  const filteredItems = q
    ? byCat.filter((x) =>
        `${x.event.title} ${x.event.summary || ""} ${
          x.event.source_tag || ""
        } ${whyLine(x)}`
          .toLowerCase()
          .includes(q)
      )
    : byCat;

  const shownItems = filteredItems.slice(0, shown);
  const previewItem = previewEventId
    ? all.find((x) => x.event.id === previewEventId) ||
      savedEvents[previewEventId] ||
      null
    : null;

  const handleRefreshNews = async () => {
    setRefreshingNews(true);
    try {
      const r = await api<{ fetched: number; real_events: number }>(
        "/api/v2/news/refresh",
        { method: "POST" }
      );
      const st = await api<StatusResponse>("/api/v2/status");
      setStatus(st);
      await queryClient.invalidateQueries({ queryKey: ["feed"] });
      showToast(
        `Загружено новостей: ${r.fetched}. Реальных событий в ленте: ${r.real_events}`
      );
    } catch (e) {
      showToast((e as Error).message, true);
    } finally {
      setRefreshingNews(false);
    }
  };

  const handleEvaluateOwnNews = async () => {
    const text = ownText.trim();
    if (text.length < 10) {
      showToast(
        "Добавьте ссылку или текст новости: минимум одно предложение",
        true
      );
      return;
    }
    setOwnSubmitting(true);
    try {
      const r = await api<{
        event: EventCard;
        score: {
          relevance: number;
          impact: string;
          why?: string;
          reasons?: ScoredEventItem["reasons"];
        };
      }>("/api/v2/events", {
        method: "POST",
        body: { text, company_id: companyId, role },
      });
      setOwnResult(
        `Значимость ${r.score.relevance}/100 · ${IMPACT[r.score.impact]}`
      );
      setQuickScore(r.event.id, {
        ...r.score,
        event: r.event,
      });
      navigate(`/event/${r.event.id}`);
    } catch (e) {
      showToast((e as Error).message, true);
    } finally {
      setOwnSubmitting(false);
    }
  };

  const handleCardClick = (e: React.MouseEvent, eventId: string) => {
    const target = e.target as HTMLElement;
    if (target.closest("a, button")) return;
    if (window.matchMedia("(min-width: 1280px)").matches) {
      setPreviewEventId(eventId);
    } else {
      navigate(`/event/${eventId}`);
    }
  };

  return (
    <div>
      {asOf && (
        <div className="note" role="status">
          Нет связи с источниками новостей — показан собранный архив на{" "}
          {fmtDate(asOf)}. Периоды «час / сутки / неделя / месяц» отсчитываются
          от этой даты.
        </div>
      )}

      <div className="actions">
        <button
          className="act act--primary"
          id="briefBtn"
          type="button"
          disabled={briefLoading}
          onClick={() => runBrief(false)}
        >
          <FileText size={16} aria-hidden="true" /> Сводка за{" "}
          {BRIEF_LABEL[period] || BRIEF_LABEL.month}
        </button>

        <button
          className="act"
          id="ownToggle"
          type="button"
          aria-expanded={ownOpen}
          onClick={() => setOwnOpen(!ownOpen)}
        >
          <Search size={16} aria-hidden="true" /> Проверить свою новость
        </button>

        <button
          className="act"
          id="scenarioBtn"
          type="button"
          onClick={() =>
            openDrawer({
              kind: "scenario",
              title: "Сценарий для эксперта",
            })
          }
        >
          <Play size={15} aria-hidden="true" /> Сценарий для эксперта
        </button>

        <button
          className="act"
          id="refreshNews"
          type="button"
          disabled={refreshingNews}
          onClick={handleRefreshNews}
        >
          <RefreshCw size={15} aria-hidden="true" />{" "}
          {refreshingNews ? "Обновляю…" : "Обновить новости"}
          {lastAt && !refreshingNews && (
            <span className="muted small">
              {" "}
              {String(lastAt).slice(11, 16)}
            </span>
          )}
        </button>

        <div className="menu">
          <button
            className="act act--more"
            id="menuBtn"
            type="button"
            aria-haspopup="true"
            aria-expanded={moreMenuOpen}
            onClick={() => setMoreMenuOpen(!moreMenuOpen)}
          >
            Ещё
          </button>
          {moreMenuOpen && (
            <div className="menu__panel" id="menuPanel">
              <button
                className="menu__item"
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  const facts: Array<[string, string]> = [
                    ["Отрасль", `${c.okved_code} ${c.okved}`],
                    ["Регион", c.region],
                    [
                      "Выручка",
                      `${c.revenue_fmt}${
                        c.group?.size > 1
                          ? `, группа ${c.group.revenue_fmt}`
                          : ""
                      }`,
                    ],
                    [
                      "ВЭД",
                      c.fts_countries?.length
                        ? c.fts_countries.join(", ")
                        : "нет данных ФТС",
                    ],
                    ["Продукты банка", c.products?.join(", ") || "нет"],
                    [
                      "Собственник",
                      (ctx.features || []).some((f) => f.key === "key_owner")
                        ? "банк располагает достоверными данными"
                        : "данные отсутствуют",
                    ],
                  ];
                  openDrawer({
                    kind: "company_info",
                    title: `${c.id} · ${short(c.okved, 80)}`,
                    companyInfo: {
                      companyId: c.id,
                      okved: c.okved,
                      facts,
                      dataQuality: ctx.data_quality || [],
                      sources: feed.sources || [],
                      mergedDuplicates: feed.summary?.merged_duplicates,
                      lastAt,
                    },
                  });
                }}
              >
                О компании и источниках
              </button>
              {hiddenCount > 0 && (
                <button
                  className="menu__item"
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    resetHidden(companyId);
                    showToast("Скрытые новости возвращены");
                  }}
                >
                  Вернуть скрытые новости · {hiddenCount}
                </button>
              )}
              <button
                className="menu__item"
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  setDemo(!demo);
                }}
              >
                {demo ? "Скрыть демо-события" : "Показать демо-события"}
              </button>
            </div>
          )}
        </div>
      </div>

      <section className="hero">
        <div className="hero__card">
          <div className="hero__kicker">
            Бизнес-радар · {c.id} · за {PERIOD_GEN[period]}
          </div>
          <div className="hero__big">
            {all.length} {plural(all.length, "событие", "события", "событий")}
          </div>
          <div className="hero__sub">
            важных для вашей компании
            {feed.summary?.merged_duplicates
              ? ` · повторов объединено: ${feed.summary.merged_duplicates}`
              : ""}
          </div>
          {lead && (
            <div className="hero__top">
              <div className="hero__row">
                <ImpactTag impact={lead.impact} />
                <span>
                  Главное · {lead.event.source_tag || ""} ·{" "}
                  {fmtDate(lead.event.published)}
                </span>
              </div>
              <a
                className="hero__top-title"
                href={`#/event/${lead.event.id}`}
              >
                {short(lead.event.title, 140)}
              </a>
            </div>
          )}
        </div>

        <TodoAttentionCard
          items={all}
          risk={feed.risk}
          asLinks={false}
          onSelectCategory={() => {
            splitRef.current?.scrollIntoView({
              behavior: "smooth",
              block: "start",
            });
          }}
        />

        <div className="hero__card promo">
          <div>
            <h3>Сводка за {BRIEF_LABEL[period] || "период"}</h3>
            <p>
              AI соберёт главное в одну страницу: темы, риски и возможности,
              позицию Альфа-Банка и что сделать. Со ссылками на источники.
            </p>
          </div>
          <button
            className="btn btn--small"
            id="briefBtn2"
            type="button"
            disabled={briefLoading}
            onClick={() => {
              runBrief(false);
              briefRef.current?.scrollIntoView({
                behavior: "smooth",
                block: "start",
              });
            }}
          >
            Собрать сводку
          </button>
        </div>
      </section>

      {ownOpen && (
        <div className="panel check-own" id="ownBox">
          <div className="panel__title">Проверить свою новость</div>
          <p className="small muted" style={{ marginBottom: 10 }}>
            Вставьте ссылку на статью или текст новости: сервис оценит, как она
            касается вашей компании, и подготовит разбор.
          </p>
          <textarea
            id="ownText"
            placeholder="https://… или текст: Правительство вводит пошлину 15% на импорт одежды и обуви из Китая с 1 января…"
            value={ownText}
            onChange={(e) => setOwnText(e.target.value)}
          />
          <div className="check-own__row">
            <span className="small muted">{ownResult}</span>
            <button
              className="btn"
              id="ownBtn"
              type="button"
              disabled={ownSubmitting}
              onClick={handleEvaluateOwnNews}
            >
              {ownSubmitting ? "Оцениваю…" : "Оценить влияние"}
            </button>
          </div>
        </div>
      )}

      <div id="briefBox" ref={briefRef}>
        {briefLoading && (
          <div className="panel brief brief--loading">
            <span className="spinner" /> AI собирает сводку за{" "}
            {PERIOD_GEN[period]}: отбирает события, ищет позицию банка,
            проверяет ссылки…
          </div>
        )}
        {briefError && (
          <div className="state state--error" role="alert">
            <h3>Не удалось собрать сводку</h3>
            <p>{briefError}</p>
            <button
              className="btn"
              type="button"
              onClick={() => runBrief(true)}
            >
              Повторить
            </button>
          </div>
        )}
        {!briefLoading && activeBrief && (
          <PeriodBriefPanel
            brief={activeBrief}
            onRadar
            onRebuild={() => runBrief(true)}
          />
        )}
      </div>

      <div className="tabs">
        <div className="tabs__list" role="tablist">
          {categories.map(([k, label, n]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={filter === k}
              className={`tab ${filter === k ? "is-on" : ""}`}
              onClick={() => setFilter(k)}
            >
              {label}
              <sup>{n}</sup>
            </button>
          ))}
        </div>

        <div className="tabs__tools">
          <div className="seg" role="group" aria-label="Период">
            {(["hour", "day", "week", "month"] as const).map((k) => (
              <button
                key={k}
                type="button"
                className={`seg__btn ${period === k ? "is-on" : ""}`}
                title={`Событий за период: ${feed.period_counts?.[k] ?? 0}`}
                onClick={() => setPeriod(k)}
              >
                {PERIOD_LABEL[k]}
              </button>
            ))}
          </div>
          <input
            className="alfa-input"
            id="feedSearch"
            type="search"
            placeholder="Поиск по событиям"
            aria-label="Поиск по событиям"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="board" id="split" ref={splitRef}>
        <div id="feedBox">
          {filter === "saved" && !filteredItems.length ? (
            <div className="state">
              <h3>Избранное пусто</h3>
              <p>
                Нажмите ☆ на карточке события, чтобы сохранить его здесь.
                Избранное хранится в вашем браузере.
              </p>
            </div>
          ) : !all.length ? (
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
          ) : !filteredItems.length ? (
            q ? (
              <div className="state">
                <h3>Ничего не найдено</h3>
                <p>
                  По запросу «{search.trim()}» событий нет. Попробуйте другое
                  слово.
                </p>
                <button
                  className="btn btn--ghost"
                  type="button"
                  onClick={() => setSearch("")}
                >
                  Сбросить поиск
                </button>
              </div>
            ) : (
              <div className="state">
                <h3>В этой категории событий нет</h3>
                <p>Выберите другую категорию.</p>
                <button
                  className="btn btn--ghost"
                  type="button"
                  onClick={() => setFilter("all")}
                >
                  Показать все
                </button>
              </div>
            )
          ) : (
            <>
              <div className="feed">
                {shownItems.map((x) => {
                  const ev = x.event;
                  const cls = ["risk", "opportunity", "mixed"].includes(
                    x.impact
                  )
                    ? x.impact
                    : "watch";
                  const also = (ev.also_reported_by || []).length;
                  const alsoTitle = also
                    ? `Тот же сюжет: ${Array.from(
                        new Set(
                          (ev.also_reported_by || []).map((a) => a.source_tag)
                        )
                      ).join(", ")}`
                    : undefined;
                  const saved = isSaved(ev.id);

                  return (
                    <article
                      key={ev.id}
                      className={`item item--${cls}${
                        previewEventId === ev.id ? " is-selected" : ""
                      }`}
                      onClick={(e) => handleCardClick(e, ev.id)}
                    >
                      <div className="item__top">
                        <ImpactTag impact={x.impact} />
                        {isNew(x) && <span className="new-dot">Новое</span>}
                        {!ev.is_synthetic && (
                          <>
                            <span title={alsoTitle}>
                              {ev.source_tag || ""}
                              {also ? ` +${also}` : ""}
                            </span>
                            <TrustTag event={ev} />
                          </>
                        )}
                        <span>{fmtDate(ev.published)}</span>
                        <EffectiveDateTag event={ev} />
                        {ev.is_synthetic && (
                          <span
                            className="demo-tag"
                            title="Синтетическое событие для демонстрации"
                          >
                            Демо
                          </span>
                        )}
                        <span className="item__right">
                          <ScoreBadge score={x.relevance} />
                          <button
                            type="button"
                            className={`star${saved ? " is-on" : ""}`}
                            title={
                              saved ? "Убрать из избранного" : "В избранное"
                            }
                            aria-label="В избранное"
                            aria-pressed={saved}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSaved(x);
                            }}
                          >
                            <Star
                              size={16}
                              fill={saved ? "currentColor" : "none"}
                              aria-hidden="true"
                            />
                          </button>
                          <button
                            type="button"
                            className="hide-btn"
                            data-hide={ev.id}
                            title="Не про мой бизнес — скрыть и опустить похожие"
                            aria-label="Скрыть новость"
                            onClick={(e) => {
                              e.stopPropagation();
                              hideEvent(x, companyId);
                              track("hide", { event_id: ev.id });
                              showToast(
                                "Скрыто. Похожие новости опущены ниже в ленте",
                                false,
                                {
                                  label: "Вернуть",
                                  onClick: () => unhideEvent(ev.id, companyId),
                                }
                              );
                            }}
                          >
                            <X size={16} aria-hidden="true" />
                          </button>
                        </span>
                      </div>

                      {x._lowered && (
                        <div className="lowered">
                          ▼ Ниже в ленте: вы скрыли похожие новости (
                          {x._lowered})
                        </div>
                      )}

                      <a className="item__title" href={`#/event/${ev.id}`}>
                        {unent(ev.title)}
                      </a>
                      <div className="item__why">{whyLine(x)}</div>

                      <div className="item__foot">
                        <div className="chips">
                          <ModelImportanceChip
                            modelImportance={x.model_importance}
                          />
                          {(ev.factors || []).slice(0, 3).map((f, idx) => (
                            <span
                              key={idx}
                              className="chip"
                              title={
                                f.by_model
                                  ? "Тема определена моделью"
                                  : undefined
                              }
                            >
                              {f.label}
                            </span>
                          ))}
                        </div>
                        <a
                          className="btn btn--ghost btn--small"
                          href={`#/event/${ev.id}`}
                        >
                          Разобрать
                        </a>
                      </div>
                    </article>
                  );
                })}
              </div>

              {filteredItems.length > shownItems.length && (
                <div className="more">
                  <button
                    className="btn btn--ghost"
                    type="button"
                    onClick={() => setShown(shown + 20)}
                  >
                    Показать ещё{" "}
                    {Math.min(20, filteredItems.length - shownItems.length)} из{" "}
                    {filteredItems.length - shownItems.length}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <aside className="widgets" id="sideBox">
          {previewItem ? (
            <div className="preview">
              <div className="preview__head">
                <ImpactTag impact={previewItem.impact} />
                <ScoreBadge score={previewItem.relevance} />
                <button
                  className="preview__close"
                  type="button"
                  aria-label="Закрыть предпросмотр"
                  onClick={() => setPreviewEventId(null)}
                >
                  ×
                </button>
              </div>
              <h3 className="preview__title">
                {unent(previewItem.event.title)}
              </h3>
              <div className="small muted">
                {previewItem.event.is_synthetic
                  ? "Демо-событие"
                  : previewItem.event.source_tag || ""}{" "}
                · {fmtDate(previewItem.event.published)}
                {previewItem.event.link && (
                  <>
                    {" "}
                    ·{" "}
                    <a
                      href={safeUrl(previewItem.event.link)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      оригинал ↗
                    </a>
                  </>
                )}
              </div>

              <div className="preview__block">
                <div className="preview__label">Почему это про вас</div>
                <p>{whyLine(previewItem)}</p>
              </div>

              {previewItem.event.triage &&
                !previewItem.event.triage.business_relevant && (
                  <div className="preview__block">
                    <div className="preview__label">Проверка моделью</div>
                    <p>
                      Новость не про бизнес
                      {previewItem.event.triage.evidence?.[0]
                        ? `: «${short(
                            previewItem.event.triage.evidence[0],
                            160
                          )}»`
                        : ""}
                    </p>
                  </div>
                )}

              {previewItem.model_importance && (
                <div className="preview__block">
                  <div className="preview__label">
                    Важность по оценке модели —{" "}
                    {MODEL_LEVEL[previewItem.model_importance.level] ||
                      previewItem.model_importance.level}
                  </div>
                  <p>{previewItem.model_importance.reason}</p>
                  <p className="small muted">
                    Новость: «
                    {short(
                      previewItem.model_importance.evidence?.[0]?.quote || "",
                      200
                    )}
                    »
                    <br />
                    Компания: «
                    {short(
                      previewItem.model_importance.evidence?.[1]?.quote || "",
                      200
                    )}
                    »
                  </p>
                </div>
              )}

              {previewItem.event.summary && (
                <div className="preview__block">
                  <div className="preview__label">Суть</div>
                  <p>{short(previewItem.event.summary, 460)}</p>
                </div>
              )}

              {(previewItem.event.factors || []).length > 0 && (
                <div className="chips">
                  {previewItem.event.factors?.slice(0, 5).map((f, idx) => (
                    <span key={idx} className="chip">
                      {f.label}
                    </span>
                  ))}
                </div>
              )}

              <div className="preview__actions">
                <a className="btn" href={`#/event/${previewItem.event.id}`}>
                  Полный разбор
                </a>
                <button
                  className="btn btn--ghost"
                  type="button"
                  onClick={() => toggleSaved(previewItem)}
                >
                  {isSaved(previewItem.event.id)
                    ? "★ В избранном"
                    : "☆ В избранное"}
                </button>
              </div>
            </div>
          ) : (
            <>
              <RiskGauge risk={feed.risk} />
              <BankStoriesWidget ctx={ctx} />
            </>
          )}
        </aside>
      </div>
    </div>
  );
};
