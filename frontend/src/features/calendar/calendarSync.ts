const CAL_SYNC_KEY = "qleap.calendar.sync.v1";

export type ProviderId = "google" | "outlook" | "apple" | "yandex";
export type CalKindKey = "cbr" | "norm" | "task" | "remind";

export interface CalendarSyncPrefs {
  providers: Record<ProviderId, boolean>;
  layers: Record<CalKindKey, boolean>;
  alertBefore: "1d" | "3d" | "same";
}

const DEFAULT_SYNC_PREFS: CalendarSyncPrefs = {
  providers: {
    google: false,
    outlook: false,
    apple: false,
    yandex: false,
  },
  layers: {
    cbr: true,
    norm: true,
    task: true,
    remind: true,
  },
  alertBefore: "1d",
};

export const PROVIDERS: Array<{
  id: ProviderId;
  name: string;
  sub: string;
  badge: string;
  accent: string;
}> = [
  {
    id: "google",
    name: "Google Calendar",
    sub: "Google Workspace и Gmail",
    badge: "G",
    accent: "#3F3F46",
  },
  {
    id: "outlook",
    name: "Microsoft Outlook",
    sub: "Exchange и Office 365",
    badge: "O",
    accent: "#52525B",
  },
  {
    id: "apple",
    name: "Apple Календарь",
    sub: "iCloud, macOS и iOS",
    badge: "iCal",
    accent: "#71717A",
  },
  {
    id: "yandex",
    name: "Яндекс Календарь",
    sub: "Яндекс 360 для бизнеса",
    badge: "Я",
    accent: "#EF3124",
  },
];

export function loadSyncPrefs(): CalendarSyncPrefs {
  try {
    const raw = localStorage.getItem(CAL_SYNC_KEY);
    if (!raw) return DEFAULT_SYNC_PREFS;
    const parsed = JSON.parse(raw);
    return {
      providers: { ...DEFAULT_SYNC_PREFS.providers, ...(parsed.providers || {}) },
      layers: { ...DEFAULT_SYNC_PREFS.layers, ...(parsed.layers || {}) },
      alertBefore: parsed.alertBefore || "1d",
    };
  } catch {
    return DEFAULT_SYNC_PREFS;
  }
}

export function saveSyncPrefs(prefs: CalendarSyncPrefs): void {
  try {
    localStorage.setItem(CAL_SYNC_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}
