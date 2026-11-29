import { create } from "zustand";
import { isoNow, short } from "../utils/format";
import {
  type AppState,
  type DeliveryPrefs,
  type NotificationNote,
  DEFAULT_DELIVERY_PREFS,
} from "./appState";
import { createRadarStore } from "./radarStore";
import { loadJSON, saveJSON } from "./storage";
import { restoreCompanyId, restoreHomeMode } from "./homeMode";

export { DEFAULT_DELIVERY_PREFS } from "./appState";
export type { DeliveryPrefs, DrawerState, NotificationNote, ToastState } from "./appState";
export type { HiddenStoreData } from "./radarStore";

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

export const useAppStore = create<AppState>((set, get, store) => ({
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

  companyId: "",
  homeMode: "company",

  ...createRadarStore(set, get, store),

  tasks: [],
  requests: [],
  actCompany: null,
  histCompany: "",
  histQ: "",
  histKind: "all",
  histImpact: "all",
  histMode: "all",
  histDays: "",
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
    set({ token });
  },

  setMe: (me) => {
    if (!me) {
      set({ me: null });
      return;
    }
    const ids = me.companies.map((company) => company.id);
    const legacyCompany = localStorage.getItem("qleap.company") || "";
    const companyKey = `qleap.company.${me.user.id}`;
    const savedCompany = loadJSON(companyKey, ids.includes(legacyCompany) ? legacyCompany : "");
    const companyId = restoreCompanyId(ids, savedCompany, get().scope === "all");
    const nextRole = localStorage.getItem("qleap.role") || me.role || "cfo";
    const homeMode = restoreHomeMode(ids, loadJSON(`qleap.home-mode.${me.user.id}`, null), nextRole);
    if (companyId) saveJSON(companyKey, companyId);
    set({ me, companyId, homeMode, role: nextRole });
  },

  setRole: (role) => {
    try {
      localStorage.setItem("qleap.role", role);
    } catch {
      // ignore
    }
    set((state) => ({
      role,
      homeMode: role === "owner" ? state.homeMode : "company",
    }));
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
    const nextCompany = me ? restoreCompanyId(me.companies.map((company) => company.id), companyId, scope === "all") : companyId;
    if (me && nextCompany !== companyId) saveJSON(`qleap.company.${me.user.id}`, nextCompany);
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
    const userId = get().me?.user.id;
    if (userId) saveJSON(`qleap.company.${userId}`, companyId);
    set({ companyId, previewEventId: null, shown: 20 });
  },
  selectCompany: (companyId) => {
    get().setCompanyId(companyId);
    get().setHomeMode("company");
    set({ actCompany: null });
  },
  setHomeMode: (mode) => {
    const me = get().me;
    if (!me) return;
    const homeMode = restoreHomeMode(me.companies.map((company) => company.id), mode, get().role);
    saveJSON(`qleap.home-mode.${me.user.id}`, homeMode);
    set({ homeMode });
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
    set({ token: null, me: null, companyId: "", homeMode: "company", actCompany: null, tasks: [], requests: [] });
  },
}));
