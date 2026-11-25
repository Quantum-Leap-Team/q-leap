import React, { useEffect, useState } from "react";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, ApiError } from "./api/client";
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
import { ActionsPage } from "./pages/ActionsPage";
import { CalendarPage } from "./pages/CalendarPage";
import { ChatPage } from "./pages/ChatPage";
import { HistoryPage } from "./pages/HistoryPage";
import { SourcesPage } from "./pages/SourcesPage";
import { QualityPage } from "./pages/QualityPage";
import { DigestPage } from "./pages/DigestPage";
import { ForecastsPage } from "./pages/ForecastsPage";
import { SearchPage } from "./pages/SearchPage";

const DemoOnly = () => (
  <div className="state">
    <h2>Раздел доступен в демонстрационном режиме</h2>
    <a className="btn" href="#/radar">В Бизнес-радар</a>
  </div>
);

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
  const demoTools = useAppStore((s) => s.status?.demo_tools);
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
      const session = useAppStore.getState();
      if (!session.token) return;
      const st = await api<StatusResponse>("/api/v2/status");
      if (useAppStore.getState().token !== session.token) return;
      setStatus(st);
      if (!st.demo_tools) {
        session.setScope("mine");
        session.setDemo(false);
      }
      const [meRes, factorsRes] = await Promise.all([
        api<UserMeResponse>("/api/v2/me"),
        api<Record<string, { label?: string; short?: string }>>(
          "/api/v2/factors"
        ).catch(() => ({})),
      ]);
      if (useAppStore.getState().token !== session.token) return;
      setMe(meRes);
      setFactors(factorsRes);

      Promise.all([
        api<{ tasks: TaskRecord[] }>("/api/v2/tasks"),
        api<{ items: BankRequestRecord[] }>("/api/v2/requests"),
      ])
        .then(([t, r]) => {
          if (useAppStore.getState().token === session.token) setTasksAndRequests(t.tasks, r.items);
        })
        .catch(() => {});
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        useAppStore.getState().setToken("");
      } else {
        setBootError((e as Error).message);
      }
    } finally {
      setBooting(false);
    }
  };

  useEffect(() => {
    queryClient.clear();
    bootstrapSession();
  }, [token]);

  // Отмечаем последнее посещение.
  useEffect(() => {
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
    window.addEventListener("pagehide", markSeen);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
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
    return <LoginModal />;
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
          <Route path="/sources" element={demoTools ? <SourcesPage /> : <DemoOnly />} />
          <Route path="/quality" element={demoTools ? <QualityPage /> : <DemoOnly />} />
          <Route path="*" element={<Navigate to="/home" replace />} />
        </Route>
      </Routes>
      <FloatingChat />
      <GlobalDrawer />
      {demoTools && <ServiceTourOverlay />}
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
