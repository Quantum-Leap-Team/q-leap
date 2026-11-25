import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Calendar,
  Check,
  ChevronDown,
  Eye,
  FileText,
  Info,
  Layers,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Star,
  X,
} from "lucide-react";
import { api, track } from "../api/client";
import type {
  BankRequestRecord,
  CompanyContextResponse,
  EventCard,
  FeedResponse,
  PeriodBriefResponse,
  ScoredEventItem,
  StatusResponse,
  TaskRecord,
} from "../types/api";
import {
  BRIEF_LABEL,
  fmtDate,
  fmtDay,
  IMPACT,
  OWNER,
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
  const deliveryPrefs = useAppStore((s) => s.deliveryPrefs);
  const showToast = useAppStore((s) => s.showToast);
  const addNote = useAppStore((s) => s.addNote);
  const setQuickScore = useAppStore((s) => s.setQuickScore);
  const tasks = useAppStore((s) => s.tasks);
  const setTasksAndRequests = useAppStore((s) => s.setTasksAndRequests);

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
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState("");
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
  const matchesQuery = (x: ScoredEventItem) =>
    `${x.event.title} ${x.event.summary || ""} ${
      x.event.source_tag || ""
    } ${whyLine(x)}`
      .toLowerCase()
      .includes(q);
  const filteredItems = q ? byCat.filter(matchesQuery) : byCat;

  const shownItems = filteredItems.slice(0, shown);
  // Секция слабого фона применяет тот же поиск, что и основная лента
  const weakFilteredItems = q ? weakItems.filter(matchesQuery) : weakItems;
  const weakShownItems = weakFilteredItems.slice(0, weakShown);
  const previewItem = previewEventId
    ? all.find((x) => x.event.id === previewEventId) ||
      weakItems.find((x) => x.event.id === previewEventId) ||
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
        `Значимость ${r.score.relevance}/100, ${IMPACT[r.score.impact]}`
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

        <div className="menu" ref={moreMenuRef}>
          <button
            className="act act--more act--icon"
            id="menuBtn"
            type="button"
            aria-haspopup="true"
            aria-expanded={moreMenuOpen}
            aria-label="Дополнительные действия"
            title="Дополнительные действия"
            onClick={() => setMoreMenuOpen((v) => !v)}
          >
            <MoreHorizontal size={18} aria-hidden="true" />
          </button>
          {moreMenuOpen && (
            <div className="menu__panel" id="menuPanel" role="menu">
              <button
                className="menu__item"
                id="refreshNews"
                type="button"
                role="menuitem"
                disabled={refreshingNews}
                onClick={() => {
                  setMoreMenuOpen(false);
                  handleRefreshNews();
                }}
              >
                <span className="menu__item-main">
                  <RefreshCw size={15} aria-hidden="true" />
                  {refreshingNews ? "Обновляю новости…" : "Обновить новости"}
                </span>
                {lastAt && !refreshingNews && (
                  <span className="muted small">
                    {String(lastAt).slice(11, 16)}
                  </span>
                )}
              </button>

              <button
                className="menu__item"
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreMenuOpen(false);
                  openDrawer({
                    kind: "profile_refine",
                    title: "Уточнить профиль бизнеса",
                    profileCompanyId: companyId,
                  });
                }}
              >
                <span className="menu__item-main">
                  <SlidersHorizontal size={15} aria-hidden="true" />
                  Уточнить профиль бизнеса
                </span>
                {c.has_user_overrides && (
                  <span className="muted small">уточнено</span>
                )}
              </button>

              <button
                className="menu__item"
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreMenuOpen(false);
                  openDrawer({
                    kind: "delivery",
                    title: "Telegram и почта",
                  });
                }}
              >
                <span className="menu__item-main">
                  <Send size={15} aria-hidden="true" />
                  Telegram и почта (демо)
                </span>
                {(deliveryPrefs.telegramEnabled ||
                  deliveryPrefs.emailEnabled) && (
                  <span className="muted small">{deliveryPrefs.briefTime}</span>
                )}
              </button>

              <button
                className="menu__item"
                type="button"
                role="menuitem"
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
                    title: `${c.id}, ${short(c.okved, 80)}`,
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
                <span className="menu__item-main">
                  <Info size={15} aria-hidden="true" />О компании и источниках
                </span>
              </button>

              {hiddenCount > 0 && (
                <button
                  className="menu__item"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    resetHidden(companyId);
                    showToast("Скрытые новости возвращены");
                  }}
                >
                  <span className="menu__item-main">
                    <RotateCcw size={15} aria-hidden="true" />
                    Вернуть скрытые новости
                  </span>
                  <span className="muted small">{hiddenCount}</span>
                </button>
              )}

              <div className="menu__sep" role="separator" />

              <button
                className="menu__item"
                id="scenarioBtn"
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreMenuOpen(false);
                  openDrawer({
                    kind: "scenario",
                    title: "Сценарий для эксперта",
                  });
                }}
              >
                <span className="menu__item-main">
                  <Play size={15} aria-hidden="true" />
                  Сценарий для эксперта
                </span>
              </button>

              <button
                className="menu__item"
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreMenuOpen(false);
                  setDemo(!demo);
                }}
              >
                <span className="menu__item-main">
                  <Eye size={15} aria-hidden="true" />
                  {demo ? "Скрыть демо-события" : "Показать демо-события"}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      <section className="hero">
        <div className="hero__card">
          <div className="hero__kicker">
            Бизнес-радар, {c.id}, за {PERIOD_GEN[period]}
          </div>
          <div className="hero__big">
            {all.length} {plural(all.length, "событие", "события", "событий")}
          </div>
          <div className="hero__sub">
            важных для вашей компании
            {feed.summary?.merged_duplicates
              ? `, повторов объединено: ${feed.summary.merged_duplicates}`
              : ""}
          </div>
          {ctx.role_label && ctx.role_focus && (
            <div className="hero__role-lens">
              <b>{ctx.role_label}:</b> {ctx.role_focus}
            </div>
          )}
          {lead && (
            <div className="hero__top">
              <div className="hero__row">
                <ImpactTag impact={lead.impact} />
                <span>
                  Главное, {lead.event.source_tag || ""},{" "}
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
          asLinks={false}
          onSelectCategory={() => {
            splitRef.current?.scrollIntoView({
              behavior: "smooth",
              block: "start",
            });
          }}
        />

        <div className="hero__card promo promo--radar">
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

      <div className="radar-bar" ref={filterBarRef}>
        <div className="radar-search">
          <Search
            size={16}
            className="radar-search__ico"
            aria-hidden="true"
          />
          <input
            className="radar-search__input"
            id="feedSearch"
            type="text"
            placeholder="Поиск по событиям, источникам и темам…"
            aria-label="Поиск по событиям"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              className="radar-search__clear"
              aria-label="Очистить поиск"
              onClick={() => setSearch("")}
            >
              <X size={15} aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="radar-bar__controls">
          {(() => {
            const activeCat =
              categories.find(([k]) => k === filter) || categories[0];
            const [activeKey, activeLabel, activeCount] = activeCat;
            const isFiltered = activeKey !== "all";
            const isCatOpen = openFilterMenu === "category";
            return (
              <div className="radar-dd">
                <button
                  type="button"
                  className={`radar-dd__btn ${isFiltered ? "is-active" : ""} ${
                    isCatOpen ? "is-open" : ""
                  }`}
                  aria-haspopup="listbox"
                  aria-expanded={isCatOpen}
                  onClick={() =>
                    setOpenFilterMenu(isCatOpen ? null : "category")
                  }
                >
                  {activeKey === "risk" ? (
                    <span
                      className="radar-dd__dot radar-dd__dot--risk"
                      aria-hidden="true"
                    />
                  ) : activeKey === "opportunity" ? (
                    <span
                      className="radar-dd__dot radar-dd__dot--opp"
                      aria-hidden="true"
                    />
                  ) : activeKey === "saved" ? (
                    <Star size={14} aria-hidden="true" />
                  ) : (
                    <SlidersHorizontal
                      size={14}
                      className="radar-dd__ico"
                      aria-hidden="true"
                    />
                  )}
                  <span className="radar-dd__lbl">
                    {activeKey === "all" ? "Все события" : activeLabel}
                  </span>
                  <span className="radar-dd__cnt">{activeCount}</span>
                  {isFiltered ? (
                    <span
                      role="button"
                      tabIndex={0}
                      className="radar-dd__reset"
                      title="Сбросить фильтр"
                      aria-label="Сбросить фильтр"
                      onClick={(e) => {
                        e.stopPropagation();
                        setFilter("all");
                        setOpenFilterMenu(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          e.stopPropagation();
                          setFilter("all");
                          setOpenFilterMenu(null);
                        }
                      }}
                    >
                      <X size={13} aria-hidden="true" />
                    </span>
                  ) : (
                    <ChevronDown
                      size={14}
                      className="radar-dd__chev"
                      aria-hidden="true"
                    />
                  )}
                </button>

                {isCatOpen && (
                  <div
                    className="radar-dd__menu"
                    role="listbox"
                    aria-label="Категории событий"
                  >
                    <div className="radar-dd__head">Категория</div>
                    {categories.map(([k, label, n]) => {
                      const on = filter === k;
                      return (
                        <button
                          key={k}
                          type="button"
                          role="option"
                          aria-selected={on}
                          className={`radar-dd__item ${on ? "is-on" : ""}`}
                          onClick={() => {
                            setFilter(k);
                            setOpenFilterMenu(null);
                          }}
                        >
                          <span className="radar-dd__item-left">
                            {k === "risk" ? (
                              <span
                                className="radar-dd__dot radar-dd__dot--risk"
                                aria-hidden="true"
                              />
                            ) : k === "opportunity" ? (
                              <span
                                className="radar-dd__dot radar-dd__dot--opp"
                                aria-hidden="true"
                              />
                            ) : k === "saved" ? (
                              <Star size={13} aria-hidden="true" />
                            ) : (
                              <span
                                className="radar-dd__dot radar-dd__dot--muted"
                                aria-hidden="true"
                              />
                            )}
                            <span>{k === "all" ? "Все события" : label}</span>
                          </span>
                          <span className="radar-dd__item-right">
                            <span className="radar-dd__item-cnt">{n}</span>
                            {on && <Check size={14} aria-hidden="true" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {(() => {
            const isPeriodOpen = openFilterMenu === "period";
            const periodNames: Record<
              "hour" | "day" | "week" | "month",
              string
            > = {
              hour: "За час",
              day: "За день",
              week: "За неделю",
              month: "За месяц",
            };
            return (
              <div className="radar-dd">
                <button
                  type="button"
                  className={`radar-dd__btn ${isPeriodOpen ? "is-open" : ""}`}
                  aria-haspopup="listbox"
                  aria-expanded={isPeriodOpen}
                  onClick={() =>
                    setOpenFilterMenu(isPeriodOpen ? null : "period")
                  }
                >
                  <Calendar
                    size={14}
                    className="radar-dd__ico"
                    aria-hidden="true"
                  />
                  <span className="radar-dd__lbl">
                    {periodNames[period] || PERIOD_LABEL[period]}
                  </span>
                  <ChevronDown
                    size={14}
                    className="radar-dd__chev"
                    aria-hidden="true"
                  />
                </button>

                {isPeriodOpen && (
                  <div
                    className="radar-dd__menu radar-dd__menu--right"
                    role="listbox"
                    aria-label="Период"
                  >
                    <div className="radar-dd__head">Период</div>
                    {(["hour", "day", "week", "month"] as const).map((k) => {
                      const on = period === k;
                      const cnt = feed.period_counts?.[k] ?? 0;
                      return (
                        <button
                          key={k}
                          type="button"
                          role="option"
                          aria-selected={on}
                          className={`radar-dd__item ${on ? "is-on" : ""}`}
                          onClick={() => {
                            setPeriod(k);
                            setOpenFilterMenu(null);
                          }}
                        >
                          <span className="radar-dd__item-left">
                            <span>{periodNames[k]}</span>
                          </span>
                          <span className="radar-dd__item-right">
                            <span className="radar-dd__item-cnt">{cnt}</span>
                            {on && <Check size={14} aria-hidden="true" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>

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
                          {x.diversified && (
                            <span
                              className="mmr-pill"
                              title="Карточка поднята выше однотипных новостей для охвата разных факторов риска"
                            >
                              Разные темы
                            </span>
                          )}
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

                      {x.story &&
                        (() => {
                          const otherUpdates = (x.story.updates || []).filter(
                            (u) => u.id !== ev.id
                          );
                          if (!otherUpdates.length) return null;
                          return (
                            <div
                              className="story-box"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                className={`story-box__toggle ${
                                  expandedStories[ev.id] ? "is-open" : ""
                                }`}
                                aria-expanded={Boolean(expandedStories[ev.id])}
                                onClick={() =>
                                  setExpandedStories((prev) => ({
                                    ...prev,
                                    [ev.id]: !prev[ev.id],
                                  }))
                                }
                              >
                                <span className="story-box__badge">
                                  <Layers size={12} aria-hidden="true" />
                                  Живой сюжет
                                </span>
                                <span className="story-box__cnt">
                                  ещё {otherUpdates.length}{" "}
                                  {plural(
                                    otherUpdates.length,
                                    "событие",
                                    "события",
                                    "событий"
                                  )}
                                </span>
                                <span className="story-box__delta">
                                  {short(unent(x.story.delta), 96)}
                                </span>
                                <ChevronDown
                                  size={14}
                                  className="story-box__chev"
                                  aria-hidden="true"
                                />
                              </button>

                              {expandedStories[ev.id] && (
                                <ol className="story-tl">
                                  {otherUpdates.map((u, uIdx) => (
                                    <li
                                      key={u.id}
                                      className={`story-tl__item ${
                                        uIdx === 0 ? "is-latest" : ""
                                      }`}
                                    >
                                      <span
                                        className={`story-tl__dot story-tl__dot--${
                                          u.impact === "risk"
                                            ? "risk"
                                            : u.impact === "opportunity"
                                            ? "opp"
                                            : "watch"
                                        }`}
                                        aria-hidden="true"
                                      />
                                      <div className="story-tl__body">
                                        <div className="story-tl__meta">
                                          <span>{fmtDate(u.published)}</span>
                                          {u.source_tag && (
                                            <span>{u.source_tag}</span>
                                          )}
                                          {uIdx === 0 &&
                                            String(u.published || "") >
                                              String(ev.published || "") && (
                                              <span className="story-tl__new">
                                                Новое
                                              </span>
                                            )}
                                        </div>
                                        <a
                                          className="story-tl__link"
                                          href={`#/event/${u.id}`}
                                        >
                                          {unent(u.title)}
                                        </a>
                                      </div>
                                      <span className="story-tl__score">
                                        {u.relevance}
                                      </span>
                                    </li>
                                  ))}
                                </ol>
                              )}
                            </div>
                          );
                        })()}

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
                        <div className="item__foot-btns">
                          {(() => {
                            const hasTask = tasks.some(
                              (t) =>
                                t.company_id === companyId &&
                                t.event_id === ev.id &&
                                t.status !== "done"
                            );
                            return (
                              <button
                                type="button"
                                className={`btn btn--ghost btn--small item__quick-task ${
                                  hasTask ? "is-done" : ""
                                }`}
                                disabled={hasTask}
                                title={
                                  hasTask
                                    ? "Событие уже в разделе «Мои действия»"
                                    : "Поставить задачу в «Мои действия» в 1 клик"
                                }
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  try {
                                    const r = await api<{
                                      task: TaskRecord;
                                      duplicate?: boolean;
                                    }>("/api/v2/tasks", {
                                      method: "POST",
                                      body: {
                                        company_id: companyId,
                                        text: `Оценить влияние и план действий: ${short(
                                          unent(ev.title),
                                          110
                                        )}`,
                                        owner: OWNER[role] || "",
                                        priority:
                                          x.priority_level === "high"
                                            ? "high"
                                            : "medium",
                                        event_id: ev.id,
                                      },
                                    });
                                    const [tRes, rRes] = await Promise.all([
                                      api<{ tasks: TaskRecord[] }>("/api/v2/tasks"),
                                      api<{ items: BankRequestRecord[] }>(
                                        "/api/v2/requests"
                                      ),
                                    ]);
                                    setTasksAndRequests(tRes.tasks, rRes.items);
                                    queryClient.invalidateQueries({
                                      queryKey: ["tasks-requests"],
                                    });
                                    queryClient.invalidateQueries({
                                      queryKey: ["calendar"],
                                    });
                                    showToast(
                                      r.duplicate
                                        ? "Уже в «Моих действиях»"
                                        : `Добавлено в задачи до ${fmtDay(
                                            r.task.due
                                          )}`,
                                      false,
                                      { label: "Открыть", href: "#/actions" }
                                    );
                                  } catch (err) {
                                    showToast(
                                      `Не удалось добавить: ${
                                        (err as Error).message
                                      }`,
                                      true
                                    );
                                  }
                                }}
                              >
                                {hasTask ? (
                                  <>
                                    <Check size={13} aria-hidden="true" />
                                    <span>В задачах</span>
                                  </>
                                ) : (
                                  <>
                                    <Plus size={13} aria-hidden="true" />
                                    <span>В задачи</span>
                                  </>
                                )}
                              </button>
                            );
                          })()}
                          <a
                            className="btn btn--ghost btn--small"
                            href={`#/event/${ev.id}`}
                          >
                            Разобрать
                          </a>
                        </div>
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

              {includeWeak && (
                <section
                  className="radar-weak-section"
                  id="weakBox"
                  ref={weakSectionRef}
                  aria-label="Слабый информационный фон"
                >
                  <div className="radar-weak-section__head">
                    <span className="radar-weak-section__title">
                      Слабый информационный фон (&lt; 20/100)
                    </span>
                    <span className="radar-weak-section__note">
                      {weakFilteredItems.length > 0
                        ? `${weakFilteredItems.length} ${plural(
                            weakFilteredItems.length,
                            "новость",
                            "новости",
                            "новостей"
                          )} со слабой связью с вашим бизнесом — скоринг ниже порога значимости${
                            weakTotal > weakReturned
                              ? `; показаны первые ${weakReturned} из ${weakTotal}`
                              : ""
                          }`
                        : q
                          ? "По вашему запросу слабых событий нет"
                          : weakTotal > 0
                            ? `Слабые события (${weakTotal}) не попали в выдачу — уточните период`
                            : "Слабых событий за этот период нет"}
                    </span>
                  </div>
                  {weakShownItems.length > 0 && (
                    <>
                      <div className="feed feed--weak">
                        {weakShownItems.map((x) => {
                          const ev = x.event;
                          return (
                            <article
                              key={ev.id}
                              className="item item--watch item--weak"
                              onClick={(e) => handleCardClick(e, ev.id)}
                            >
                              <div className="item__top">
                                <ScoreBadge score={x.relevance} />
                                {!ev.is_synthetic && (
                                  <span>{ev.source_tag || ""}</span>
                                )}
                                <span>{fmtDate(ev.published)}</span>
                                {ev.is_synthetic && (
                                  <span
                                    className="demo-tag"
                                    title="Синтетическое событие для демонстрации"
                                  >
                                    Демо
                                  </span>
                                )}
                              </div>
                              <a
                                className="item__title"
                                href={`#/event/${ev.id}`}
                              >
                                {unent(ev.title)}
                              </a>
                              <div className="item__why">{whyLine(x)}</div>
                            </article>
                          );
                        })}
                      </div>
                      {weakFilteredItems.length > weakShownItems.length && (
                        <div className="more">
                          <button
                            className="btn btn--ghost btn--small"
                            type="button"
                            onClick={() => setWeakShown((v) => v + 20)}
                          >
                            Показать ещё{" "}
                            {Math.min(
                              20,
                              weakFilteredItems.length - weakShownItems.length
                            )}{" "}
                            из{" "}
                            {weakFilteredItems.length - weakShownItems.length}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </section>
              )}

              {(weakFilteredCount > 0 || includeWeak) && (
                <div className="radar-weak-bar">
                  <span>
                    {includeWeak
                      ? "Показана полная лента, включая слабый информационный фон (< 20/100)"
                      : `Отсеяно фоновых новостей со слабой связью с бизнесом (< 20/100): ${weakFilteredCount}`}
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
                  : previewItem.event.source_tag || ""},
{fmtDate(previewItem.event.published)}
                {previewItem.event.link && (
                  <>
                    
                   ,{" "}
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

              <section className="w radar-setup">
                <div className="w__head">
                  <h3>Настройка радара</h3>
                </div>
                <div className="radar-setup__list">
                  <button
                    type="button"
                    className="radar-setup__row"
                    onClick={() =>
                      openDrawer({
                        kind: "profile_refine",
                        title: "Уточнить профиль бизнеса",
                        profileCompanyId: companyId,
                      })
                    }
                  >
                    <span className="radar-setup__ico">
                      <SlidersHorizontal size={16} aria-hidden="true" />
                    </span>
                    <span className="radar-setup__txt">
                      <b>Уточнить профиль бизнеса</b>
                      <small>
                        {c.has_user_overrides
                          ? "Уточнено вами — скоринг пересчитан"
                          : "География, валюты, финансирование, затраты"}
                      </small>
                    </span>
                    <span
                      className={`radar-setup__pill ${
                        c.has_user_overrides ? "is-on" : ""
                      }`}
                    >
                      {c.has_user_overrides ? "Уточнено" : "Настроить"}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="radar-setup__row"
                    onClick={() =>
                      openDrawer({
                        kind: "delivery",
                        title: "Telegram и почта",
                      })
                    }
                  >
                    <span className="radar-setup__ico radar-setup__ico--tg">
                      <Send size={15} aria-hidden="true" />
                    </span>
                    <span className="radar-setup__txt">
                      <b>Telegram и почта</b>
                      <small>
                        {deliveryPrefs.telegramEnabled ||
                        deliveryPrefs.emailEnabled
                          ? `Утренняя сводка в ${deliveryPrefs.briefTime} (демо)`
                          : "Утренняя сводка и срочные риски"}
                      </small>
                    </span>
                    <span
                      className={`radar-setup__pill ${
                        deliveryPrefs.telegramEnabled ||
                        deliveryPrefs.emailEnabled
                          ? "is-on"
                          : ""
                      }`}
                    >
                      {deliveryPrefs.telegramEnabled ||
                      deliveryPrefs.emailEnabled
                        ? "Вкл"
                        : "Демо"}
                    </span>
                  </button>
                </div>
              </section>

              <BankStoriesWidget ctx={ctx} />
            </>
          )}
        </aside>
      </div>
    </div>
  );
};
