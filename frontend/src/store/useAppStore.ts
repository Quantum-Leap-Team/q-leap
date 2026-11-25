import { create } from "zustand";
import type {
  BankRequestRecord,
  EvidenceRecord,
  FeedResponse,
  PeriodBriefResponse,
  ScoredEventItem,
  StatusResponse,
  TaskRecord,
  UserMeResponse,
} from "../types/api";
import { isoNow, short, whyLine } from "../utils/format";

export interface NotificationNote {
  title: string;
  href: string;
  t: string;
  unread: boolean;
}

export interface HiddenStoreData {
  events: Record<
    string,
    { title: string; factor: string | null; label: string }
  >;
  factors: Record<string, number>;
}

export interface DeliveryPrefs {
  telegramEnabled: boolean;
  telegramHandle: string;
  emailEnabled: boolean;
  emailAddress: string;
  briefTime: "08:00" | "08:30" | "09:00";
  briefSchedule: "weekdays" | "monday";
  urgentRisks: boolean;
  counterpartyAlerts: boolean;
  macroShockAlerts: boolean;
}

export const DEFAULT_DELIVERY_PREFS: DeliveryPrefs = {
  telegramEnabled: true,
  telegramHandle: "@ivanov_cfo",
  emailEnabled: false,
  emailAddress: "cfo@company.ru",
  briefTime: "08:30",
  briefSchedule: "weekdays",
  urgentRisks: true,
  counterpartyAlerts: true,
  macroShockAlerts: true,
};

export interface DrawerState {
  title: string;
  eyebrow?: string;
  kind:
    | "evidence"
    | "story"
    | "user"
    | "company_info"
    | "notifications"
    | "bank_request"
    | "scenario"
    | "counterparty"
    | "profile_refine"
    | "delivery";
  profileCompanyId?: string;
  counterparty?: {
    companyId: string;
    cpId: string;
    label?: string;
  };
  evidenceId?: string;
  evidence?: EvidenceRecord;
  claimText?: string;
  story?: {
    title: string;
    date?: string;
    text: string;
    factor?: string;
  };
  companyInfo?: {
    companyId: string;
    okved: string;
    facts: Array<[string, string]>;
    dataQuality: string[];
    sources: Array<{ name: string; count: number }>;
    mergedDuplicates?: number;
    lastAt?: string | null;
  };
  bankRequest?: {
    kind: "manager" | "callback" | "application" | string;
    product?: string;
    companyId: string;
    eventId?: string | null;
    headline?: string;
    defaultMessage: string;
  };
}

export interface ToastState {
  message: string;
  isError?: boolean;
  action?: {
    label: string;
    href?: string;
    onClick?: () => void;
  };
}

interface AppState {
  // Auth & User
  token: string | null;
  me: UserMeResponse | null;
  role: string;
  roles: Record<string, string>;
  factors: Record<string, { label?: string; short?: string }>;
  scope: "mine" | "all";
  status: StatusResponse | null;
  theme: "auto" | "light" | "dark";

  // Active Company
  companyId: string;

  // Radar & Feed state
  period: "hour" | "day" | "week" | "month";
  filter: "all" | "risk" | "opportunity" | "watch" | "new" | "saved";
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

  // Tasks & Requests (Actions)
  tasks: TaskRecord[];
  requests: BankRequestRecord[];
  actCompany: string;
  histCompany: string;
  histQ: string;
  histKind: "all" | "insight" | "brief";
  histImpact: "all" | "risk" | "opportunity" | "watch";
  histMode: "all" | "llm" | "deterministic";
  histDays: "" | "7" | "30";
  digestPeriod: "day" | "week";
  pfFilter: "all" | "multi" | "risk";

  // Notifications & Background Polling
  notes: NotificationNote[];
  pendingInsights: Record<string, { title: string; t: number }>;
  radarHighCount: number;

  // UI Overlays
  drawer: DrawerState | null;
  chatOpen: boolean;
  chatWide: boolean;
  chatPendingQuestion: { text: string; autoSend: boolean } | null;
  tourActive: boolean;
  tourStep: number;
  toast: ToastState | null;

