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
  type?: string;
  source?: string;
  date?: string;
  event_id?: string;
  link?: string;
}

export interface AssistResponse {
  answer: string;
  mode?: "llm" | "retrieval";
  sources: AssistSourceItem[];
}
