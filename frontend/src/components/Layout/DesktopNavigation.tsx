import { BrandMark } from "../ui/BrandMark";
import { NavLink } from "react-router-dom";
import type { Location } from "react-router-dom";
import type { TaskRecord } from "../../types/api";
import { useAppStore } from "../../store/useAppStore";

interface DesktopNavigationProps {
  location: Location;
  radarHighCount: number;
  openTasks: TaskRecord[];
  lateTasksCount: number;
  pendingCount: number;
  startTour: () => void;
}

export function DesktopNavigation({
  location,
  radarHighCount,
  openTasks,
  lateTasksCount,
  pendingCount,
  startTour,
}: DesktopNavigationProps) {
  const scope = useAppStore((s) => s.scope);
  const setScope = useAppStore((s) => s.setScope);
  return (
    <aside className="side" aria-label="Меню">
      <a className="alfa-logo" href="#/home" aria-label="Альфа-Бизнес, главная">
        <BrandMark />
        <span className="alfa-logo__text">Альфа-Бизнес</span>
      </a>

      <nav className="side-nav" aria-label="Разделы">
        <NavLink
          to="/home"
          data-route="radar"
          aria-label="Бизнес-радар"
          className={({ isActive }) =>
            `side-nav__item ${
              isActive ||
              location.pathname === "/radar" ||
              location.pathname === "/portfolio" ||
              location.pathname.startsWith("/event/") ||
              location.pathname.startsWith("/insight/") ||
              location.pathname.startsWith("/brief/")
                ? "side-nav__item--active"
                : ""
            }`
          }
        >
          <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18Zm0-5a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm0-4 6-6" />
          </svg>
          <span>Бизнес-радар</span>
          {radarHighCount > 0 && (
            <span id="radarCount" className="side-nav__count">
              {radarHighCount}
            </span>
          )}
        </NavLink>

        <NavLink
          to="/actions"
          data-route="actions"
          aria-label="Мои действия"
          className={({ isActive }) =>
            `side-nav__item ${isActive ? "side-nav__item--active" : ""}`
          }
        >
          <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 6h3l2 2 4-4M4 12h16M4 18h16" />
          </svg>
          <span>Мои действия</span>
          {openTasks.length > 0 && (
            <span
              id="actCount"
              className={`side-nav__count side-nav__count--grey ${
                lateTasksCount > 0 ? "side-nav__count--late" : ""
              }`}
              title={
                lateTasksCount > 0
                  ? `Открытых: ${openTasks.length}, срок прошёл: ${lateTasksCount}`
                  : `Открытых: ${openTasks.length}`
              }
            >
              {openTasks.length}
            </span>
          )}
        </NavLink>

        <NavLink
          to="/calendar"
          data-route="calendar"
          aria-label="Календарь"
          className={({ isActive }) =>
            `side-nav__item ${isActive ? "side-nav__item--active" : ""}`
          }
        >
          <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4" />
          </svg>
          <span>Календарь</span>
        </NavLink>

        <NavLink
          to="/chat"
          data-route="chat"
          aria-label="Чаты"
          className={({ isActive }) =>
            `side-nav__item ${isActive ? "side-nav__item--active" : ""}`
          }
        >
          <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 5h16v11H9l-5 4z" />
          </svg>
          <span>Чаты</span>
        </NavLink>

        <NavLink
          to="/history"
          data-route="history"
          aria-label="История отчётов"
          className={({ isActive }) =>
            `side-nav__item ${isActive ? "side-nav__item--active" : ""}`
          }
        >
          <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 7v5l3 2M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18Z" />
          </svg>
          <span>История отчётов</span>
          {pendingCount > 0 && (
            <span
              id="bgPill"
              className="side-nav__bg"
              title={
                pendingCount > 1
                  ? `AI готовит отчёты: ${pendingCount}`
                  : "AI уточняет разбор"
              }
            />
          )}
        </NavLink>
      </nav>

      <button
        className="side-nav__item"
        id="tourBtn"
        type="button"
        style={{ width: "100%", border: 0, background: "transparent", cursor: "pointer", marginTop: "auto", marginBottom: 4 }}
        onClick={() => startTour()}
      >
        <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 5v14l11-7z" />
        </svg>
        <span>Тур по сервису</span>
      </button>

      <details
        className="side-jury"
        style={{ marginTop: 0 }}
        open={location.pathname === "/sources" || location.pathname === "/quality"}
      >
        <summary className="side-jury__sum">Демо и метрики жюри</summary>
        <div className="side-jury__body">
          <NavLink
            to="/sources"
            data-route="sources"
            aria-label="Источники новостей"
            className={({ isActive }) =>
              `side-nav__item side-nav__item--muted ${
                isActive ? "side-nav__item--active" : ""
              }`
            }
          >
            <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 19a14 14 0 0 0-1-14M9 17a9 9 0 0 0-1-9M13 15a4 4 0 0 0 0-5" />
            </svg>
            <span>Источники новостей</span>
          </NavLink>

          <NavLink
            to="/quality"
            data-route="quality"
            aria-label="Качество и бюджет"
            className={({ isActive }) =>
              `side-nav__item side-nav__item--muted ${
                isActive ? "side-nav__item--active" : ""
              }`
            }
          >
            <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 12.5 9 17 20 6" />
            </svg>
            <span>Качество и бюджет</span>
          </NavLink>

          <label
            className="side-nav__item side-nav__item--muted"
            style={{ cursor: "pointer", fontSize: 12.5, gap: 8 }}
          >
            <input
              type="checkbox"
              id="scopeAll"
              checked={scope === "all"}
              onChange={(e) => setScope(e.target.checked ? "all" : "mine")}
            />
            <span>Демо-компании базы</span>
          </label>
        </div>
      </details>
    </aside>
  );
}
