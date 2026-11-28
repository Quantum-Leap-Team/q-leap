import type { PortfolioEventItem } from "../../types/api";
import type { RadarPeriod } from "../../store/radarStore";

export interface PortfolioView {
  period: RadarPeriod;
  filter: "all" | "multi" | "risk";
  matrixMode: "factors" | "events";
  scrollY: number;
}

export interface PortfolioInsightContext {
  eventId: string;
  eventTitle: string;
  companyId: string;
  companies: PortfolioEventItem["companies"];
  returnView: PortfolioView;
}
