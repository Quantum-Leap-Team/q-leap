export interface StatusResponse {
  status: string;
  demo_tools: boolean;
  roles: Record<string, string>;
  news_as_of?: string | null;
  news_refresh?: {
    last_at?: string | null;
    interval_min?: number;
    last_error?: string | null;
  };
  llm?: {
    available: boolean;
    main_model?: string;
    fast_model?: string;
    spent_today_rub?: number;
    daily_budget_rub?: number;
  };
}

export interface DemoUserItem {
  login: string;
  name: string;
  short: string;
  initials: string;
  role: string;
  role_label: string;
  companies: string[];
}

export interface DemoUsersResponse {
  items: DemoUserItem[];
  roles: Record<string, string>;
  password_hint: string;
}

export interface UserCompanyBrief {
  id: string;
  demo_label?: string;
  okved?: string;
  okved_code?: string;
  size_band?: string;
  region?: string;
  revenue?: number;
  revenue_fmt?: string;
  group_size?: number;
  is_group_head?: boolean;
  group_revenue_fmt?: string;
}

export interface UserMeResponse {
  user: {
    id: string;
    name: string;
    short: string;
    initials: string;
  };
  role: string;
  role_label: string;
  auth: string;
  companies: UserCompanyBrief[];
}

export interface CompaniesSearchResponse {
  items: UserCompanyBrief[];
  total: number;
}

export interface CompanyGroupMember {
  id: string;
  okved?: string;
  section_name?: string;
}

export interface FxPayment {
  amount: number;
  currency: "USD" | "EUR" | "CNY";
  due: string;
  base_rate: number;
  alert_pct?: number;
}

export interface ProfileOverrides {
  has_credit?: boolean;
  floating_rate?: boolean;
  has_fts?: boolean;
  has_china_fts?: boolean;
  has_deposits?: boolean;
  trade_mode?: "domestic" | "import" | "export" | "both";
  currencies?: string[];
  trade_countries?: string[];
  import_share_pct?: number;
  fx_revenue_share_pct?: number;
  next_fx_payment?: FxPayment;
  key_costs?: string[];
  note?: string;
}

export interface CompanyDetail {
  id: string;
  demo_label?: string;
  okved: string;
  okved_code: string;
  region: string;
  size_band?: string;
  revenue: number | null;
  revenue_fmt: string;
  effective_revenue?: number;
  effective_revenue_basis?: "company" | "group" | "none" | string;
  fts_countries: string[];
  products: string[];
  user_overrides?: ProfileOverrides;
  has_user_overrides?: boolean;
  profile_flags?: Record<string, unknown>;
  group: {
    size: number;
    revenue_fmt: string;
    members: CompanyGroupMember[];
  };
}

export interface CompanyPayments {
  incoming_fmt: string;
  unique_payers: number;
  outgoing_fmt: string;
  unique_beneficiaries: number;
}

export interface CompanyExposure {
  factor: string;
  label: string;
  short?: string;
  weight?: number;
  direction?: string;
}

export interface CounterpartyNode {
  id: string;
  okved?: string;
  section_name?: string;
}

export interface CompanyContextResponse {
  company: CompanyDetail;
  payments: CompanyPayments;
  exposures: CompanyExposure[];
  features?: Array<{ key: string; label?: string; value?: unknown }>;
  role?: string | null;
  role_label?: string | null;
  role_focus?: string | null;
  data_quality: string[];
  counterparties: {
    graph_source?: string;
    suppliers: CounterpartyNode[];
    customers: CounterpartyNode[];
  };
}

export interface EventFactor {
  factor?: string;
  label: string;
  by_model?: boolean;
}

export interface EventCard {
  id: string;
  title: string;
  summary?: string;
  source_tag?: string;
  link?: string;
  published: string;
  is_synthetic?: boolean;
  kind?: string;
  trust?: "official" | "agency" | "media" | string;
  factors?: EventFactor[];
  effective_dates?: string[];
  also_reported_by?: Array<{ source_tag: string; title?: string; link?: string }>;
  triage?: {
    business_relevant: boolean;
    evidence: string[];
  };
}

