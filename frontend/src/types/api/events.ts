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
  verified_notice?: { country: string; process: string; effective_date: string; effect?: string | null };
  also_reported_by?: Array<{ source_tag: string; title?: string; link?: string }>;
  triage?: {
    business_relevant: boolean;
    evidence: string[];
  };
}

export interface RelevanceReason {
  type:
    | "factor"
    | "subsector"
    | "sector"
    | "counterparty"
    | "group"
    | "region"
    | "semantic"
    | string;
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

export interface BusinessSignal {
  headline: string;
  process: string;
  effect?: string;
  basis: string;
  applicability: "confirmed" | "conditional";
  effective_date?: string | null;
  impact: string;
}

export interface RiskExplanation {
  severity: "high" | "risk";
  severity_basis: string | null;
  applicability: "confirmed" | "conditional";
  applicability_basis: string | null;
  check: string | null;
  summary: string;
}

export interface FinancialImpactScenario {
  id: string;
  label: string;
  subtitle: string;
  delta: number;
  unit: string;
  effect_kind: "loss" | "gain" | "saving" | string;
  action: string;
}

export interface FinancialImpactEval {
  mode: "quantified" | "qualitative";
  outcome_kind: "loss" | "gain" | "saving" | "neutral" | string;
  factor: string;
  factor_label: string;
  amount_rub: number | null;
  amount_fmt: string | null;
  card_badge: string;
  recommended_action: string;
  base_rub: number | null;
  base_source_label: string | null;
  input_label: string;
  unit: string;
  default_delta: number;
  formula_trace: string | null;
  qualitative_reason: string | null;
  scenarios: FinancialImpactScenario[];
}

export interface ScoredEventItem {
  business_signal?: BusinessSignal;
  financial_impact?: FinancialImpactEval;
  risk_explanation?: RiskExplanation;
  priority_risk?: boolean;
  event: EventCard;
  relevance: number;
  impact: "risk" | "opportunity" | "mixed" | "watch" | "uncertain" | string;
  priority_level?: "high" | "medium" | "low" | string;
  priority_justification?: string;
  ai_headline?: string;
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
  percentile?: number | null;
  calibrated?: boolean;
  events?: number;
  min_relevance?: number;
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
    share?: number;
  }>;
}

export interface FeedResponse {
  company_id: string;
  period: string;
  items: ScoredEventItem[];
  weak_items?: ScoredEventItem[];
  risk: RiskGaugeData;
  period_counts: Record<string, number>;
  sources: Array<{ name: string; count: number }>;
  selection?: {
    server_side?: boolean;
    min_relevance?: number;
    filtered_weak?: number;
    filtered_hidden?: number;
    weak_total?: number;
    weak_returned?: number;
    stories_merged?: number;
    headlines_pending?: boolean;
    rerank_pending?: boolean;
  };
  summary: {
    merged_duplicates?: number;
    weak?: number;
    total_events?: number;
  };
}
