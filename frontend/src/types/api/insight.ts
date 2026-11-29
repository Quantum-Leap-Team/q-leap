import type { BusinessSignal, EventCard, FinancialImpactEval, RelevanceReason } from "./events";
import type { HistoricalPrecedent } from "./companySignals";

export interface EvidenceRecord {
  type:
    | "news"
    | "company"
    | "exposure"
    | "counterparty"
    | "bank_research"
    | "related_news"
    | string;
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
  applicability?: { status: string; condition?: string };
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

export interface CounterpartyImpactHit {
  id: string;
  relation?: string;
  okved?: string;
  section_name?: string;
  share?: number;
  direct_sector_hit?: boolean;
  factors?: Array<{ factor: string; weight: number; polarity: number }>;
}

export interface InsightReport {
  id: string;
  status?: "draft" | "ready" | string;
  mode?: "llm" | "rules" | string;
  company_id: string;
  company: { id: string };
  event_id: string;
  event: EventCard;
  business_signal?: BusinessSignal | null;
  financial_impact?: FinancialImpactEval | null;
  confirmed_effective_dates?: string[];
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
  counterparty_impact?: CounterpartyImpactHit[];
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

export interface BriefSignal {
  id: string;
  headline: string;
  impact: string;
  explanation: string;
  events: string[];
  bank: string[];
  evidence?: string[];
  limitations?: string[];
  effective_date?: string | null;
  prominent_bank?: string | null;
  next_step?: { owner_role?: string; text: string } | null;
}

export interface BriefClaim {
  text: string;
  title?: string;
  impact?: string;
  severity?: string;
  events?: string[];
  bank?: string[];
}

export interface BriefAction extends BriefClaim {
  owner_role?: string;
  priority?: string;
  effective_date?: string | null;
}

export interface PeriodBriefResponse {
  id?: string;
  company_id: string;
  role?: string;
  period: string;
  status?: "draft" | "final";
  mode?: string;
  empty?: boolean;
  window: { from: string; to: string };
  executive?: { takeaway: string; signals: BriefSignal[] };
  headline?: string;
  overview?: string;
  themes?: BriefClaim[];
  risks?: BriefClaim[];
  opportunities?: BriefClaim[];
  actions?: BriefAction[];
  bank_view?: BriefClaim[];
  caveats?: string[];
  counts?: { in_window?: number; considered?: number };
  events?: Record<string, {
    id: string;
    title: string;
    summary?: string;
    source_tag?: string;
    published?: string;
    synthetic?: boolean;
    link?: string;
  }>;
  bank?: Record<string, { title: string; date: string; quote: string; stale?: boolean }>;
}