export interface RelevanceReason {
  type: "factor" | "subsector" | "sector" | "counterparty" | "group" | "region" | "semantic" | string;
  factor?: string;
  label?: string;
  text?: string;
  value?: number;
  impact?: string;
  event_signal?: string;
  channel_kind?: string;
}

export interface ModelImportance {
  level: "high" | "medium" | "low" | string;
  reason: string;
  evidence: Array<{ quote: string }>;
}

export interface StoryUpdate {
  id: string;
  title: string;
  published?: string | null;
  source_tag?: string | null;
  relevance: number;
  impact: string;
}

export interface LivingStory {
  topic: string;
  count: number;
  latest_at?: string | null;
  delta: string;
  updates: StoryUpdate[];
}

export interface ScoredEventItem {
  event: EventCard;
  relevance: number;
  impact: "risk" | "opportunity" | "mixed" | "watch" | "uncertain" | string;
  priority_level?: "high" | "medium" | "low" | string;
  priority_justification?: string;
  diversified?: boolean;
  why?: string;
  reasons?: RelevanceReason[];
  model_importance?: ModelImportance | null;
  story?: LivingStory | null;
  saved_at?: string;
  _lowered?: string;
}

export interface RiskGaugeData {
  level: "high" | "mid" | "low" | string;
  index: number;
  percentile?: number;
  calibrated?: boolean;
  attention: {
    threshold: number;
    risk: number;
    opportunity: number;
    watch: number;
  };
  contributors?: Array<{
    factor?: string;
    label: string;
    events: number;
  }>;
}

export interface FeedResponse {
  company_id: string;
  period: string;
  items: ScoredEventItem[];
  brief_signals: ScoredEventItem[];
  fx_alert?: { id: string; title: string; currency: string; change_pct: number } | null;
  risk: RiskGaugeData;
  period_counts: Record<string, number>;
  sources: Array<{ name: string; count: number }>;
  selection?: {
    server_side?: boolean;
    min_relevance?: number;
    filtered_weak?: number;
    filtered_hidden?: number;
    stories_merged?: number;
  };
  summary: {
    merged_duplicates?: number;
    weak?: number;
    total_events?: number;
  };
}

export interface PortfolioCompanyStat {
  id: string;
  label: string;
  risks: number;
  risk: {
    level: "high" | "mid" | "low" | string;
    index: number;
  };
}

export interface PortfolioEventItem {
  event: EventCard;
  relevance: number;
  impact: string;
  strong: number;
  companies: Array<{
    id: string;
    label: string;
    relevance: number;
    impact: string;
  }>;
}

export interface PortfolioResponse {
  total: number;
  multi: number;
  companies: PortfolioCompanyStat[];
  items: PortfolioEventItem[];
  risk: RiskGaugeData;
}

export interface PortfolioMatrixCompany {
  id: string;
  label: string;
  revenue_fmt: string;
  risk_level: "high" | "mid" | "low" | string;
  risk_index: number;
  risks_count: number;
  total_at_risk_rub_m: number;
}

export interface PortfolioMatrixEvent {
  id: string;
  title: string;
  impact: string;
  relevance: number;
  strong: number;
  source_tag?: string;
  published?: string;
}

export interface PortfolioMatrixEventCell {
  relevance: number;
  impact: string;
  why?: string;
  est_rub_m: number;
}

export interface PortfolioMatrixFactor {
  factor: string;
  short: string;
  label: string;
  events_count: number;
  total_at_risk_rub_m: number;
}

export interface PortfolioMatrixFactorCell {
  weight: number;
  risk_events: number;
  opp_events: number;
  total_events: number;
  max_relevance: number;
  impact: string;
  est_rub_m: number;
  top_event_id?: string | null;
}

