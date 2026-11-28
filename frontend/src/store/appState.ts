import type {
  BankRequestRecord,
  EvidenceRecord,
  FeedResponse,
  StatusResponse,
  TaskRecord,
  UserMeResponse,
} from "../types/api";
import type { RadarStore } from "./radarStore";
import type { HomeMode } from "./homeMode";

export interface NotificationNote {
  title: string;
  href: string;
  t: string;
  unread: boolean;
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

export interface AppState extends RadarStore {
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
  homeMode: HomeMode;

  // Tasks & Requests (Actions)
  tasks: TaskRecord[];
  requests: BankRequestRecord[];
  actCompany: string | null;
  histCompany: string;
  histQ: string;
  histKind: "all" | "insight" | "brief";
  histImpact: "all" | "risk" | "opportunity" | "watch";
  histMode: "all" | "llm" | "deterministic";
  histDays: "" | "7" | "30";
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
  selectCompany: (id: string) => void;
  setHomeMode: (mode: HomeMode) => void;

  // Tasks & Requests
  setTasksAndRequests: (tasks: TaskRecord[], requests: BankRequestRecord[]) => void;
  setActCompany: (cid: string | null) => void;
  setHistCompany: (cid: string) => void;
  setHistQ: (q: string) => void;
  setHistKind: (k: "all" | "insight" | "brief") => void;
  setHistImpact: (i: "all" | "risk" | "opportunity" | "watch") => void;
  setHistMode: (m: "all" | "llm" | "deterministic") => void;
  setHistDays: (d: "" | "7" | "30") => void;
  resetHistFilters: () => void;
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
