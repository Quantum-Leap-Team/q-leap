import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { LayoutGrid } from "lucide-react";
import { api } from "../../api/client";
import type {
  CompaniesSearchResponse,
  UserCompanyBrief,
} from "../../types/api";
import { plural, RISK_LVL, short } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";
import { usePortfolio } from "../../features/portfolio/usePortfolio";

const SIZE_LABELS: Record<string, string> = {
  large: "крупный",
  medium: "средний",
  small: "малый",
};

export function CompanyPicker() {
  const location = useLocation();
  const navigate = useNavigate();
  const me = useAppStore((s) => s.me);
  const companyId = useAppStore((s) => s.companyId);
  const setCompanyId = useAppStore((s) => s.setCompanyId);
  const selectCompany = useAppStore((s) => s.selectCompany);
  const setActCompany = useAppStore((s) => s.setActCompany);
  const homeMode = useAppStore((s) => s.homeMode);
  const role = useAppStore((s) => s.role);
  const setHomeMode = useAppStore((s) => s.setHomeMode);
  const period = useAppStore((s) => s.period);
  const scope = useAppStore((s) => s.scope);
  const setScope = useAppStore((s) => s.setScope);

  const { pathname } = location;
  const myCompanies = me?.companies ?? [];
  const isPortfolioPage = pathname === "/portfolio";
  const isOverviewPage = pathname === "/home" || pathname === "/radar";
  const canShowHolding = role === "owner" && myCompanies.length > 1;
  const showHolding = canShowHolding && (isPortfolioPage || homeMode === "holding");
  const isHoldingOverview = canShowHolding && (isPortfolioPage || (isOverviewPage && homeMode === "holding"));
  const { data: pf } = usePortfolio(pathname === "/home" ? (period === "day" ? "day" : "week") : (period === "hour" ? "day" : period));

  const [pickerOpen, setPickerOpen] = useState(false);
  const [compSearch, setCompSearch] = useState("");
  const [compSize, setCompSize] = useState("large");
  const [demoItems, setDemoItems] = useState<UserCompanyBrief[]>([]);
  const [demoTotal, setDemoTotal] = useState(0);
  const [demoLoading, setDemoLoading] = useState(false);
  const [knownCompanies, setKnownCompanies] = useState<Record<string, UserCompanyBrief>>(
    {}
  );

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
      }
    };
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const myIds = new Set(myCompanies.map((c) => c.id));
  const statById = (id: string) => pf?.companies?.find((c) => c.id === id);
  const fmtRisks = (n: number) =>
    n ? `${n} ${plural(n, "риск", "риска", "рисков")}` : "рисков нет";

  const curKnown = myCompanies.find((company) => company.id === companyId) ?? knownCompanies[companyId];
  const curStat = companyId ? statById(companyId) : undefined;
  const curLabel = curKnown?.demo_label || curKnown?.okved || "";
  const curDisplayName = curLabel ? short(curLabel, 32) : companyId;
  const companyContext = showHolding && !isHoldingOverview && companyId ? `Компания · ${curLabel || companyId}` : null;
  const curSub =
    [
      companyId,
      curStat ? fmtRisks(curStat.risks) : "",
      (curKnown?.group_size || 0) > 1
        ? `группа ${curKnown?.group_revenue_fmt}`
        : curKnown?.region || "",
    ]
      .filter(Boolean)
      .join(", ") || "Мои компании";
  const curAva =
    (curLabel || companyId)
      .replace(/[^A-Za-zА-Яа-яЁё]/g, "")
      .slice(0, 1)
      .toUpperCase() || "U";

  const chooseCompany = (id: string) => {
    if (isOverviewPage || isPortfolioPage) {
      selectCompany(id);
    } else {
      setCompanyId(id);
      if (pathname === "/actions") {
        setActCompany(null);
        const query = new URLSearchParams(location.search);
        if (query.has("task")) {
          query.delete("task");
          navigate({ pathname, search: query.toString() }, { replace: true });
        }
      }
    }
    setPickerOpen(false);
    if (isPortfolioPage) navigate("/home");
  };

  const chooseHolding = () => {
    setHomeMode("holding");
    setPickerOpen(false);
    if (pathname !== "/home") navigate("/home");
  };

  const fmtCompanyMeta = (x: UserCompanyBrief) =>
    `${short(x.demo_label || x.okved || "?", 60)}, ${
      SIZE_LABELS[x.size_band || ""] || x.size_band || ""
    }${x.region ? `, ${x.region}` : ""}${
      (x.group_size || 0) > 1
        ? x.is_group_head
          ? `, головная, группа ${x.group_size}`
          : `, дочерняя, группа ${x.group_revenue_fmt}`
        : ""
    }`;

  return (
    <div className="company" id="companyPanel" ref={pickerRef}>
      <button
        className="company__btn"
        id="companyToggle"
        type="button"
        aria-expanded={pickerOpen}
        onClick={() => setPickerOpen(!pickerOpen)}
      >
        {showHolding ? (
          <>
            <span className="company__ava company__ava--all" aria-hidden="true">
              <LayoutGrid size={14} />
            </span>
            <span className="company__txt">
              <span className="company__name" id="companyCur">
                Весь холдинг
              </span>
              <span className={`company__sub${companyContext ? " company__sub--context" : ""}`} id="companyRole"
                title={companyContext ?? undefined}>
                {companyContext ?? `${myCompanies.length} ${plural(myCompanies.length, "юрлицо", "юрлица", "юрлиц")}`}
              </span>
            </span>
          </>
        ) : (
          <>
            <span className="company__ava" id="companyAva" aria-hidden="true">
              {curAva}
            </span>
            <span className="company__txt">
              <span className="company__name" id="companyCur">
                {curStat && (
                  <span
                    className={`dot dot--${curStat.risk.level} company__dot`}
                    title={RISK_LVL[curStat.risk.level]?.[0] || ""}
                  />
                )}
                {curDisplayName}
              </span>
              <span className="company__sub" id="companyRole">
                {curSub}
              </span>
            </span>
          </>
        )}
        <span className="company__chev" aria-hidden="true">
          ▾
        </span>
      </button>

      {pickerOpen && (
        <div className="company__pop" id="companyBody">
          <div className="company__pop-head">
            Мои компании{" "}
            <span className="small muted" id="companyCount">
              {scope !== "all" ? `(${me?.companies?.length || 0})` : "(демо-режим)"}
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
            {canShowHolding && (
              <button type="button" role="option" aria-selected={isHoldingOverview}
                className={`company-item company-item--all ${isHoldingOverview ? "company-item--active" : ""}`}
                onClick={chooseHolding}>
                <LayoutGrid size={15} aria-hidden="true" /> Весь холдинг ({myCompanies.length})
              </button>
            )}
            {myCompanies.map((x) => {
                  const st = statById(x.id);
                  return (
                    <button
                      key={x.id}
                      type="button"
                      className={`company-item ${
                        x.id === companyId && !isHoldingOverview ? "company-item--active" : ""
                      }`}
                      role="option"
                      aria-selected={x.id === companyId && !isHoldingOverview}
                      onClick={() => chooseCompany(x.id)}
                    >
                      <span className="company-item__top">
                        <span className="company-item__id">
                          {st && <span className={`dot dot--${st.risk.level}`} title={RISK_LVL[st.risk.level]?.[0]} />}
                          {short(x.demo_label || x.okved || x.id, 38)}
                        </span>
                        {st && (
                          <span
                            className={`company-item__risk ${st.risks ? "" : "is-zero"}`}
                          >
                            {RISK_LVL[st.risk.level]?.[0]} · {fmtRisks(st.risks)}
                          </span>
                        )}
                      </span>
                      <span className="company-item__meta">
                        {x.id}, {fmtCompanyMeta(x)}
                      </span>
                    </button>
                  );
                })}
            {scope === "all" && (
              <>
                {demoItems.filter((company) => !myIds.has(company.id)).map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    className={`company-item ${
                      x.id === companyId && !isHoldingOverview ? "company-item--active" : ""
                    }`}
                    role="option"
                    aria-selected={x.id === companyId && !isHoldingOverview}
                    onClick={() => chooseCompany(x.id)}
                  >
                    <span className="company-item__id">
                      {x.id}
                    </span>
                    <span className="company-item__meta">{fmtCompanyMeta(x)}</span>
                  </button>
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
  );
}
