export interface StatusResponse {
  status: string;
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