export interface PortfolioMatrixResponse {
  period: string;
  companies: PortfolioMatrixCompany[];
  events: PortfolioMatrixEvent[];
  event_cells: Record<string, Record<string, PortfolioMatrixEventCell>>;
  factors: PortfolioMatrixFactor[];
  factor_cells: Record<string, Record<string, PortfolioMatrixFactorCell>>;
}

export interface SectorBenchmarkProduct {
  product: string;
  adoption_pct: number;
  company_has: boolean;
}

export interface SectorBenchmarkResponse {
  company_id: string;
  section: string;
  section_name: string;
  size_band: string;
  peer_count: number;
  company_revenue_fmt: string;
  median_revenue_fmt: string;
  revenue_percentile: number;
  fts_peer_share_pct: number;
  company_has_fts: boolean;
  product_benchmarks: SectorBenchmarkProduct[];
  missing_peer_products: SectorBenchmarkProduct[];
}

export interface CounterpartyDetailResponse {
  id: string;
  company_id: string;
  relation: string;
  okved: string;
  okved_code: string;
  section_name: string;
  share?: number | null;
  share_pct?: number | null;
  concentration: "high" | "medium" | "normal" | string;
  concentration_note: string;
  exposed_factors: Array<{
    factor: string;
    short: string;
    label: string;
    weight: number;
    polarity?: string;
  }>;
  recent_events: Array<{
    id: string;
    title: string;
    published?: string;
    source_tag?: string;
    direct_sector: boolean;
    common_factors: string[];
  }>;
}

export interface HistoricalPrecedent {
  id: string;
  title: string;
  date?: string;
  stale?: boolean;
  excerpt: string;
  factors: string[];
}

export interface EvidenceRecord {
  type: "news" | "company" | "exposure" | "counterparty" | "bank_research" | "related_news" | string;
  title: string;
  text: string;
  source?: string;
  date?: string;
  link?: string;
  event_id?: string;
  used?: boolean;
  stale?: boolean;
  synthetic?: boolean;
  cross_source?: boolean;
  view_quotes?: string[];
  field?: string;
  fields?: string[];
}

export interface InsightClaim {
  text: string;
  origin?: "fact" | "bank" | "ai" | string;
  evidence?: string[];
  mechanism?: string;
  horizon?: string;
  severity?: string;
}

export interface InsightActionItem {
  text: string;
  origin?: string;
  owner_role?: string;
  priority?: "high" | "medium" | "low" | string;
  product?: string;
  evidence?: string[];
  applicability_status?: string;
  applicability_note?: string;
}

export interface InsightScenario {
  name: string;
  trigger?: string;
  effect?: string;
}

export interface InsightTraceItem {
  type?: "tool" | "step" | string;
  step?: string;
  title?: string;
  tool?: string;
  status?: string;
  ms?: number;
  level?: string;
  plan?: string[];
  queries?: string[];
  issues?: Array<{ message: string }>;
  counts?: Record<string, number>;
}

export interface InsightReport {
  id: string;
  status?: "draft" | "ready" | string;
  mode?: "llm" | "rules" | string;
  company_id: string;
  company: { id: string };
  event_id: string;
  event: EventCard;
  role: string;
  role_label: string;
  headline: string;
  impact: string;
  severity: string;
  horizon: string;
  confidence: {
    level: "high" | "medium" | "low" | string;
    score: number;
    reasons: string[];
  };
  relevance: {
    score?: number;
    reasons: RelevanceReason[];
  };
  article?: {
    method?: string;
    dropped_facts?: number;
    full_text_loaded?: boolean;
    from_cache?: boolean;
    fetch_error?: string;
  };
  what_happened: {
    summary: string;
    facts: InsightClaim[];
    unknowns: string[];
  };
  why_it_matters: InsightClaim[];
  consequences: {
    risks: InsightClaim[];
    opportunities: InsightClaim[];
  };
  scenarios: InsightScenario[];
  actions: InsightActionItem[];
  open_questions: string[];
  bank_view: {
    items: InsightClaim[];
    note?: string;
  };
  evidence: Record<string, EvidenceRecord>;
  counterparty_impact?: Array<{ id: string }>;
  trace: InsightTraceItem[];
  usage: {
    llm_calls: unknown[];
    cost_rub: number;
    elapsed_sec: number;
    model?: string;
    cached?: boolean;
    error?: string;
  };
  related_events: Array<{
    id: string;
    title: string;
    impact: string;
    common_factors: string[];
  }>;
  historical_precedents?: HistoricalPrecedent[];
}

