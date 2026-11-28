export interface CalendarEventItem {
  date: string;
  kind: "cbr" | "norm" | "task" | "remind" | string;
  title: string;
  note?: string;
  event_id?: string;
  task_id?: number;
  reminder_id?: number;
  late?: boolean;
  applicability_confirmed?: boolean;
  company_relevant?: boolean;
  company_reason?: string;
  relevance?: number;
  demo?: boolean;
}

export interface CalendarResponse {
  company_id: string;
  today: string;
  horizon_days: number;
  source_url?: string;
  source_available?: boolean;
  items: CalendarEventItem[];
}
