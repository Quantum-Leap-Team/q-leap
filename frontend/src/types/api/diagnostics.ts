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
    last_success_at?: string | null;
    latest_published?: string | null;
    fallback?: boolean;
    received?: number;
    events: number;
    merged: number;
    noise: number;
    offtopic?: number;
  }>;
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
    bank_requests: number;
    tasks_done_share?: number;
    hide_rate?: number;
    useful_share?: number;
    pdf_exports: number;
  };
  offline_eval?: {
    "hit@3"?: number;
    "hit@5"?: number;
    mrr?: number;
    "ndcg@5"?: number;
    completeness?: number;
    grounding?: number;
    bank_view_coverage?: number;
    top5_overlap?: number;
    role_overlap?: number;
    diversity?: number;
    coverage?: number;
    freshness_days_median?: number;
    time_to_insight_sec?: number;
  };
  blind_eval?: {
    generated_at: string;
    companies_count: number;
    news_pool_size: number;
    labeled_pairs: number;
    judges: string[];
    cost_rub: number;
    agreement: {
      compared_pairs: number;
      exact_3class?: number;
      binary_relevant?: number;
      cohens_kappa_3class?: number;
      cohens_kappa_binary?: number;
    };
    ablation: Array<{
      method: string;
      "precision@5"?: number;
      "recall@5"?: number;
      "ndcg@5"?: number;
      "noise@5"?: number;
      top5_overlap?: number;
    }>;
    qleap?: {
      "precision@5"?: number;
      "recall@5"?: number;
      "ndcg@5"?: number;
      "noise@5"?: number;
      top5_overlap?: number;
    };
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
