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

  const { pathname } = location;
  const myCompanies = me?.companies ?? [];
  const isPortfolioPage = pathname === "/portfolio";
  const isOverviewPage = pathname === "/home" || pathname === "/radar";
  const canShowHolding = role === "owner" && myCompanies.length > 1;
  const showHolding = canShowHolding && (isPortfolioPage || homeMode === "holding");
  const isHoldingOverview = canShowHolding && (isPortfolioPage || (isOverviewPage && homeMode === "holding"));
  const { data: pf } = usePortfolio(pathname === "/home" ? (period === "day" ? "day" : "week") : (period === "hour" ? "day" : period));

  const [pickerOpen, setPickerOpen] = useState(false);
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
              ({me?.companies?.length || 0})
            </span>
          </div>

          <div
            id="companyList"
            className="company-list"
            role="listbox"
            aria-label="Компании"
            ref={listRef}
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
                          <span className="company-item__name">{short(x.demo_label || x.okved || x.id, 38)}</span>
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
          </div>
        </div>
      )}
    </div>
  );
}
