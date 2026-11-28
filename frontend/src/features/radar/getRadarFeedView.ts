import type { ScoredEventItem } from "../../types/api";
import { whyLine } from "../../utils/format";
import type { RadarFilter } from "../../store/radarStore";

export type RadarCategory = [filter: RadarFilter, label: string, count: number];

interface RadarFeedViewInput {
  all: ScoredEventItem[];
  weakItems: ScoredEventItem[];
  savedEvents: Record<string, ScoredEventItem>;
  seenPrev: string | null;
  filter: RadarFilter;
  search: string;
  shown: number;
  weakShown: number;
  previewEventId: string | null;
}

export function getRadarFeedView({
  all,
  weakItems,
  savedEvents,
  seenPrev,
  filter,
  search,
  shown,
  weakShown,
  previewEventId,
}: RadarFeedViewInput) {
  const isNew = (x: ScoredEventItem) =>
    Boolean(
      seenPrev && x.event.published && String(x.event.published).slice(0, 19) > seenPrev
    );

  const count = (fn: (x: ScoredEventItem) => boolean) => all.filter(fn).length;
  const nNew = count(isNew);
  const nSaved = Object.keys(savedEvents).length;
  const nBy = (imp: string) =>
    count((x) =>
      imp === "risk" ? x.impact === "risk" || x.impact === "mixed" : x.impact === imp
    );

  const categories: RadarCategory[] = [
    ["all", "Все", all.length],
    ["risk", "Риски", nBy("risk")],
    ["opportunity", "Возможности", nBy("opportunity")],
    ["watch", "Под наблюдением", nBy("watch")],
    ...(seenPrev && nNew ? ([["new", "Новое", nNew]] as RadarCategory[]) : []),
    ["saved", "Избранное", nSaved],
  ];

  // Filter items by selected tab & search query
  const q = search.trim().toLowerCase();
  let byCat: ScoredEventItem[];
  if (filter === "saved") {
    const currentItems = new Map(all.map((item) => [item.event.id, item]));
    byCat = Object.values(savedEvents).map((saved) => ({
      ...saved,
      business_signal: currentItems.get(saved.event.id)?.business_signal,
      ai_headline: currentItems.get(saved.event.id)?.ai_headline,
      priority_risk: currentItems.get(saved.event.id)?.priority_risk,
    })).sort((a, b) =>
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
    `${x.business_signal?.headline || ""} ${x.ai_headline || ""} ${x.event.title} ${x.event.summary || ""} ${x.event.source_tag || ""} ${whyLine(x)}`
      .toLowerCase()
      .includes(q);
  const searched = q ? byCat.filter(matchesQuery) : byCat;

  // На общей вкладке строгий приоритет: важные риски → остальные риски → возможности → под наблюдением
  const filteredItems =
    filter === "all"
      ? [...searched].sort((a, b) => {
          const lowDiff = Number(Boolean(a._lowered)) - Number(Boolean(b._lowered));
          if (lowDiff !== 0) return lowDiff;
          const rankTier = (x: ScoredEventItem) => {
            if (x.priority_risk) return 5;
            if (x.impact === "risk" && (x.priority_level === "high" || x.relevance >= 55)) return 4;
            if (x.impact === "risk") return 3;
            if (x.impact === "mixed") return 2;
            if (x.impact === "opportunity") return 1;
            return 0;
          };
          return rankTier(b) - rankTier(a);
        })
      : searched;

  const shownItems = filteredItems.slice(0, shown);
  // Секция слабого фона применяет тот же поиск, что и основная лента
  const weakFilteredItems = q ? weakItems.filter(matchesQuery) : weakItems;
  const weakShownItems = weakFilteredItems.slice(0, weakShown);
  const previewItem = previewEventId
    ? all.find((x) => x.event.id === previewEventId) ||
      weakItems.find((x) => x.event.id === previewEventId) ||
      byCat.find((x) => x.event.id === previewEventId) ||
      null
    : null;

  return {
    isNew,
    categories,
    q,
    filteredItems,
    shownItems,
    weakFilteredItems,
    weakShownItems,
    previewItem,
  };
}
