import { Navigate, Route, Routes } from "react-router-dom";
import { AppLayout } from "../components/Layout/AppLayout";
import { HoldingHome } from "../features/home/HoldingHome";
import { HoldingAnalyticsPage } from "../pages/HoldingAnalyticsPage";
import { RadarPage } from "../pages/RadarPage";
import { InsightPage } from "../pages/InsightPage";
import { BriefPage } from "../pages/BriefPage";
import { ActionsPage } from "../pages/ActionsPage";
import { CalendarPage } from "../pages/CalendarPage";
import { RateMeetingPage } from "../pages/RateMeetingPage";
import { ChatPage } from "../pages/ChatPage";
import { HistoryPage } from "../pages/HistoryPage";
import { SourcesPage } from "../pages/SourcesPage";
import { QualityPage } from "../pages/QualityPage";
import { useAppStore } from "../store/useAppStore";

function RadarRoute() {
  const homeMode = useAppStore((state) => state.homeMode);
  const role = useAppStore((state) => state.role);
  return homeMode === "holding" && role === "owner" ? <HoldingHome /> : <RadarPage />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<Navigate to="/radar" replace />} />
        <Route path="/home" element={<Navigate to="/radar" replace />} />
        <Route path="/home/rate/:date" element={<RateMeetingPage section="home" />} />
        <Route path="/radar" element={<RadarRoute />} />
        <Route path="/portfolio" element={<HoldingAnalyticsPage />} />
        <Route path="/event/:id" element={<InsightPage mode="event" />} />
        <Route path="/insight/:id" element={<InsightPage mode="insight" />} />
        <Route path="/brief/:id" element={<BriefPage />} />
        <Route path="/digest" element={<Navigate to="/radar" replace />} />
        <Route path="/forecasts" element={<Navigate to="/radar" replace />} />
        <Route path="/actions" element={<ActionsPage />} />
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/calendar/rate/:date" element={<RateMeetingPage section="calendar" />} />
        <Route path="/chat" element={<ChatPage />} />
        <Route path="/search" element={<Navigate to="/radar" replace />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/sources" element={<SourcesPage />} />
        <Route path="/quality" element={<QualityPage />} />
        <Route path="*" element={<Navigate to="/home" replace />} />
      </Route>
    </Routes>
  );
}
