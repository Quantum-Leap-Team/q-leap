import { AudioBriefing } from "../features/decision/AudioBriefing";
import { selectCalendarFocus } from "../features/calendar/calendarDates";
import { calItemKey, loadHiddenMap } from "../features/calendar/hiddenCalendarItems";
import { getRadarFeedView } from "../features/radar/getRadarFeedView";
import { useCompanyContext } from "../api/companyContext";
import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import type {
  EventCard,
  FeedResponse,
  ScoredEventItem,
  StatusResponse,
} from "../types/api";
import {
  fmtDate,
  IMPACT,
  PERIOD_GEN,
  WEAK_RELEVANCE,
} from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import { BankStoriesWidget } from "../components/Widgets/BankStoriesWidget";
import { RiskGauge } from "../components/Widgets/RiskGauge";
import { companyInfoDrawerState } from "../features/radar/companyInfoDrawerState";
import { RadarOptions } from "../features/radar/RadarOptions";
import { fetchCalendar } from "../api/calendar";
import { HomePriorities } from "../components/Widgets/HomePriorities";
import { briefStartPath } from "../features/brief/usePeriodBrief";
import styles from "./RadarPage.module.css";
import { EvaluateNewsForm } from "../features/radar/EvaluateNewsForm";
import { RadarFilters } from "../features/radar/RadarFilters";
import { RadarPreview } from "../features/radar/RadarPreview";
import { RadarEventCard } from "../features/radar/RadarEventCard";

export const RadarPage: React.FC = () => {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const requestedEvent = params.get("ask");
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

  useEffect(() => {
    if (!requestedEvent) return;
    setPreviewEventId(requestedEvent);
    setFilter("all");
    setSearch("");
    setShown(80);
    setParams({}, { replace: true });
  }, [requestedEvent, setFilter, setSearch, setShown, setParams, setPreviewEventId]);

  const prefetchedKeys = useRef<Set<string>>(new Set());
  const splitRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const filterBarRef = useRef<HTMLDivElement | null>(null);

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

  const { data: feed, isLoading: feedLoading } = useQuery<FeedResponse>({
    queryKey: ["feed", companyId, role, demo, period],
    enabled: Boolean(companyId),
    // LLM-заголовки догенерируются в фоне: добираем ленту, когда они готовы
    refetchInterval: (query) =>
      query.state.data?.selection?.headlines_pending || query.state.data?.selection?.rerank_pending ? 1000 : false,
    queryFn: ({ signal }) =>
      api<FeedResponse>(
        `/api/v2/feed?company_id=${encodeURIComponent(
          companyId
        )}&role=${role}&limit=80&demo=${demo}&period=${period}`, { signal }
      ),
  });

  const { data: ctx, isLoading: ctxLoading } = useCompanyContext(companyId, role);
  const calendar = useQuery({
    queryKey: ["calendar-widget", companyId, demo],
    enabled: Boolean(companyId),
    queryFn: () => fetchCalendar(companyId, 90, demo),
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

  const hiddenCalendar = new Set(loadHiddenMap()[companyId] || []);
  const dates = calendar.data?.items.filter((item) => !hiddenCalendar.has(calItemKey(item))) ?? [];
  const nearest = calendar.data && (selectCalendarFocus(dates, calendar.data.today).next
    || dates.find((item) => item.kind === "cbr" && item.date >= calendar.data.today));
  const briefingStep = nearest?.kind === "cbr" ? "Сверить планы заимствований перед заседанием ЦБ."
    : nearest?.kind === "norm" ? "Проверить применимость ближайшего требования." : nearest?.title;
  const c = ctx.company;
  // Re-evaluate when hiddenRevision changes
  void hiddenRevision;
  const all = applyHidden(feed.items, companyId);
  const asOf = status?.news_as_of;
  const lastAt = status?.news_refresh?.last_at;
  const hiddenCount = Object.keys(getHidden(companyId).events).length;

  const { isNew, categories, q, filteredItems, shownItems, previewItem } =
    getRadarFeedView({ all, savedEvents, seenPrev, filter, search, shown, previewEventId });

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
      <HomePriorities
        items={all}
        period={period}
        company={c}
        onOpenCompany={() => openDrawer(companyInfoDrawerState(ctx, feed, lastAt))}
        calendar={calendar.data}
        calendarLoading={calendar.isPending}
        calendarFailed={calendar.isError && !calendar.data}
        onOpenCategory={(category) => {
          setSearch("");
          setPreviewEventId(null);
          setFilter(category);
          filterBarRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        }}
        onRunBrief={() => navigate(briefStartPath({ company_id: companyId, role, demo, period }))}
      />

      <AudioBriefing
        key={`${companyId}:${period}`}
        scope={`Главное для компании ${c.demo_label || c.okved || c.id}`}
        nextStep={briefingStep}
        onOpenTextBrief={() => navigate(briefStartPath({ company_id: companyId, role, demo, period }))}
        entries={all.filter((item) => !item._lowered).slice(0, 3).map((item) => ({
          event: item.event, title: item.event.title, impact: item.impact,
          effect: item.business_signal?.effect, action: item.risk_explanation?.check,
        }))}
      />

      <header className={styles.feedHeader}>
        <div style={{ display: "flex", alignItems: "baseline", gap: "10px", flexWrap: "wrap" }}>
          <h2 className={styles.feedTitle}>Лента событий</h2>
          {asOf && <span className="muted small">Архив на {fmtDate(asOf)}</span>}
        </div>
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
          hiddenCount={hiddenCount}
          resetHidden={resetHidden}
          showToast={showToast}
          setDemo={setDemo}
          demo={demo}
          onToggleOwn={() => setOwnOpen(!ownOpen)}
        />
      </header>

      {<EvaluateNewsForm
        ownOpen={ownOpen}
        ownText={ownText}
        setOwnText={setOwnText}
        ownResult={ownResult}
        ownSubmitting={ownSubmitting}
        handleEvaluateOwnNews={handleEvaluateOwnNews}
      />}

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
                      key={`${companyId}:${role}:${eventId}`}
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

            </>
          )}
        </div>

        <aside
          className={previewItem ? "widgets" : `widgets ${styles.feedWidgets}`}
          id="sideBox"
          aria-label={previewItem ? "Разбор события" : "Риск и аналитика банка"}
        >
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
              <BankStoriesWidget ctx={ctx} />
            </>
          )}
        </aside>
      </div>
    </div>
  );
};
