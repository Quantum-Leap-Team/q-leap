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
