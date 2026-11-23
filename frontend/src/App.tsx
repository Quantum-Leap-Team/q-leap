import React, { useEffect, useState } from "react";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, track } from "./api/client";
import type {
  BankRequestRecord,
  InsightReport,
  StatusResponse,
  TaskRecord,
  UserMeResponse,
} from "./types/api";
import { isoNow, short } from "./utils/format";
import { useAppStore } from "./store/useAppStore";
import { AppLayout } from "./components/Layout/AppLayout";
import { LoginModal } from "./components/Modals/LoginModal";
import { GlobalDrawer } from "./components/Modals/GlobalDrawer";
import {
  FloatingChat,
  ServiceTourOverlay,
  ToastBanner,
} from "./components/Modals/FloatingChatAndTour";
import { HomePage } from "./pages/HomePage";
import { RadarPage } from "./pages/RadarPage";
import { PortfolioPage } from "./pages/PortfolioPage";
import { InsightPage } from "./pages/InsightPage";
import { BriefPage } from "./pages/BriefPage";
import { DigestPage } from "./pages/DigestPage";
import { ForecastsPage } from "./pages/ForecastsPage";
import { ActionsPage } from "./pages/ActionsPage";
import { CalendarPage } from "./pages/CalendarPage";
import { ChatPage } from "./pages/ChatPage";
import { SearchPage } from "./pages/SearchPage";
import { HistoryPage } from "./pages/HistoryPage";
import { SourcesPage } from "./pages/SourcesPage";
import { QualityPage } from "./pages/QualityPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 25_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const AppShell: React.FC = () => {
  const token = useAppStore((s) => s.token);
  const me = useAppStore((s) => s.me);
  const setMe = useAppStore((s) => s.setMe);
  const setStatus = useAppStore((s) => s.setStatus);
  const setFactors = useAppStore((s) => s.setFactors);
  const setTasksAndRequests = useAppStore((s) => s.setTasksAndRequests);
  const pendingInsights = useAppStore((s) => s.pendingInsights);
  const removePendingInsight = useAppStore((s) => s.removePendingInsight);
  const addNote = useAppStore((s) => s.addNote);
  const showToast = useAppStore((s) => s.showToast);

  const [bootError, setBootError] = useState("");
  const [booting, setBooting] = useState(true);

  const bootstrapSession = async () => {
    setBooting(true);
    setBootError("");
    try {
      const st = await api<StatusResponse>("/api/v2/status");
      setStatus(st);
      if (!useAppStore.getState().token) {
        setBooting(false);
        return;
      }
      const [meRes, factorsRes] = await Promise.all([
        api<UserMeResponse>("/api/v2/me"),
        api<Record<string, { label?: string; short?: string }>>(
          "/api/v2/factors"
        ).catch(() => ({})),
      ]);
      setMe(meRes);
      setFactors(factorsRes);

      Promise.all([
        api<{ tasks: TaskRecord[] }>("/api/v2/tasks"),
        api<{ items: BankRequestRecord[] }>("/api/v2/requests"),
      ])
        .then(([t, r]) => setTasksAndRequests(t.tasks, r.items))
        .catch(() => {});
    } catch (e) {
      setBootError((e as Error).message);
    } finally {
      setBooting(false);
    }
  };

  useEffect(() => {
    bootstrapSession();
  }, [token]);

  // Global PDF click tracking & seen timestamp persistence
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('a[href*="/pdf"], #reportBtn')) {
        track("pdf");
      }
    };
    const markSeen = () => {
      try {
        localStorage.setItem("qleap.seen", isoNow());
      } catch {
        // ignore
      }
    };
    const onVisChange = () => {
      if (document.visibilityState === "hidden") markSeen();
    };
    document.addEventListener("click", onDocClick);
    window.addEventListener("pagehide", markSeen);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      document.removeEventListener("click", onDocClick);
      window.removeEventListener("pagehide", markSeen);
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, []);

  // Background pending insights polling
  useEffect(() => {
    const ids = Object.keys(pendingInsights);
    if (!ids.length) return;
    const timer = setInterval(async () => {
      for (const id of ids) {
        const meta = pendingInsights[id];
        if (!meta) continue;
        if (Date.now() - meta.t > 240_000) {
          removePendingInsight(id);
          continue;
        }
        try {
          const d = await api<InsightReport>(
            `/api/v2/insights/${encodeURIComponent(id)}`
          );
          if (d.status !== "draft") {
            removePendingInsight(id);
            const onSamePage = window.location.hash.includes(id);
            if (!onSamePage) {
              showToast(
                `Полный разбор готов: ${short(
                  meta.title || d.headline || "",
                  60
                )}`,
                false,
                { label: "Открыть", href: `#/insight/${id}` }
              );
            }
            addNote(
              `Разбор готов: ${short(d.headline || meta.title || "", 110)}`,
              `#/insight/${id}`
            );
          }
        } catch {
          // continue
        }
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [pendingInsights, removePendingInsight, showToast, addNote]);

  if (bootError) {
    return (
      <div style={{ padding: 40, maxWidth: 640, margin: "0 auto" }}>
        <div className="state state--error" role="alert">
          <h3>Не удалось загрузить данные</h3>
          <p>Сервис недоступен: {bootError}. Проверьте, что backend запущен.</p>
          <button
            className="btn"
            type="button"
            onClick={() => bootstrapSession()}
          >
            Повторить
          </button>
        </div>
      </div>
    );
  }

  if (!token) {
    return <LoginModal onSuccess={() => bootstrapSession()} />;
  }

  if (booting || !me) {
    return (
      <div style={{ padding: 40 }}>
        <div className="skeleton-row skeleton-row--s" />
        <div className="skeleton-row skeleton-row--l" />
        <div className="skeleton-row" />
      </div>
    );
  }

  return (
    <>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<Navigate to="/home" replace />} />
          <Route path="/home" element={<HomePage />} />
          <Route path="/radar" element={<RadarPage />} />
          <Route path="/portfolio" element={<PortfolioPage />} />
          <Route path="/event/:id" element={<InsightPage mode="event" />} />
          <Route path="/insight/:id" element={<InsightPage mode="insight" />} />
          <Route path="/brief/:id" element={<BriefPage />} />
          <Route path="/digest" element={<DigestPage />} />
          <Route path="/forecasts" element={<ForecastsPage />} />
          <Route path="/actions" element={<ActionsPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/sources" element={<SourcesPage />} />
          <Route path="/quality" element={<QualityPage />} />
          <Route path="*" element={<Navigate to="/home" replace />} />
        </Route>
      </Routes>
      <FloatingChat />
      <GlobalDrawer />
      <ServiceTourOverlay />
      <ToastBanner />
    </>
  );
};

export const App: React.FC = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <HashRouter>
        <AppShell />
      </HashRouter>
    </QueryClientProvider>
  );
};

export default App;
