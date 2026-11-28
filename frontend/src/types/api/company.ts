export interface UserCompanyBrief {
  id: string;
  demo_label?: string;
  okved?: string;
  okved_code?: string;
  size_band?: string;
  region?: string;
  revenue?: number;
  revenue_fmt?: string;
  group_size?: number;
  is_group_head?: boolean;
  group_revenue_fmt?: string;
}

export interface UserMeResponse {
  user: {
    id: string;
    name: string;
    short: string;
    initials: string;
  };
  role: string;
  role_label: string;
  auth: string;
  companies: UserCompanyBrief[];
}

export interface CompaniesSearchResponse {
  items: UserCompanyBrief[];
  total: number;
}

export interface CompanyGroupMember {
  id: string;
  okved?: string;
  sector?: string;
  section_name?: string;
}

export interface ProfileOverrides {
  has_credit?: boolean;
  floating_rate?: boolean;
  has_fts?: boolean;
  has_china_fts?: boolean;
  has_deposits?: boolean;
  trade_mode?: "domestic" | "import" | "export" | "both";
  currencies?: string[];
  trade_countries?: string[];
  import_share_pct?: number;
  fx_revenue_share_pct?: number;
  key_costs?: string[];
  note?: string;
}

export interface CompanyDetail {
  id: string;
  demo_label?: string;
  okved: string;
  okved_code: string;
  region: string;
  city?: string;
  cl_type?: string;
  workers?: string;
  stage?: string;
  size_band?: string;
  revenue: number | null;
  revenue_fmt: string;
  is_large_business?: boolean;
  effective_revenue?: number;
  effective_revenue_basis?: "company" | "group" | "none" | string;
  fts_countries: string[];
  products: string[];
  user_overrides?: ProfileOverrides;
  has_user_overrides?: boolean;
  profile_flags?: Record<string, unknown>;
  group: {
    revenue?: number | null;
    size: number;
    revenue_fmt: string;
    members: CompanyGroupMember[];
  };
}

export interface CompanyPayments {
  incoming_fmt: string;
  unique_payers: number;
  outgoing_fmt: string;
  unique_beneficiaries: number;
}

export interface CompanyExposure {
  factor: string;
  label: string;
  short?: string;
  weight?: number;
  direction?: string;
}

export interface CounterpartyNode {
  id: string;
  okved?: string;
  okved_code?: string;
  section_name?: string;
  share?: number | null;
}

export interface CompanyContextResponse {
  company: CompanyDetail;
  payments: CompanyPayments;
  exposures: CompanyExposure[];
  features?: Array<{ key: string; label?: string; value?: unknown }>;
  role?: string | null;
  role_label?: string | null;
  role_focus?: string | null;
  data_quality: string[];
  counterparties: {
    graph_source?: string;
    suppliers: CounterpartyNode[];
    customers: CounterpartyNode[];
  };
}