export interface PeriodBriefResponse {
  id: string;
  company_id: string;
  period: string;
  status?: "draft" | "ready" | string;
  mode?: "llm" | "rules" | string;
  empty?: boolean;
  message?: string;
  headline: string;
  overview: string;
  window: { from: string; to: string };
  themes: Array<{
    title: string;
    impact: string;
    text: string;
    events?: string[];
    bank?: string[];
  }>;
  risks: Array<{
    text: string;
    severity?: string;
    events?: string[];
    bank?: string[];
  }>;
  opportunities: Array<{
    text: string;
    severity?: string;
    events?: string[];
    bank?: string[];
  }>;
  bank_view: Array<{
    text: string;
    events?: string[];
    bank?: string[];
  }>;
  actions: Array<{
    text: string;
    owner_role?: string;
    priority?: string;
    events?: string[];
    bank?: string[];
  }>;
  caveats: string[];
  events: Record<
    string,
    {
      id: string;
      title: string;
      source_tag?: string;
      published: string;
      synthetic?: boolean;
      link?: string;
    }
  >;
  bank: Record<
    string,
    {
      title: string;
      date: string;
      quote: string;
      stale?: boolean;
    }
  >;
  counts: {
    in_window: number;
    considered: number;
  };
  dropped_unsupported?: number;
  usage: {
    model?: string;
    elapsed_sec?: number;
    cost_rub?: number;
    cached?: boolean;
    error?: string;
  };
}

export interface DigestResponse {
  company_id: string;
  period: "day" | "week" | string;
  role: string;
  role_label: string;
  focus: string;
  quiet: boolean;
  counts: Record<string, number>;
  top: Array<{
    event_id: string;
    title: string;
    impact: string;
    published: string;
    demo?: boolean;
    why?: string;
  }>;
  stories: Array<{
    event_id: string;
    title: string;
    sources: string[];
  }>;
  dates: Array<{
    event_id: string;
    date: string;
    days: number;
    title: string;
  }>;
  bank_revisions: Array<{
    topic: string;
    quote: string;
    title: string;
    date: string;
  }>;
}

export interface ForecastsResponse {
  company_id: string;
  changed?: Array<{ topic: string; title: string; date: string; stale?: boolean }>;
  topics: Array<{
    factor?: string;
    label: string;
    short?: string;
    direction?: string;
    views: Array<{
      date: string;
      title: string;
      quote: string;
      changed?: boolean;
      stale?: boolean;
    }>;
  }>;
}

export interface CalendarEventItem {
  date: string;
  kind: "cbr" | "norm" | "task" | "remind" | string;
  title: string;
  note?: string;
  source_url?: string;
  source_label?: string;
  event_id?: string;
  task_id?: number;
  reminder_id?: number;
  late?: boolean;
  demo?: boolean;
}

export interface CalendarResponse {
  company_id: string;
  today: string;
  horizon_days: number;
  source_url?: string;
  items: CalendarEventItem[];
}

export interface TaskRecord {
  id: number;
  company_id: string;
  text: string;
  owner?: string;
  status: "todo" | "doing" | "done" | string;
  due?: string | null;
  priority?: string;
  event_id?: string | null;
  event_title?: string | null;
  insight_id?: string | null;
  created_at?: string;
}

