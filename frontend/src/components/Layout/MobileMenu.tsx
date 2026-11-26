import { NavLink } from "react-router-dom";
import {
  Calendar,
  CheckCircle2,
  Clock,
  LayoutGrid,
  Moon,
  Play,
  Radio,
  Sun,
  X,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { DrawerState } from "../../store/useAppStore";
import type { UserMeResponse } from "../../types/api";

interface MobileMenuProps {
  mobileMenuOpen: boolean;
  setMobileMenuOpen: Dispatch<SetStateAction<boolean>>;
  openDrawer: (drawer: DrawerState) => void;
  me: UserMeResponse | null;
  roles: Record<string, string>;
  role: string;
  pendingCount: number;
  cycleTheme: () => void;
  theme: "auto" | "light" | "dark";
  startTour: () => void;
}

export function MobileMenu({
  mobileMenuOpen,
  setMobileMenuOpen,
  openDrawer,
  me,
  roles,
  role,
  pendingCount,
  cycleTheme,
  theme,
  startTour,
}: MobileMenuProps) {
  return (
    <>
      {mobileMenuOpen && (
        <div
          className="mobile-sheet"
          id="mobileMoreSheet"
          role="dialog"
          aria-modal="true"
          aria-label="Все разделы"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <div className="mobile-sheet__panel">
            <div className="mobile-sheet__handle" aria-hidden="true" />
            <div className="mobile-sheet__head">
              <button
                type="button"
                className="mobile-sheet__user"
                onClick={() => {
                  setMobileMenuOpen(false);
                  openDrawer({
                    kind: "user",
                    title: me?.user?.name || "Пользователь",
                    eyebrow: "Пользователь интернет-банка",
                  });
                }}
              >
                <span className="user-pill__ava" aria-hidden="true">
                  {me?.user?.initials || "ИВ"}
                </span>
                <span className="mobile-sheet__user-txt">
                  <b>{me?.user?.short || "Иванов В. П."}</b>
                  <small>{roles[role] || me?.role_label || "Сменить пользователя"}</small>
                </span>
              </button>
              <button
                type="button"
                className="mobile-sheet__close"
                aria-label="Закрыть меню"
                onClick={() => setMobileMenuOpen(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="mobile-sheet__grid">
              <NavLink
                to="/calendar"
                className={({ isActive }) =>
                  `mobile-sheet__tile ${isActive ? "is-active" : ""}`
                }
              >
                <Calendar size={19} aria-hidden="true" />
                <span>Календарь</span>
              </NavLink>
              <NavLink
                to="/history"
                className={({ isActive }) =>
                  `mobile-sheet__tile ${isActive ? "is-active" : ""}`
                }
              >
                <Clock size={19} aria-hidden="true" />
                <span>История отчётов</span>
                {pendingCount > 0 && <span className="side-nav__bg" />}
              </NavLink>
              <NavLink
                to="/portfolio"
                className={({ isActive }) =>
                  `mobile-sheet__tile ${isActive ? "is-active" : ""}`
                }
              >
                <LayoutGrid size={19} aria-hidden="true" />
                <span>Все компании</span>
              </NavLink>
            </div>

            <div className="mobile-sheet__sec">Для команды банка</div>
            <div className="mobile-sheet__grid">
              <NavLink
                to="/sources"
                className={({ isActive }) =>
                  `mobile-sheet__tile mobile-sheet__tile--muted ${
                    isActive ? "is-active" : ""
                  }`
                }
              >
                <Radio size={18} aria-hidden="true" />
                <span>Источники</span>
              </NavLink>
              <NavLink
                to="/quality"
                className={({ isActive }) =>
                  `mobile-sheet__tile mobile-sheet__tile--muted ${
                    isActive ? "is-active" : ""
                  }`
                }
              >
                <CheckCircle2 size={18} aria-hidden="true" />
                <span>Качество и бюджет</span>
              </NavLink>
            </div>

            <div className="mobile-sheet__foot">
              <button
                type="button"
                className="btn btn--ghost btn--small"
                onClick={cycleTheme}
              >
                {theme === "light" ? (
                  <Sun size={15} aria-hidden="true" />
                ) : (
                  <Moon size={15} aria-hidden="true" />
                )}
                Тема: {theme === "auto" ? "авто" : theme === "dark" ? "тёмная" : "светлая"}
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--small"
                onClick={() => {
                  setMobileMenuOpen(false);
                  startTour();
                }}
              >
                <Play size={14} aria-hidden="true" /> Тур по сервису
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
