import { useEffect, useState } from "react";
import { BrandMark } from "../ui/BrandMark";
import { NavLink, useNavigate } from "react-router-dom";
import type { Location } from "react-router-dom";
import { api } from "../../api/client";
import type { CompaniesSearchResponse, TaskRecord, UserCompanyBrief } from "../../types/api";
import { useAppStore } from "../../store/useAppStore";
import { short } from "../../utils/format";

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
  const navigate = useNavigate();
  const scope = useAppStore((s) => s.scope);
  const setScope = useAppStore((s) => s.setScope);
  const companyId = useAppStore((s) => s.companyId);
  const selectCompany = useAppStore((s) => s.selectCompany);
  const setHomeMode = useAppStore((s) => s.setHomeMode);
  const [demoQuery, setDemoQuery] = useState("");
  const [demoSize, setDemoSize] = useState("");
  const [demoItems, setDemoItems] = useState<UserCompanyBrief[]>([]);
  const [demoTotal, setDemoTotal] = useState(0);
  const [demoLoading, setDemoLoading] = useState(false);

  useEffect(() => {
    if (scope !== "all") return;
    let active = true;
    setDemoLoading(true);
    const url = `/api/v2/companies?limit=40&offset=0&q=${encodeURIComponent(demoQuery.trim())}${
      demoSize ? `&size_band=${demoSize}` : "&segment=all"
    }`;
    api<CompaniesSearchResponse>(url)
      .then((r) => {
        if (!active) return;
        setDemoItems(r.items || []);
        setDemoTotal(r.total || 0);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setDemoLoading(false);
      });
    return () => {
      active = false;
    };
  }, [scope, demoQuery, demoSize]);

  const loadMoreDemo = async () => {
    if (demoLoading || demoItems.length >= demoTotal) return;
    setDemoLoading(true);
    try {
      const url = `/api/v2/companies?limit=40&offset=${demoItems.length}&q=${encodeURIComponent(demoQuery.trim())}${
        demoSize ? `&size_band=${demoSize}` : "&segment=all"
      }`;
      const r = await api<CompaniesSearchResponse>(url);
      const seen = new Set(demoItems.map((x) => x.id));
      setDemoItems((prev) => [...prev, ...(r.items || []).filter((x) => !seen.has(x.id))]);
    } catch {
      // ignore
    } finally {
      setDemoLoading(false);
    }
  };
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
          {scope === "all" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "4px 6px 2px" }}>
              <input
                type="search"
                value={demoQuery}
                onChange={(e) => setDemoQuery(e.target.value)}
                placeholder="Поиск по базе (85k)…"
                style={{
                  width: "100%",
                  fontSize: 12,
                  padding: "5px 8px",
                  borderRadius: 6,
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  color: "var(--ink)",
                }}
              />
              <select
                value={demoSize}
                onChange={(e) => setDemoSize(e.target.value)}
                aria-label="Размер бизнеса"
                style={{
                  width: "100%",
                  fontSize: 11.5,
                  padding: "4px 6px",
                  borderRadius: 6,
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  color: "var(--ink)",
                }}
              >
                <option value="">Все компании ({demoTotal.toLocaleString("ru-RU")})</option>
                <option value="large">Крупный бизнес</option>
                <option value="medium">Средний бизнес</option>
                <option value="small">Малый бизнес</option>
              </select>
              <div style={{ maxHeight: 200, overflowY: "auto", display: "flex", flexDirection: "column", gap: 2 }}>
                {demoItems.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      selectCompany(c.id);
                      setHomeMode("company");
                      if (location.pathname === "/portfolio") navigate("/radar");
                    }}
                    style={{
                      textAlign: "left",
                      padding: "4px 6px",
                      borderRadius: 6,
                      border: 0,
                      cursor: "pointer",
                      fontSize: 11.5,
                      lineHeight: 1.3,
                      background: c.id === companyId ? "var(--red-soft)" : "transparent",
                      color: c.id === companyId ? "var(--red)" : "var(--ink-2)",
                    }}
                  >
                    <div style={{ fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {short(c.demo_label || c.okved || c.id, 26)}
                    </div>
                    <div style={{ fontSize: 10.5, opacity: 0.72, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {c.id} · {c.region || "РФ"}
                    </div>
                  </button>
                ))}
                {demoItems.length < demoTotal && (
                  <button
                    type="button"
                    disabled={demoLoading}
                    onClick={loadMoreDemo}
                    style={{
                      marginTop: 4,
                      padding: "4px 6px",
                      borderRadius: 6,
                      border: "1px solid var(--border)",
                      background: "var(--surface)",
                      color: "var(--ink-2)",
                      fontSize: 11,
                      cursor: "pointer",
                    }}
                  >
                    {demoLoading ? "Загружаю…" : `Показать ещё (${demoTotal - demoItems.length})`}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </details>
    </aside>
  );
}
