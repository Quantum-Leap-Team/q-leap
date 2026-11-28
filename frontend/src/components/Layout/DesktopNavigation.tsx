import { Link, NavLink } from "react-router-dom";
import type { Location } from "react-router-dom";
import type { TaskRecord } from "../../types/api";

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
  const homeActive = location.pathname === "/portfolio" || location.pathname === "/home" || location.pathname.startsWith("/home/");
  return (
    <aside className="side" aria-label="Меню">
      <a className="alfa-logo" href="#/home" aria-label="Альфа-Бизнес, главная">
        <span className="alfa-logo__mark" aria-hidden="true">
          A
        </span>
        <span className="alfa-logo__text">Альфа-Бизнес</span>
      </a>

      <nav className="side-nav" aria-label="Разделы">
        <Link
          to="/home"
          data-route="home"
          aria-current={homeActive ? "page" : undefined}
          className={`side-nav__item ${homeActive ? "side-nav__item--active" : ""}`}
        >
          <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
          </svg>
          <span>Главная</span>
        </Link>

        <div className="side-nav__sep" />

        <NavLink
          to="/radar"
          data-route="radar"
          className={({ isActive }) =>
            `side-nav__item ${
              isActive ||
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
          <span className="badge-new">Новое</span>
          {radarHighCount > 0 && (
            <span id="radarCount" className="side-nav__count">
              {radarHighCount}
            </span>
          )}
        </NavLink>

        <NavLink
          to="/actions"
          data-route="actions"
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

      <details
        className="side-jury"
        open={location.pathname === "/sources" || location.pathname === "/quality"}
      >
        <summary className="side-jury__sum">Демо и метрики жюри</summary>
        <div className="side-jury__body">
          <NavLink
            to="/sources"
            data-route="sources"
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

          <button
            className="tour-btn side-jury__tour"
            id="tourBtn"
            type="button"
            onClick={() => startTour()}
          >
            ▶ Тур по сервису
          </button>
        </div>
      </details>
    </aside>
  );
}
