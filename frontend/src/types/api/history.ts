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
