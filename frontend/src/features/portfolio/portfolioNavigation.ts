import type { PortfolioEventItem } from "../../types/api";
import type { RadarPeriod } from "../../store/radarStore";

export type PortfolioMatrixMode = "factors" | "events";

export interface PortfolioMatrixSelection {
  companyId: string;
  columnId: string;
}

export interface PortfolioMatrixState {
  open: boolean;
  mode: PortfolioMatrixMode;
  expanded: boolean;
  cell: PortfolioMatrixSelection | null;
  scrollLeft: number;
}

export interface PortfolioView {
  userId: string;
  period: RadarPeriod;
  filter: "all" | "multi" | "risk";
  openSignalId: string | null;
  matrix: PortfolioMatrixState;
  scrollY: number;
}

export interface PortfolioInsightContext {
  eventId: string;
  eventTitle: string;
  companyId: string;
  companies: PortfolioEventItem["companies"];
  returnView: PortfolioView;
}