export interface BankRequestRecord {
  id: number;
  ticket: string;
  company_id: string;
  kind: "manager" | "callback" | "application" | string;
  title: string;
  product?: string;
  comment?: string;
  status: "accepted" | "contacted" | "resolved" | "cancelled" | string;
  status_label: string;
  event_id?: string | null;
  event_title?: string | null;
  created_at: string;
}

export interface SearchCorpusResponse {
  news: Array<{
    id: string;
    title: string;
    snippet: string;
    source?: string;
    date?: string;
    link?: string;
  }>;
  bank: Array<{
    id?: string;
    title: string;
    snippet: string;
    text?: string;
    date?: string;
    stale?: boolean;
    has_view?: boolean;
  }>;
}

export interface AssistSourceItem {
  n: number;
  title: string;
  quote: string;
  source?: string;
  date?: string;
  event_id?: string;
  link?: string;
}

export interface AssistResponse {
  answer: string;
  sources: AssistSourceItem[];
}

export interface HistoryItem {
  id: string;
  type: "insight" | "brief" | string;
  company_id: string;
  title?: string;
  event_title?: string;
  source_tag?: string;
  impact?: string;
  period_label?: string;
  events?: number;
  role_label?: string;
  mode?: "llm" | "deterministic" | string;
  created_at: string;
}

export interface HistoryResponse {
  total?: number;
  total_all?: number;
  counts?: {
    all: number;
    insight: number;
    brief: number;
  };
  items: HistoryItem[];
}

export interface SourcesResponse {
  refresh?: {
    interval_min?: number;
    last_at?: string;
    last_error?: string;
  };
  live_events: number;
  merged: number;
  noise: number;
  market_events?: number;
  demo_events: number;
  items: Array<{
    id: string;
    title: string;
    home?: string;
    lang: string;
    trust: "official" | "agency" | "media" | string;
    enabled: boolean;
    status: "ok" | "error" | "wait" | "off" | string;
    error?: string;
    off_reason?: string;
    ms?: number;
    polled_at?: string;
    received?: number;
    events: number;
    merged: number;
    noise: number;
    offtopic?: number;
  }>;
}

interface ActionConversion {
  rate: number | null;
  opened: number;
  acted: number;
  by_role: Record<string, { rate: number | null; opened: number; acted: number }>;
}

export interface MetricsResponse {
  insights: number;
  personalization: {
    distinct_companies: number;
  };
  content_quality: {
    grounding_ratio_avg: number;
    bank_view_coverage: number;
    self_correction_rate: number;
    critic_issues: Record<string, number>;
  };
  ai_components: {
    latency_sec_avg?: number;
    cost_rub_avg?: number;
    cost_rub_total?: number;
    llm_share?: number;
  };
  feedback: {
    positive_share?: number;
    total: number;
  };
  product?: {
    days: number;
    events: number;
    active_users: number;
    returning_share?: number;
    feed_to_insight?: number;
    median_open_rank?: number;
    action_rate?: number;
    pilot_action_conversion?: ActionConversion;
    bank_requests: number;
    tasks_done_share?: number;
    hide_rate?: number;
    useful_share?: number;
    pdf_exports: number;
  };
  offline_eval?: {
    "hit@3"?: number;
    completeness?: number;
    grounding?: number;
    bank_view_coverage?: number;
    top5_overlap?: number;
  };
  judges?: {
    insights: number;
    generated_at: string;
    cost_rub: number;
    axes: Record<string, string>;
    summary: Record<string, Record<string, number>>;
    issues: string[];
  };
}

export interface ScenarioSession {
  running: boolean;
  arrived: number;
  total: number;
  elapsed_sec: number;
  items: Array<{
    title: string;
    status: "waiting" | "processing" | "ready" | "merged" | "noise" | "error" | string;
    due_sec: number;
    insight_id?: string;
    steps: Array<{
      t: string;
      text: string;
      ok: boolean;
    }>;
  }>;
}
