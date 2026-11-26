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
