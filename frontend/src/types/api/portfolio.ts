import type { EventCard, RiskExplanation, RiskGaugeData } from "./events";

export interface PortfolioCompanyStat {
  id: string;
  label: string;
  risks: number;
  section: string | null;
  section_name: string | null;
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
    why?: string | null;
  }>;
}

export interface PortfolioSignal {
  event_id: string;
  lead_company_id: string;
  impact: string;
  headline: string;
  effect: string | null;
  process: string;
  basis: string | null;
  effective_date: string | null;
  deadline_soon: boolean;
  next_step: string;
}

export interface PortfolioPrioritySignal extends PortfolioSignal {
  item: PortfolioEventItem;
  risk_companies: Array<RiskExplanation & { id: string; label: string }>;
}

export interface PortfolioDirection {
  section: string | null;
  label: string;
  status: "signals" | "no_signals" | "no_data";
  company_ids: string[];
  risk: PortfolioSignal | null;
  opportunity: PortfolioSignal | null;
}

export interface PortfolioResponse {
  period: string;
  status: "ready" | "no_data";
  risk_count: number;
  priority_signals: PortfolioPrioritySignal[];
  company_risks?: Record<string, { event_id: string; headline: string }>;
  directions: PortfolioDirection[];
  total: number;
  multi: number;
  companies: PortfolioCompanyStat[];
  items: PortfolioEventItem[];
  risk: RiskGaugeData | null;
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
  top_event_title?: string | null;
  why?: string | null;
}

export interface PortfolioMatrixResponse {
  period: string;
  status: "ready" | "no_data";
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