  // Actions
  setToken: (token: string | null) => void;
  setMe: (me: UserMeResponse | null) => void;
  setRole: (role: string) => void;
  setRoles: (roles: Record<string, string>) => void;
  setFactors: (factors: Record<string, { label?: string; short?: string }>) => void;
  setScope: (scope: "mine" | "all") => void;
  setStatus: (status: StatusResponse | null) => void;
  cycleTheme: () => void;
  setCompanyId: (id: string) => void;

  setPeriod: (period: "hour" | "day" | "week" | "month") => void;
  setFilter: (
    filter: "all" | "risk" | "opportunity" | "watch" | "new" | "saved"
  ) => void;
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

  // Tasks & Requests
  setTasksAndRequests: (tasks: TaskRecord[], requests: BankRequestRecord[]) => void;
  setActCompany: (cid: string) => void;
  setHistCompany: (cid: string) => void;
  setHistQ: (q: string) => void;
  setHistKind: (k: "all" | "insight" | "brief") => void;
  setHistImpact: (i: "all" | "risk" | "opportunity" | "watch") => void;
  setHistMode: (m: "all" | "llm" | "deterministic") => void;
  setHistDays: (d: "" | "7" | "30") => void;
  resetHistFilters: () => void;
  setDigestPeriod: (p: "day" | "week") => void;
  setPfFilter: (f: "all" | "multi" | "risk") => void;

  // Notifications & Feed Risks
  addNote: (title: string, href: string) => void;
  readNote: (href: string) => void;
  readAllNotes: () => void;
  clearNotes: () => void;
  checkNewRisks: (feed: FeedResponse) => void;
  setRadarHighCount: (n: number) => void;

  // Notifications & Delivery (Telegram/Email mock)
  deliveryPrefs: DeliveryPrefs;
  setDeliveryPrefs: (patch: Partial<DeliveryPrefs>) => void;

  // Background insights
  addPendingInsight: (id: string, title: string) => void;
  removePendingInsight: (id: string) => void;

  // UI Overlays
  openDrawer: (drawer: DrawerState) => void;
  closeDrawer: () => void;
  openChat: (question?: string, autoSend?: boolean, wide?: boolean) => void;
  closeChat: () => void;
  toggleChatWide: () => void;
  clearChatPendingQuestion: () => void;
  startTour: () => void;
  stopTour: () => void;
  setTourStep: (step: number) => void;
  showToast: (
    message: string,
    isError?: boolean,
    action?: { label: string; href?: string; onClick?: () => void }
  ) => void;
  hideToast: () => void;
  logout: () => void;
}

