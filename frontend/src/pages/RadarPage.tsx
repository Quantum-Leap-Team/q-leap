import { getRadarFeedView } from "../features/radar/getRadarFeedView";
import { usePeriodBrief } from "../features/radar/usePeriodBrief";
import { useCompanyContext } from "../api/companyContext";
import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, FileText, Search } from "lucide-react";
import { api } from "../api/client";
import type {
  EventCard,
  FeedResponse,
  ScoredEventItem,
  StatusResponse,
} from "../types/api";
import {
  BRIEF_LABEL,
  fmtDate,
  IMPACT,
  PERIOD_GEN,
  unent,
  WEAK_RELEVANCE,
} from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import { RiskGauge } from "../components/Widgets/RiskGauge";
import { BankStoriesWidget } from "../components/Widgets/BankStoriesWidget";
import { PeriodBriefPanel } from "../components/Widgets/PeriodBriefPanel";
import { RadarOptions } from "../features/radar/RadarOptions";
import { RadarSummary } from "../features/radar/RadarSummary";
import { EvaluateNewsForm } from "../features/radar/EvaluateNewsForm";
import { RadarFilters } from "../features/radar/RadarFilters";
import { RadarWeakFeed } from "../features/radar/RadarWeakFeed";
import { RadarPreview } from "../features/radar/RadarPreview";
import { RadarEventCard } from "../features/radar/RadarEventCard";
import { RadarSetup } from "../features/radar/RadarSetup";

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
  const seenPrev = useAppStore((s) => s.seenPrev);
  const savedEvents = useAppStore((s) => s.savedEvents);
  const toggleSaved = useAppStore((s) => s.toggleSaved);
  const isSaved = useAppStore((s) => s.isSaved);
  const getHidden = useAppStore((s) => s.getHidden);
  const resetHidden = useAppStore((s) => s.resetHidden);
  const applyHidden = useAppStore((s) => s.applyHidden);
  const hiddenRevision = useAppStore((s) => s.hiddenRevision);
  const status = useAppStore((s) => s.status);
  const setStatus = useAppStore((s) => s.setStatus);
  const checkNewRisks = useAppStore((s) => s.checkNewRisks);
  const openDrawer = useAppStore((s) => s.openDrawer);
  const deliveryPrefs = useAppStore((s) => s.deliveryPrefs);
  const showToast = useAppStore((s) => s.showToast);
  const setQuickScore = useAppStore((s) => s.setQuickScore);

  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [openFilterMenu, setOpenFilterMenu] = useState<
    "category" | "period" | null
  >(null);
  const [expandedStories, setExpandedStories] = useState<
    Record<string, boolean>
  >({});
  const [ownText, setOwnText] = useState("");
  const [ownSubmitting, setOwnSubmitting] = useState(false);
  const [ownResult, setOwnResult] = useState("");
  const [refreshingNews, setRefreshingNews] = useState(false);
  const [includeWeak, setIncludeWeak] = useState(false);
  const [weakShown, setWeakShown] = useState(20);
  const [revisionsOpen, setRevisionsOpen] = useState(false);

  const prefetchedKeys = useRef<Set<string>>(new Set());
  const splitRef = useRef<HTMLDivElement | null>(null);
  const briefRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const filterBarRef = useRef<HTMLDivElement | null>(null);
  const weakSectionRef = useRef<HTMLDivElement | null>(null);
  const wasWeakOpen = useRef(false);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (
        moreMenuRef.current &&
        !moreMenuRef.current.contains(e.target as Node)
      ) {
        setMoreMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreMenuOpen(false);
    };
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [moreMenuOpen]);

  useEffect(() => {
    if (!openFilterMenu) return;
    const onDocClick = (e: MouseEvent) => {
      if (
        filterBarRef.current &&
        !filterBarRef.current.contains(e.target as Node)
      ) {
        setOpenFilterMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenFilterMenu(null);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [openFilterMenu]);

  useEffect(() => {
    if (!previewEventId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewEventId(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [previewEventId, setPreviewEventId]);

  const { data: feed, isLoading: feedLoading } = useQuery({
    queryKey: ["feed", companyId, role, demo, period, includeWeak],
    enabled: Boolean(companyId),
    // LLM-заголовки догенерируются в фоне: добираем ленту, когда они готовы
    refetchInterval: (query) =>
      query.state.data?.selection?.headlines_pending ? 10000 : false,
    queryFn: () =>
      api<FeedResponse>(
        `/api/v2/feed?company_id=${encodeURIComponent(
          companyId
        )}&role=${role}&limit=80&demo=${demo}&period=${period}&include_weak=${includeWeak}&weak_limit=100`
      ),
  });

  const { data: forecastsData } = useQuery({
    queryKey: ["forecasts-revisions", companyId],
    enabled: Boolean(companyId),
    queryFn: () =>
      api<{
        changed?: Array<{
          topic: string;
          title: string;
          date?: string;
          quote: string;
        }>;
      }>(`/api/v2/forecasts?company_id=${encodeURIComponent(companyId)}`),
  });

  const { data: ctx, isLoading: ctxLoading } = useCompanyContext(companyId, role);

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

  // Смена периода/компании или повторное включение фона — секция слабых с нуля
  useEffect(() => {
    setWeakShown(20);
  }, [period, companyId, includeWeak]);

  // Плавный переход к секции слабого фона после включения «Показать отсеянные»:
  // срабатывает, когда данные с include_weak уже пришли и секция смонтирована
  useEffect(() => {
    if (includeWeak && !wasWeakOpen.current && weakSectionRef.current) {
      wasWeakOpen.current = true;
      weakSectionRef.current.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    } else if (!includeWeak) {
      wasWeakOpen.current = false;
    }
  }, [includeWeak, feed]);

  const { activeBrief, briefLoading, briefError, runBrief } = usePeriodBrief(companyId, role, period, demo);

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
  // Основная лента — только значимые события (>= WEAK_RELEVANCE): счётчики, hero
  // и категории не «разбавляются» слабым фоном. Слабые события (< 20/100) при
  // includeWeak сервер возвращает отдельным списком weak_items (weak_limit не
  // делит лимит основной ленты) — поэтому кнопка «Показать отсеянные» даёт видимый
  // эффект даже когда значимых событий больше лимита выдачи.
  const all = applyHidden(feed.items, companyId);
  const weakItems = includeWeak
    ? applyHidden(feed.weak_items || [], companyId)
    : [];
  const weakFilteredCount =
    feed.selection?.filtered_weak ?? feed.summary?.weak ?? 0;
  const weakTotal =
    feed.selection?.weak_total ?? feed.selection?.filtered_weak ?? 0;
  const weakReturned =
    feed.selection?.weak_returned ?? (includeWeak ? weakItems.length : 0);
  const bankRevisions = forecastsData?.changed || [];

  const lead = all[0];
  const asOf = status?.news_as_of;
  const lastAt = status?.news_refresh?.last_at;
  const hiddenCount = Object.keys(getHidden(companyId).events).length;

  const { isNew, categories, q, filteredItems, shownItems, weakFilteredItems, weakShownItems, previewItem } =
    getRadarFeedView({ all, weakItems, savedEvents, seenPrev, filter, search, shown, weakShown, previewEventId });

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
      setOwnResult(IMPACT[r.score.impact] || "Оценено");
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
    const titleLink = target.closest("a.item__title");
    if (titleLink) {
      // заголовок теперь ведёт туда же, куда и вся карточка (превью/разбор);
      // модификаторы и средняя кнопка — открываем ссылку средствами браузера
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
    } else if (target.closest("a, button")) {
      return;
    }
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

      <div className="actions actions--bar">
        <button
          className="act act--primary"
          id="briefBtn"
          type="button"
          disabled={briefLoading}
          onClick={() => runBrief(false)}
        >
          <FileText size={16} aria-hidden="true" />
          <span>Сводка за {BRIEF_LABEL[period] || BRIEF_LABEL.month}</span>
        </button>

        <button
          className="act"
          id="ownToggle"
          type="button"
          aria-expanded={ownOpen}
          onClick={() => setOwnOpen(!ownOpen)}
        >
          <Search size={16} aria-hidden="true" />
          <span className="act__lbl-full">Проверить свою новость</span>
          <span className="act__lbl-short">Своя новость</span>
        </button>

        <RadarOptions
          moreMenuRef={moreMenuRef}
          moreMenuOpen={moreMenuOpen}
          setMoreMenuOpen={setMoreMenuOpen}
          refreshingNews={refreshingNews}
          handleRefreshNews={handleRefreshNews}
          lastAt={lastAt}
          openDrawer={openDrawer}
          companyId={companyId}
          c={c}
          deliveryPrefs={deliveryPrefs}
          ctx={ctx}
          feed={feed}
          hiddenCount={hiddenCount}
          resetHidden={resetHidden}
          showToast={showToast}
          setDemo={setDemo}
          demo={demo}
        />
      </div>

      <RadarSummary
        c={c}
        period={period}
        all={all}
        feed={feed}
        ctx={ctx}
        lead={lead}
        splitRef={splitRef}
        briefLoading={briefLoading}
        runBrief={runBrief}
        briefRef={briefRef}
      />

      {<EvaluateNewsForm
        ownOpen={ownOpen}
        ownText={ownText}
        setOwnText={setOwnText}
        ownResult={ownResult}
        ownSubmitting={ownSubmitting}
        handleEvaluateOwnNews={handleEvaluateOwnNews}
      />}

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

      <RadarFilters
        filterBarRef={filterBarRef}
        search={search}
        setSearch={setSearch}
        categories={categories}
        filter={filter}
        openFilterMenu={openFilterMenu}
        setOpenFilterMenu={setOpenFilterMenu}
        setFilter={setFilter}
        period={period}
        feed={feed}
        setPeriod={setPeriod}
      />

      <div className="board" id="split" ref={splitRef}>
        <div id="feedBox">
          {bankRevisions.length > 0 && (
            <div className="radar-revs">
              <button
                type="button"
                className="radar-revs__head"
                aria-expanded={revisionsOpen}
                onClick={() => setRevisionsOpen((v) => !v)}
              >
                <span className="radar-revs__badge">ЦМИ Альфа-Банка</span>
                <span className="radar-revs__title">
                  Банк пересмотрел прогнозы по темам вашей компании (
                  {bankRevisions.length})
                </span>
                <ChevronDown
                  size={15}
                  className={`radar-revs__chev ${
                    revisionsOpen ? "is-open" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>
              {revisionsOpen && (
                <div className="radar-revs__list">
                  {bankRevisions.map((rev, idx) => (
                    <div key={idx} className="radar-revs__item">
                      <div className="radar-revs__meta">
                        <b>{rev.topic}</b>
                        <span className="muted">
                          {unent(rev.title)}
                          {rev.date ? `, ${rev.date}` : ""}
                        </span>
                      </div>
                      <p className="radar-revs__quote">«{unent(rev.quote)}»</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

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
                {shownItems.map((item) => {
                  const eventId = item.event.id;
                  return (
                    <RadarEventCard
                      key={eventId}
                      item={item}
                      selected={previewEventId === eventId}
                      isNew={isNew(item)}
                      storyExpanded={Boolean(expandedStories[eventId])}
                      onToggleStory={() => setExpandedStories((previous) => ({
                        ...previous,
                        [eventId]: !previous[eventId],
                      }))}
                      onSelect={handleCardClick}
                    />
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

              {<RadarWeakFeed
                includeWeak={includeWeak}
                weakSectionRef={weakSectionRef}
                weakFilteredItems={weakFilteredItems}
                weakTotal={weakTotal}
                weakReturned={weakReturned}
                q={q}
                weakShownItems={weakShownItems}
                handleCardClick={handleCardClick}
                setWeakShown={setWeakShown}
              />}

              {(weakFilteredCount > 0 || includeWeak) && (
                <div className="radar-weak-bar">
                  <span>
                    {includeWeak
                      ? "Показана полная лента, включая слабый информационный фон"
                      : `Отсеяно фоновых новостей со слабой связью с бизнесом: ${weakFilteredCount}`}
                  </span>
                  <button
                    type="button"
                    className="btn btn--ghost btn--small"
                    onClick={() => setIncludeWeak((v) => !v)}
                  >
                    {includeWeak
                      ? "Скрыть слабый фон"
                      : `Показать отсеянные (${weakFilteredCount})`}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <aside className="widgets" id="sideBox">
          {previewItem ? (
            <RadarPreview
              key={previewItem.event.id}
              previewItem={previewItem}
              setPreviewEventId={setPreviewEventId}
              toggleSaved={toggleSaved}
              isSaved={isSaved}
            />
          ) : (
            <>
              <RiskGauge risk={feed.risk} />

              <RadarSetup
                openDrawer={openDrawer}
                companyId={companyId}
                c={c}
                deliveryPrefs={deliveryPrefs}
              />

              <BankStoriesWidget ctx={ctx} />
            </>
          )}
        </aside>
      </div>
    </div>
  );
};
