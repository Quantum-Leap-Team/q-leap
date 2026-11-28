import React, { useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { track } from "../../api/client";
import { daysTo } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";
import { DesktopNavigation } from "./DesktopNavigation";
import { MobileNavigation } from "./MobileNavigation";
import { MobileMenu } from "./MobileMenu";
import { CompanyPicker } from "./CompanyPicker";

export const AppLayout: React.FC = () => {
  const location = useLocation();

  const me = useAppStore((s) => s.me);
  const role = useAppStore((s) => s.role);
  const roles = useAppStore((s) => s.roles);
  const theme = useAppStore((s) => s.theme);
  const cycleTheme = useAppStore((s) => s.cycleTheme);
  const notes = useAppStore((s) => s.notes);
  const readNote = useAppStore((s) => s.readNote);
  const tasks = useAppStore((s) => s.tasks);
  const pendingInsights = useAppStore((s) => s.pendingInsights);
  const radarHighCount = useAppStore((s) => s.radarHighCount);
  const openDrawer = useAppStore((s) => s.openDrawer);
  const closeDrawer = useAppStore((s) => s.closeDrawer);
  const drawer = useAppStore((s) => s.drawer);
  const startTour = useAppStore((s) => s.startTour);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, []);

  // Track route changes and mark matching notifications read
  useEffect(() => {
    setMobileMenuOpen(false);
    const hashHref = `#${location.pathname}`;
    readNote(hashHref);
    const segs = location.pathname.replace(/^\/+/, "").split("/");
    const page = segs[0] || "home";
    const arg = segs[1];
    if (page === "event" || page === "insight") {
      track("insight_open", {
        event_id: page === "event" ? arg : undefined,
      });
    } else {
      track("page", { page });
    }
  }, [location.pathname, readNote]);

  const unreadNotesCount = notes.filter((x) => x.unread).length;
  const openTasks = tasks.filter((x) => x.status !== "done");
  const lateTasksCount = openTasks.filter(
    (x) => x.due && daysTo(x.due) < 0
  ).length;
  const pendingCount = Object.keys(pendingInsights).length;

  return (
    <div className="layout">
      <DesktopNavigation
        location={location}
        radarHighCount={radarHighCount}
        openTasks={openTasks}
        lateTasksCount={lateTasksCount}
        pendingCount={pendingCount}
        startTour={startTour}
      />

      <div className="main">
        <header className="topbar">
          <a
            className="topbar__logo"
            href="#/home"
            aria-label="Альфа-Бизнес, главная"
          >
            <span className="alfa-logo__mark" aria-hidden="true">
              A
            </span>
          </a>
          <div className="topbar__sp" />

          <button
            className="icon-btn"
            id="themeBtn"
            type="button"
            aria-label="Тема оформления"
            title={`Тема: ${
              theme === "auto"
                ? "как в системе"
                : theme === "dark"
                ? "тёмная"
                : "светлая"
            }`}
            onClick={cycleTheme}
          >
            <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z" />
            </svg>
          </button>

          <button
            className="icon-btn"
            id="bellBtn"
            type="button"
            aria-label="Уведомления"
            onClick={() =>
              drawer?.kind === "notifications"
                ? closeDrawer()
                : openDrawer({
                    kind: "notifications",
                    title: "Уведомления",
                    eyebrow: "Альфа-Бизнес",
                  })
            }
          >
            <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4zm4 4h4" />
            </svg>
            {unreadNotesCount > 0 && (
              <span id="bellCount" className="icon-btn__count">
                {unreadNotesCount}
              </span>
            )}
          </button>

          {/* Единый переключатель компании (и холдинга) */}
          <CompanyPicker />

          {/* User Pill */}
          <button
            type="button"
            className="user-pill"
            title={`${me?.user?.name || ""}, ${
              roles[role] || me?.role_label || ""
            }. Нажмите, чтобы сменить пользователя`}
            onClick={() =>
              openDrawer({
                kind: "user",
                title: me?.user?.name || "Пользователь",
                eyebrow: "Пользователь интернет-банка",
              })
            }
          >
            <span className="user-pill__ava" id="userAva" aria-hidden="true">
              {me?.user?.initials || "ИВ"}
            </span>
            <span className="user-pill__name" id="userName">
              {me?.user?.short || "Иванов В. П."}
            </span>
          </button>
        </header>

        <main id="view" className="app" tabIndex={-1}>
          <Outlet />
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (<= 768px, standard banking app navigation) */}
      <MobileNavigation
        location={location}
        radarHighCount={radarHighCount}
        openTasks={openTasks}
        lateTasksCount={lateTasksCount}
        mobileMenuOpen={mobileMenuOpen}
        setMobileMenuOpen={setMobileMenuOpen}
        pendingCount={pendingCount}
      />

      {/* Mobile "Ещё" Bottom Sheet */}
      {<MobileMenu
        mobileMenuOpen={mobileMenuOpen}
        setMobileMenuOpen={setMobileMenuOpen}
        openDrawer={openDrawer}
        me={me}
        roles={roles}
        role={role}
        pendingCount={pendingCount}
        cycleTheme={cycleTheme}
        theme={theme}
        startTour={startTour}
      />}
    </div>
  );
};