function loadJSON<T>(k: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(k);
    if (!raw) return fallback;
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function saveJSON(k: string, val: unknown): void {
  try {
    localStorage.setItem(k, JSON.stringify(val));
  } catch {
    // ignore storage errors
  }
}

function applyThemeToDom(t: "auto" | "light" | "dark") {
  if (typeof document === "undefined") return;
  if (t === "auto") {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = t;
  }
}

function browserNotify(title: string, href: string) {
  try {
    if (
      !("Notification" in window) ||
      Notification.permission !== "granted" ||
      !document.hidden
    ) {
      return;
    }
    const n = new Notification("Бизнес-радар", {
      body: title,
      tag: href,
      icon: "/favicon.ico",
    });
    n.onclick = () => {
      window.focus();
      window.location.hash = href;
      n.close();
    };
  } catch {
    // ignore
  }
}

const initialTheme =
  (localStorage.getItem("qleap.theme") as "auto" | "light" | "dark") || "auto";
applyThemeToDom(initialTheme);

export const useAppStore = create<AppState>((set, get) => ({
  token: localStorage.getItem("qleap.token"),
  me: null,
  role: localStorage.getItem("qleap.role") || "cfo",
  roles: {
    cfo: "Финансовый директор",
    ceo: "Генеральный директор",
    treasurer: "Казначей",
    accountant: "Главный бухгалтер",
    owner: "Собственник бизнеса",
  },
  factors: {},
  scope: (localStorage.getItem("qleap.scope") as "mine" | "all") || "mine",
  status: null,
  theme: initialTheme,

  companyId: localStorage.getItem("qleap.company") || "",

  period:
    (localStorage.getItem("qleap.period") as
      | "hour"
      | "day"
      | "week"
      | "month") || "week",
  filter: "all",
  demo: false,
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

  tasks: [],
  requests: [],
  actCompany: "",
  histCompany: "",
  histQ: "",
  histKind: "all",
  histImpact: "all",
  histMode: "all",
  histDays: "",
  digestPeriod: "week",
  pfFilter: "all",

  notes: loadJSON<NotificationNote[]>("qleap.notes", []),
  deliveryPrefs: {
    ...DEFAULT_DELIVERY_PREFS,
    ...loadJSON<Partial<DeliveryPrefs>>("qleap.delivery", {}),
  },
  pendingInsights: loadJSON<Record<string, { title: string; t: number }>>(
    "qleap.pending",
    {}
  ),
  radarHighCount: 0,

  drawer: null,
  chatOpen: false,
  chatWide: false,
  chatPendingQuestion: null,
  tourActive: false,
  tourStep: 0,
  toast: null,

  setToken: (token) => {
    try {
      if (token) localStorage.setItem("qleap.token", token);
      else localStorage.removeItem("qleap.token");
    } catch {
      // ignore
    }
    if (token) {
      set({ token });
      return;
    }
    for (const key of ["qleap.saved", "qleap.notes", "qleap.pending"]) {
      try { localStorage.removeItem(key); } catch { /* браузер может блокировать хранилище */ }
    }
    set({ token, me: null, tasks: [], requests: [], drawer: null, savedEvents: {}, notes: [],
      pendingInsights: {}, chatOpen: false, chatPendingQuestion: null, quickScores: {} });
  },

  setMe: (me) => {
    if (!me) {
      set({ me: null });
      return;
    }
    const saved = localStorage.getItem("qleap.company");
    const mySet = new Set(me.companies.map((c) => c.id));
    const scope = get().scope;
    const nextCompanyId =
      saved && (scope === "all" || mySet.has(saved))
        ? saved
        : me.companies[0]?.id || "";
    const nextRole = localStorage.getItem("qleap.role") || me.role || "cfo";
    if (nextCompanyId) {
      try {
        localStorage.setItem("qleap.company", nextCompanyId);
      } catch {
        // ignore
      }
    }
    set({ me, companyId: nextCompanyId, role: nextRole });
  },

  setRole: (role) => {
    try {
      localStorage.setItem("qleap.role", role);
    } catch {
      // ignore
    }
    set({ role });
  },

  setRoles: (roles) => set({ roles }),
  setFactors: (factors) => set({ factors }),

  setScope: (scope) => {
    try {
      localStorage.setItem("qleap.scope", scope);
    } catch {
      // ignore
    }
    const { me, companyId } = get();
    let nextCompany = companyId;
    if (scope !== "all" && me) {
      const myIds = new Set(me.companies.map((c) => c.id));
      if (!myIds.has(companyId) && me.companies[0]) {
        nextCompany = me.companies[0].id;
        try {
          localStorage.setItem("qleap.company", nextCompany);
        } catch {
          // ignore
        }
      }
    }
    set({ scope, companyId: nextCompany });
  },

  setStatus: (status) => {
    if (status?.roles) {
      set({ status, roles: status.roles });
    } else {
      set({ status });
    }
  },

  cycleTheme: () => {
    const order: Array<"auto" | "light" | "dark"> = ["auto", "light", "dark"];
    const labels: Record<string, string> = {
      auto: "Тема: как в системе",
      light: "Тема: светлая",
      dark: "Тема: тёмная",
    };
    const next = order[(order.indexOf(get().theme) + 1) % order.length];
    try {
      localStorage.setItem("qleap.theme", next);
    } catch {
      // ignore
    }
    applyThemeToDom(next);
    set({ theme: next });
    get().showToast(labels[next]);
  },

  setCompanyId: (companyId) => {
    try {
      localStorage.setItem("qleap.company", companyId);
    } catch {
      // ignore
    }
    set({ companyId, previewEventId: null, shown: 20 });
  },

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
    return keep.concat(low);
  },

  setTasksAndRequests: (tasks, requests) => set({ tasks, requests }),
  setActCompany: (actCompany) => set({ actCompany }),
  setHistCompany: (histCompany) => set({ histCompany }),
  setHistQ: (histQ) => set({ histQ }),
  setHistKind: (histKind) => set({ histKind }),
  setHistImpact: (histImpact) => set({ histImpact }),
  setHistMode: (histMode) => set({ histMode }),
  setHistDays: (histDays) => set({ histDays }),
  resetHistFilters: () =>
    set({
      histCompany: "",
      histQ: "",
      histKind: "all",
      histImpact: "all",
      histMode: "all",
      histDays: "",
    }),
  setDigestPeriod: (digestPeriod) => set({ digestPeriod }),
  setPfFilter: (pfFilter) => set({ pfFilter }),

  addNote: (title, href) => {
    const xs = [
      { title, href, t: isoNow(), unread: true },
      ...get().notes,
    ].slice(0, 30);
    saveJSON("qleap.notes", xs);
    set({ notes: xs });
    browserNotify(title, href);
  },

  readNote: (href) => {
    const xs = get().notes;
    if (!xs.some((x) => x.unread && x.href === href)) return;
    const updated = xs.map((x) =>
      x.href === href ? { ...x, unread: false } : x
    );
    saveJSON("qleap.notes", updated);
    set({ notes: updated });
  },

  readAllNotes: () => {
    const updated = get().notes.map((x) => ({ ...x, unread: false }));
    saveJSON("qleap.notes", updated);
    set({ notes: updated });
  },

  clearNotes: () => {
    saveJSON("qleap.notes", []);
    set({ notes: [] });
  },

  checkNewRisks: (feed) => {
    const cid = get().companyId;
    if (!cid || !feed?.items) return;
    const alert = feed.fx_alert;
    if (alert) {
      const user = get().me?.user.id;
      const key = `qleap.fxseen.${user}.${cid}`;
      if (user && loadJSON<string>(key, "") !== alert.id) {
        saveJSON(key, alert.id);
        get().addNote(`Порог курса ${alert.currency}: ${alert.title}`, `#/event/${alert.id}`);
      }
    }
    const key = `qleap.riskseen.${cid}`;
    const seen = new Set(loadJSON<string[]>(key, []));
    const fresh = feed.items.filter(
      (x) =>
        (x.impact === "risk" || x.impact === "mixed") &&
        x.relevance >= 70 &&
        !x.event.is_synthetic &&
        !seen.has(x.event.id)
    );
    if (seen.size > 0) {
      fresh.slice(0, 3).forEach((x) => {
        get().addNote(
          `Новый риск для ${cid}: ${short(x.event.title, 100)}`,
          `#/event/${x.event.id}`
        );
      });
    }
    fresh.forEach((x) => seen.add(x.event.id));
    saveJSON(key, [...seen].slice(-300));
    const highCount = feed.items.filter((x) => x.relevance >= 60).length;
    set({ radarHighCount: highCount });
  },

  setDeliveryPrefs: (patch) => {
    const next = { ...get().deliveryPrefs, ...patch };
    saveJSON("qleap.delivery", next);
    set({ deliveryPrefs: next });
  },

  setRadarHighCount: (radarHighCount) => set({ radarHighCount }),

  addPendingInsight: (id, title) => {
    const m = { ...get().pendingInsights };
    if (!m[id]) {
      m[id] = { title: title || "", t: Date.now() };
      saveJSON("qleap.pending", m);
      set({ pendingInsights: m });
    }
  },

  removePendingInsight: (id) => {
    const m = { ...get().pendingInsights };
    if (m[id]) {
      delete m[id];
      saveJSON("qleap.pending", m);
      set({ pendingInsights: m });
    }
  },

  openDrawer: (drawer) => set({ drawer }),
  closeDrawer: () => set({ drawer: null }),

  openChat: (question, autoSend = false, wide) => {
    set({
      chatOpen: true,
      chatWide: wide !== undefined ? wide : get().chatWide,
      chatPendingQuestion: question ? { text: question, autoSend } : null,
    });
  },
  closeChat: () => set({ chatOpen: false }),
  toggleChatWide: () => set({ chatWide: !get().chatWide }),
  clearChatPendingQuestion: () => set({ chatPendingQuestion: null }),

  startTour: () => set({ tourActive: true, tourStep: 0 }),
  stopTour: () => set({ tourActive: false, tourStep: 0 }),
  setTourStep: (tourStep) => set({ tourStep }),

  showToast: (message, isError = false, action) => {
    set({ toast: { message, isError, action } });
  },
  hideToast: () => set({ toast: null }),

  logout: () => {
    ["qleap.token", "qleap.role", "qleap.company"].forEach((k) => {
      try {
        localStorage.removeItem(k);
      } catch {
        // ignore
      }
    });
    get().setToken(null);
  },
}));
