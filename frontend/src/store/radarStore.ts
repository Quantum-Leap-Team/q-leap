import type { PeriodBriefResponse, ScoredEventItem } from "../types/api";
import { isoNow, whyLine } from "../utils/format";
import type { StateCreator } from "zustand";
import type { AppState } from "./appState";
import { loadJSON, saveJSON } from "./storage";

export interface HiddenStoreData {
  events: Record<string, { title: string; factor: string | null; label: string }>;
  factors: Record<string, number>;
}

export type RadarPeriod = "hour" | "day" | "week" | "month";
export type RadarFilter = "all" | "risk" | "opportunity" | "watch" | "new" | "saved";

export interface RadarStore {
  // Radar & Feed state
  period: RadarPeriod;
  filter: RadarFilter;
  demo: boolean;
  search: string;
  shown: number;
  previewEventId: string | null;
  ownOpen: boolean;
  autoBrief: boolean;
  briefHiddenId: string | null;
  cachedBrief: { key: string; data: PeriodBriefResponse } | null;
  seenPrev: string | null;
  quickScores: Record<string, ScoredEventItem>;

  // Saved events & Hidden events
  savedEvents: Record<string, ScoredEventItem>;
  hiddenRevision: number;

  setPeriod: (period: RadarPeriod) => void;
  setFilter: (filter: RadarFilter) => void;
  setDemo: (demo: boolean) => void;
  setSearch: (search: string) => void;
  setShown: (shown: number) => void;
  setPreviewEventId: (id: string | null) => void;
  setOwnOpen: (open: boolean) => void;
  setAutoBrief: (v: boolean) => void;
  setBriefHiddenId: (id: string | null) => void;
  setCachedBrief: (brief: { key: string; data: PeriodBriefResponse } | null) => void;
  setQuickScore: (eventId: string, item: ScoredEventItem) => void;

  // Favorites
  toggleSaved: (item: ScoredEventItem) => boolean;
  isSaved: (eventId: string) => boolean;

  // Hidden ("Не про мой бизнес")
  getHidden: (companyId?: string) => HiddenStoreData;
  hideEvent: (item: ScoredEventItem, companyId?: string) => void;
  unhideEvent: (eventId: string, companyId?: string) => void;
  resetHidden: (companyId?: string) => void;
  applyHidden: (items: ScoredEventItem[], companyId?: string) => ScoredEventItem[];
}

export const createRadarStore: StateCreator<AppState, [], [], RadarStore> = (set, get) => ({
  period: (localStorage.getItem("qleap.period") as RadarPeriod) || "week",
  filter: "all",
  demo: true,
  search: "",
  shown: 20,
  previewEventId: null,
  ownOpen: false,
  autoBrief: false,
  briefHiddenId: null,
  cachedBrief: null,
  seenPrev: localStorage.getItem("qleap.seen"),
  quickScores: {},

  savedEvents: loadJSON<Record<string, ScoredEventItem>>("qleap.saved", {}),
  hiddenRevision: 0,

  setPeriod: (period) => {
    try {
      localStorage.setItem("qleap.period", period);
    } catch {
      // ignore
    }
    set({ period, shown: 20 });
  },

  setFilter: (filter) => set({ filter, shown: 20 }),
  setDemo: (demo) => set({ demo }),
  setSearch: (search) => set({ search, shown: 20 }),
  setShown: (shown) => set({ shown }),
  setPreviewEventId: (previewEventId) => set({ previewEventId }),
  setOwnOpen: (ownOpen) => set({ ownOpen }),
  setAutoBrief: (autoBrief) => set({ autoBrief }),
  setBriefHiddenId: (briefHiddenId) => set({ briefHiddenId }),
  setCachedBrief: (cachedBrief) => set({ cachedBrief }),
  setQuickScore: (eventId, item) =>
    set({ quickScores: { ...get().quickScores, [eventId]: item } }),

  toggleSaved: (x) => {
    const id = x.event.id;
    const saved = { ...get().savedEvents };
    let added = false;
    if (saved[id]) {
      delete saved[id];
    } else {
      added = true;
      saved[id] = {
        relevance: x.relevance,
        impact: x.impact,
        why: whyLine(x),
        reasons: x.reasons || [],
        saved_at: isoNow(),
        event: {
          id,
          title: x.event.title,
          summary: x.event.summary,
          source_tag: x.event.source_tag,
          link: x.event.link,
          published: x.event.published,
          is_synthetic: x.event.is_synthetic,
          factors: x.event.factors || [],
        },
      };
    }
    saveJSON("qleap.saved", saved);
    set({ savedEvents: saved });
    return added;
  },

  isSaved: (eventId) => Boolean(get().savedEvents[eventId]),

  getHidden: (cid) => {
    const target = cid || get().companyId;
    return loadJSON<HiddenStoreData>(`qleap.hidden.${target}`, {
      events: {},
      factors: {},
    });
  },

  hideEvent: (x, cid) => {
    const target = cid || get().companyId;
    const h = get().getHidden(target);
    const f = (x.reasons || []).find((r) => r.type === "factor");
    h.events[x.event.id] = {
      title: x.event.title,
      factor: f?.factor || null,
      label: f?.label || "",
    };
    if (f?.factor) {
      h.factors[f.factor] = (h.factors[f.factor] || 0) + 1;
    }
    saveJSON(`qleap.hidden.${target}`, h);
    set({ hiddenRevision: get().hiddenRevision + 1 });
  },

  unhideEvent: (eventId, cid) => {
    const target = cid || get().companyId;
    const h = get().getHidden(target);
    const e = h.events[eventId];
    if (!e) return;
    delete h.events[eventId];
    if (e.factor && h.factors[e.factor]) {
      h.factors[e.factor]--;
      if (h.factors[e.factor] <= 0) delete h.factors[e.factor];
    }
    saveJSON(`qleap.hidden.${target}`, h);
    set({ hiddenRevision: get().hiddenRevision + 1 });
  },

  resetHidden: (cid) => {
    const target = cid || get().companyId;
    saveJSON(`qleap.hidden.${target}`, { events: {}, factors: {} });
    set({ hiddenRevision: get().hiddenRevision + 1 });
  },

  applyHidden: (items, cid) => {
    const h = get().getHidden(cid);
    const keep: ScoredEventItem[] = [];
    const low: ScoredEventItem[] = [];
    for (const x of items) {
      if (h.events[x.event.id]) continue;
      const f = (x.reasons || []).find((r) => r.type === "factor");
      if (f?.factor && h.factors[f.factor]) {
        low.push({ ...x, _lowered: f.label });
      } else {
        keep.push(x);
      }
    }
    return [...keep, ...low].sort((a, b) => Number(Boolean(b.priority_risk)) - Number(Boolean(a.priority_risk)));
  },
});
