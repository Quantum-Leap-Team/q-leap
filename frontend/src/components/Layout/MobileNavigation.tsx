import { Link, NavLink } from "react-router-dom";
import { CheckSquare, Home, LayoutGrid, MessageSquare, Radar } from "lucide-react";
import type { Location } from "react-router-dom";
import type { TaskRecord } from "../../types/api";
import type { Dispatch, SetStateAction } from "react";

interface MobileNavigationProps {
  location: Location;
  radarHighCount: number;
  openTasks: TaskRecord[];
  lateTasksCount: number;
  mobileMenuOpen: boolean;
  setMobileMenuOpen: Dispatch<SetStateAction<boolean>>;
  pendingCount: number;
}

export function MobileNavigation({
  location,
  radarHighCount,
  openTasks,
  lateTasksCount,
  mobileMenuOpen,
  setMobileMenuOpen,
  pendingCount,
}: MobileNavigationProps) {
  const homeActive = location.pathname === "/portfolio" || location.pathname === "/home" || location.pathname.startsWith("/home/");
  return (
    <nav className="mobile-nav" aria-label="Мобильная навигация">
      <Link
        to="/home"
        aria-current={homeActive ? "page" : undefined}
        className={`mobile-nav__item ${homeActive ? "is-active" : ""}`}
      >
        <span className="mobile-nav__ico">
          <Home size={20} aria-hidden="true" />
        </span>
        <span className="mobile-nav__lbl">Главная</span>
      </Link>

      <NavLink
        to="/radar"
        className={({ isActive }) =>
          `mobile-nav__item ${
            isActive ||
            location.pathname.startsWith("/event/") ||
            location.pathname.startsWith("/insight/") ||
            location.pathname.startsWith("/brief/")
              ? "is-active"
              : ""
          }`
        }
      >
        <span className="mobile-nav__ico">
          <Radar size={20} aria-hidden="true" />
          {radarHighCount > 0 && (
            <span className="mobile-nav__badge">{radarHighCount}</span>
          )}
        </span>
        <span className="mobile-nav__lbl">Радар</span>
      </NavLink>

      <NavLink
        to="/actions"
        className={({ isActive }) => `mobile-nav__item ${isActive ? "is-active" : ""}`}
      >
        <span className="mobile-nav__ico">
          <CheckSquare size={20} aria-hidden="true" />
          {openTasks.length > 0 && (
            <span
              className={`mobile-nav__badge ${
                lateTasksCount > 0 ? "" : "mobile-nav__badge--grey"
              }`}
            >
              {openTasks.length}
            </span>
          )}
        </span>
        <span className="mobile-nav__lbl">Действия</span>
      </NavLink>

      <NavLink
        to="/chat"
        className={({ isActive }) => `mobile-nav__item ${isActive ? "is-active" : ""}`}
      >
        <span className="mobile-nav__ico">
          <MessageSquare size={20} aria-hidden="true" />
        </span>
        <span className="mobile-nav__lbl">Чаты</span>
      </NavLink>

      <button
        type="button"
        className={`mobile-nav__item ${
          mobileMenuOpen ||
          ["/calendar", "/history", "/sources", "/quality"].some((p) =>
            location.pathname.startsWith(p)
          )
            ? "is-active"
            : ""
        }`}
        aria-expanded={mobileMenuOpen}
        aria-controls="mobileMoreSheet"
        onClick={() => setMobileMenuOpen((v) => !v)}
      >
        <span className="mobile-nav__ico">
          <LayoutGrid size={20} aria-hidden="true" />
          {pendingCount > 0 && <span className="mobile-nav__dot" />}
        </span>
        <span className="mobile-nav__lbl">Ещё</span>
      </button>
    </nav>
  );
}
