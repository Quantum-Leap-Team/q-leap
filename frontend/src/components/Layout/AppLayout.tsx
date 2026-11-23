import React, { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Calendar,
  CheckCircle2,
  CheckSquare,
  Clock,
  Home,
  LayoutGrid,
  Mail,
  MessageSquare,
  Moon,
  Play,
  Radar,
  Radio,
  Search,
  Sun,
  TrendingUp,
  X,
} from "lucide-react";
import { api, track } from "../../api/client";
import type {
  CompaniesSearchResponse,
  PortfolioResponse,
  UserCompanyBrief,
} from "../../types/api";
import { daysTo, plural, RISK_LVL, short } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";

const SIZE_LABELS: Record<string, string> = {
  large: "крупный",
  medium: "средний",
  small: "малый",
};

export const CompanyStrip: React.FC<{ activeMode: "company" | "all" }> = ({
  activeMode,
}) => {
  const navigate = useNavigate();
  const me = useAppStore((s) => s.me);
  const companyId = useAppStore((s) => s.companyId);
  const setCompanyId = useAppStore((s) => s.setCompanyId);
  const period = useAppStore((s) => s.period);
  const demo = useAppStore((s) => s.demo);
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const { data: pf } = useQuery({
    queryKey: ["portfolio-strip", period, demo],
    enabled: Boolean(me),
    queryFn: () =>
      api<PortfolioResponse>(
        `/api/v2/portfolio?period=${
          period === "hour" ? "day" : period
        }&demo=${demo}&limit=60`
      ),
  });

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("click", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("click", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, []);

  if (!me) return null;

  const active = activeMode === "all" ? "all" : companyId;
  const comps: UserCompanyBrief[] = [...me.companies];
  if (active !== "all" && !comps.some((c) => c.id === active)) {
    comps.push({ id: active, demo_label: `${active} · демо` });
  }

  const stat = (id: string) => pf?.companies?.find((c) => c.id === id);
  const getName = (c: UserCompanyBrief) => c.demo_label || c.okved || c.id;
  const fmtRisks = (n: number) =>
    n ? `${n} ${plural(n, "риск", "риска", "рисков")}` : "рисков нет";

  const cur = comps.find((c) => c.id === active);
  const st = cur ? stat(cur.id) : undefined;

  return (
    <div id="strip" className="strip">
      <div className="cpick">
        <span className="cpick__label">Компания</span>
        <div className="cpick__wrap" ref={wrapRef}>
          <button
            className="cpick__btn"
            id="cpickBtn"
            type="button"
            aria-haspopup="listbox"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            {cur ? (
              <>
                {st && <span className={`dot dot--${st.risk.level}`} />}
                <b>{getName(cur)}</b>
                <span className="cpick__sub">
                  {cur.id}
                  {st
                    ? ` · ${(RISK_LVL[st.risk.level]?.[0] || "").toLowerCase()} · ${fmtRisks(
                        st.risks
                      )}`
                    : ""}
                </span>
              </>
            ) : (
              <>
                <b>Все мои компании</b>
                <span className="cpick__sub">
                  сводная лента · {comps.length}
                </span>
              </>
            )}
            <span className="cpick__chev" aria-hidden="true">
              ▾
            </span>
          </button>

          {menuOpen && (
            <div
              className="cpick__menu"
              id="cpickMenu"
              role="listbox"
              aria-label="Компании"
            >
              <button
                type="button"
                className={`cpick__item ${active === "all" ? "is-on" : ""}`}
                role="option"
                aria-selected={active === "all"}
                onClick={() => {
                  setMenuOpen(false);
                  navigate("/portfolio");
                }}
              >
                <span className="cpick__ico">
                  <LayoutGrid size={15} aria-hidden="true" />
                </span>
                <span>
                  <b>Все мои компании</b>
                  <small>
                    Сводная лента: событие один раз — влияние на каждую компанию
                  </small>
                </span>
              </button>
              <div className="cpick__sep">Мои компании · {comps.length}</div>
              {comps.map((c) => {
                const x = stat(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`cpick__item ${active === c.id ? "is-on" : ""}`}
                    role="option"
                    aria-selected={active === c.id}
                    onClick={() => {
                      setMenuOpen(false);
                      setCompanyId(c.id);
                      navigate("/radar");
                    }}
                  >
                    <span className="cpick__ico">
                      {x && <span className={`dot dot--${x.risk.level}`} />}
                    </span>
                    <span>
                      <b>{getName(c)}</b>
                      <small>
                        {c.id}
                        {x
                          ? ` · ${(
                              RISK_LVL[x.risk.level]?.[0] || ""
                            ).toLowerCase()}`
                          : ""}
                      </small>
                    </span>
                    {x && (
                      <span
                        className={`cpick__n ${
                          x.risks ? "" : "cpick__n--zero"
                        }`}
                      >
                        {fmtRisks(x.risks)}
                      </span>
                    )}
                    {active === c.id && (
                      <span className="cpick__ok" aria-hidden="true">
                        ✓
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {active !== "all" && (
          <button
            className="btn btn--ghost btn--small cpick__all"
            type="button"
            onClick={() => navigate("/portfolio")}
          >
            Все компании
          </button>
        )}
      </div>
    </div>
  );
};

export const AppLayout: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();

  const me = useAppStore((s) => s.me);
  const role = useAppStore((s) => s.role);
  const roles = useAppStore((s) => s.roles);
  const companyId = useAppStore((s) => s.companyId);
  const setCompanyId = useAppStore((s) => s.setCompanyId);
  const scope = useAppStore((s) => s.scope);
  const setScope = useAppStore((s) => s.setScope);
  const theme = useAppStore((s) => s.theme);
  const cycleTheme = useAppStore((s) => s.cycleTheme);
  const notes = useAppStore((s) => s.notes);
  const readNote = useAppStore((s) => s.readNote);
  const tasks = useAppStore((s) => s.tasks);
  const pendingInsights = useAppStore((s) => s.pendingInsights);
  const radarHighCount = useAppStore((s) => s.radarHighCount);
  const openDrawer = useAppStore((s) => s.openDrawer);
  const startTour = useAppStore((s) => s.startTour);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [compSearch, setCompSearch] = useState("");
  const [compSize, setCompSize] = useState("large");
  const [demoItems, setDemoItems] = useState<UserCompanyBrief[]>([]);
  const [demoTotal, setDemoTotal] = useState(0);
  const [demoLoading, setDemoLoading] = useState(false);
  const [knownCompanies, setKnownCompanies] = useState<
    Record<string, UserCompanyBrief>
  >({});

  const pickerRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (me?.companies) {
      const map: Record<string, UserCompanyBrief> = {};
      me.companies.forEach((c) => {
        map[c.id] = c;
      });
      setKnownCompanies((prev) => ({ ...prev, ...map }));
    }
  }, [me]);

  useEffect(() => {
    if (companyId && !knownCompanies[companyId]) {
      api<CompaniesSearchResponse>(
        `/api/v2/companies?q=${encodeURIComponent(companyId)}&limit=1`
      )
        .then((r) => {
          if (r.items?.[0]) {
            setKnownCompanies((prev) => ({
              ...prev,
              [companyId]: r.items[0],
            }));
          }
        })
        .catch(() => {});
    }
  }, [companyId, knownCompanies]);

  // Fetch demo companies when scope === "all"
  useEffect(() => {
    if (scope !== "all") return;
    let active = true;
    setDemoLoading(true);
    const url = `/api/v2/companies?limit=60&offset=0&q=${encodeURIComponent(
      compSearch.trim()
    )}${compSize ? `&size_band=${compSize}` : "&segment=all"}`;
    api<CompaniesSearchResponse>(url)
      .then((r) => {
        if (!active) return;
        setDemoItems(r.items);
        setDemoTotal(r.total);
        const map: Record<string, UserCompanyBrief> = {};
        r.items.forEach((x) => {
          map[x.id] = x;
        });
        setKnownCompanies((prev) => ({ ...map, ...prev }));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setDemoLoading(false);
      });
    return () => {
      active = false;
    };
  }, [scope, compSearch, compSize]);

  const loadMoreDemoCompanies = async () => {
    if (scope !== "all" || demoLoading || demoItems.length >= demoTotal) return;
    setDemoLoading(true);
    try {
      const url = `/api/v2/companies?limit=60&offset=${
        demoItems.length
      }&q=${encodeURIComponent(compSearch.trim())}${
        compSize ? `&size_band=${compSize}` : "&segment=all"
      }`;
      const r = await api<CompaniesSearchResponse>(url);
      const existing = new Set(demoItems.map((x) => x.id));
      const added = r.items.filter((x) => !existing.has(x.id));
      setDemoItems((prev) => [...prev, ...added]);
    } catch {
      // ignore
    } finally {
      setDemoLoading(false);
    }
  };

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPickerOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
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

  const myIds = new Set((me?.companies || []).map((c) => c.id));
  const curKnown = knownCompanies[companyId];
  const curLabel = curKnown?.demo_label || curKnown?.okved || "";
  const curSub =
    [
      curKnown?.region,
      (curKnown?.group_size || 0) > 1
        ? `группа ${curKnown?.group_revenue_fmt}`
        : "",
    ]
      .filter(Boolean)
      .join(" · ") || "Мои компании";
  const curAva =
    (curLabel || companyId)
      .replace(/[^A-Za-zА-Яа-яЁё]/g, "")
      .slice(0, 1)
      .toUpperCase() || "U";

  const unreadNotesCount = notes.filter((x) => x.unread).length;
  const openTasks = tasks.filter((x) => x.status !== "done");
  const lateTasksCount = openTasks.filter(
    (x) => x.due && daysTo(x.due) < 0
  ).length;
  const pendingCount = Object.keys(pendingInsights).length;

  const isRadarPage = location.pathname === "/radar";
  const isPortfolioPage = location.pathname === "/portfolio";

  const fmtCompanyMeta = (x: UserCompanyBrief) =>
    `${short(x.demo_label || x.okved || "?", 60)} · ${
      SIZE_LABELS[x.size_band || ""] || x.size_band || ""
    } · ${x.region || ""}${
      (x.group_size || 0) > 1
        ? x.is_group_head
          ? ` · головная, группа ${x.group_size}`
          : ` · дочерняя, группа ${x.group_revenue_fmt}`
        : ""
    }`;

  return (
    <div className="layout">
      <aside className="side" aria-label="Меню">
        <a
          className="alfa-logo"
          href="#/home"
          aria-label="Альфа-Бизнес, главная"
        >
          <span className="alfa-logo__mark" aria-hidden="true">
            A
          </span>
          <span className="alfa-logo__text">Альфа-Бизнес</span>
        </a>

        <nav className="side-nav" aria-label="Разделы">
          <NavLink
            to="/home"
            data-route="home"
            className={({ isActive }) =>
              `side-nav__item ${isActive ? "side-nav__item--active" : ""}`
            }
          >
            <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
            </svg>
            <span>Главная</span>
          </NavLink>

          <div className="side-nav__sep" />

          <NavLink
            to="/radar"
            data-route="radar"
            className={({ isActive }) =>
              `side-nav__item ${
                isActive ||
                location.pathname.startsWith("/event/") ||
                location.pathname.startsWith("/insight/") ||
                location.pathname.startsWith("/brief/") ||
                location.pathname.startsWith("/portfolio")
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
            to="/digest"
            data-route="digest"
            className={({ isActive }) =>
              `side-nav__item ${isActive ? "side-nav__item--active" : ""}`
            }
          >
            <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 6h16v12H4zM4 7l8 6 8-6" />
            </svg>
            <span>Дайджест</span>
          </NavLink>

          <NavLink
            to="/forecasts"
            data-route="forecasts"
            className={({ isActive }) =>
              `side-nav__item ${isActive ? "side-nav__item--active" : ""}`
            }
          >
            <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 20h18M5 16l4-4 3 2 6-7M15 7h3v3" />
            </svg>
            <span>Прогнозы банка</span>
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
            to="/search"
            data-route="search"
            className={({ isActive }) =>
              `side-nav__item ${isActive ? "side-nav__item--active" : ""}`
            }
          >
            <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Zm5-2 5 5" />
            </svg>
            <span>Поиск и вопросы</span>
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

          <div className="side-nav__group">Для команды банка</div>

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
        </nav>

        <button
          className="tour-btn"
          id="tourBtn"
          type="button"
          onClick={() => startTour()}
        >
          ▶ Тур по сервису
        </button>
      </aside>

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
              openDrawer({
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

          {/* Company Picker */}
          <div className="company" id="companyPanel" ref={pickerRef}>
            <button
              className="company__btn"
              id="companyToggle"
              type="button"
              aria-expanded={pickerOpen}
              onClick={() => setPickerOpen(!pickerOpen)}
            >
              <span className="company__ava" id="companyAva" aria-hidden="true">
                {curAva}
              </span>
              <span className="company__txt">
                <span className="company__name" id="companyCur">
                  {companyId}
                  {curLabel ? ` · ${short(curLabel, 30)}` : ""}
                </span>
                <span className="company__sub" id="companyRole">
                  {curSub}
                </span>
              </span>
              <span className="company__chev" aria-hidden="true">
                ▾
              </span>
            </button>

            {pickerOpen && (
              <div className="company__pop" id="companyBody">
                <div className="company__pop-head">
                  Мои компании{" "}
                  <span className="small muted" id="companyCount">
                    {scope !== "all"
                      ? `· ${me?.companies?.length || 0}`
                      : "· демо-режим"}
                  </span>
                </div>

                {scope === "all" && (
                  <div id="companyFind">
                    <input
                      id="companySearch"
                      type="text"
                      className="alfa-input"
                      placeholder="Поиск по ID, отрасли или региону"
                      aria-label="Поиск компании"
                      value={compSearch}
                      onChange={(e) => setCompSearch(e.target.value)}
                    />
                    <select
                      id="companySize"
                      className="alfa-input"
                      aria-label="Размер компании"
                      value={compSize}
                      onChange={(e) => setCompSize(e.target.value)}
                    >
                      <option value="">Любой размер</option>
                      <option value="large">Крупные</option>
                      <option value="medium">Средние</option>
                      <option value="small">Малые</option>
                    </select>
                  </div>
                )}

                <div
                  id="companyList"
                  className="company-list"
                  role="listbox"
                  aria-label="Компании"
                  ref={listRef}
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    if (el.scrollTop + el.clientHeight > el.scrollHeight - 160) {
                      loadMoreDemoCompanies();
                    }
                  }}
                >
                  {scope !== "all" ? (
                    <>
                      <a
                        className="company-item company-item--all"
                        href="#/portfolio"
                        onClick={() => setPickerOpen(false)}
                      >
                        <LayoutGrid size={15} aria-hidden="true" /> Все мои
                        компании · {me?.companies?.length || 0}
                      </a>
                      {(me?.companies || []).map((x) => (
                        <div
                          key={x.id}
                          className={`company-item ${
                            x.id === companyId && !isPortfolioPage
                              ? "company-item--active"
                              : ""
                          }`}
                          role="option"
                          tabIndex={0}
                          onClick={() => {
                            setCompanyId(x.id);
                            setPickerOpen(false);
                            if (isPortfolioPage) navigate("/radar");
                          }}
                        >
                          <div className="company-item__id">{x.id}</div>
                          <div className="company-item__meta">
                            {fmtCompanyMeta(x)}
                          </div>
                        </div>
                      ))}
                    </>
                  ) : (
                    <>
                      {demoItems.map((x) => (
                        <div
                          key={x.id}
                          className={`company-item ${
                            x.id === companyId ? "company-item--active" : ""
                          }`}
                          role="option"
                          tabIndex={0}
                          onClick={() => {
                            setCompanyId(x.id);
                            setPickerOpen(false);
                            if (isPortfolioPage) navigate("/radar");
                          }}
                        >
                          <div className="company-item__id">
                            {x.id}{" "}
                            {!myIds.has(x.id) && (
                              <span className="demo-tag">Демо</span>
                            )}
                          </div>
                          <div className="company-item__meta">
                            {fmtCompanyMeta(x)}
                          </div>
                        </div>
                      ))}
                      <div className="company-item__meta company-list__foot">
                        {demoItems.length
                          ? `Показано ${
                              demoItems.length
                            } из ${demoTotal.toLocaleString("ru-RU")}${
                              demoItems.length < demoTotal
                                ? ": прокрутите вниз, чтобы загрузить ещё"
                                : ""
                            }`
                          : demoLoading
                          ? "Загрузка..."
                          : "Ничего не найдено"}
                      </div>
                    </>
                  )}
                </div>

                <label className="company__demo">
                  <input
                    type="checkbox"
                    id="scopeAll"
                    checked={scope === "all"}
                    onChange={(e) => setScope(e.target.checked ? "all" : "mine")}
                  />{" "}
                  Демо-режим: все компании базы
                </label>
              </div>
            )}
          </div>

          {/* User Pill */}
          <button
            type="button"
            className="user-pill"
            title={`${me?.user?.name || ""} · ${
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

        {(isRadarPage || isPortfolioPage) && (
          <CompanyStrip activeMode={isPortfolioPage ? "all" : "company"} />
        )}

        <main id="view" className="app" tabIndex={-1}>
          <Outlet />
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (<= 768px, standard banking app navigation) */}
      <nav className="mobile-nav" aria-label="Мобильная навигация">
        <NavLink
          to="/home"
          className={({ isActive }) =>
            `mobile-nav__item ${isActive ? "is-active" : ""}`
          }
        >
          <span className="mobile-nav__ico">
            <Home size={20} aria-hidden="true" />
          </span>
          <span className="mobile-nav__lbl">Главная</span>
        </NavLink>

        <NavLink
          to="/radar"
          className={({ isActive }) =>
            `mobile-nav__item ${
              isActive ||
              location.pathname.startsWith("/event/") ||
              location.pathname.startsWith("/insight/") ||
              location.pathname.startsWith("/brief/") ||
              location.pathname.startsWith("/portfolio")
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
          className={({ isActive }) =>
            `mobile-nav__item ${isActive ? "is-active" : ""}`
          }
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
          className={({ isActive }) =>
            `mobile-nav__item ${isActive ? "is-active" : ""}`
          }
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
            [
              "/digest",
              "/forecasts",
              "/calendar",
              "/search",
              "/history",
              "/sources",
              "/quality",
            ].some((p) => location.pathname.startsWith(p))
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

      {/* Mobile "Ещё" Bottom Sheet */}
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
                to="/digest"
                className={({ isActive }) =>
                  `mobile-sheet__tile ${isActive ? "is-active" : ""}`
                }
              >
                <Mail size={19} aria-hidden="true" />
                <span>Дайджест</span>
              </NavLink>
              <NavLink
                to="/forecasts"
                className={({ isActive }) =>
                  `mobile-sheet__tile ${isActive ? "is-active" : ""}`
                }
              >
                <TrendingUp size={19} aria-hidden="true" />
                <span>Прогнозы банка</span>
              </NavLink>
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
                to="/search"
                className={({ isActive }) =>
                  `mobile-sheet__tile ${isActive ? "is-active" : ""}`
                }
              >
                <Search size={19} aria-hidden="true" />
                <span>Поиск и вопросы</span>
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
                Тема:{" "}
                {theme === "auto"
                  ? "авто"
                  : theme === "dark"
                  ? "тёмная"
                  : "светлая"}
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
    </div>
  );
};
