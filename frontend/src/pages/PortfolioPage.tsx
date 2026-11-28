import React, { useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import type { PortfolioMatrixResponse, PortfolioResponse } from "../types/api";
import {
  fmtDate,
  IMPACT,
  PERIOD_GEN,
  PERIOD_LABEL,
  plural,
  RISK_LVL,
  short,
  unent,
} from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import { ImpactTag } from "../components/Widgets/Badges";
import { RiskGauge } from "../components/Widgets/RiskGauge";
import { PortfolioRiskMatrix } from "../features/portfolio/PortfolioRiskMatrix";
import type { PortfolioInsightContext, PortfolioView } from "../features/portfolio/portfolioNavigation";

export const PortfolioPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const returnView = (location.state as { portfolioReturn?: PortfolioView } | null)?.portfolioReturn;
  const restoredEntry = useRef<string | null>(null);
  const me = useAppStore((s) => s.me);
  const role = useAppStore((s) => s.role);
  const period = useAppStore((s) => s.period);
  const setPeriod = useAppStore((s) => s.setPeriod);
  const demo = useAppStore((s) => s.demo);
  const pfFilter = useAppStore((s) => s.pfFilter);
  const setPfFilter = useAppStore((s) => s.setPfFilter);
  const setCompanyId = useAppStore((s) => s.setCompanyId);

  const effectivePeriod = period === "hour" ? "day" : period;
  const [matrixMode, setMatrixMode] = useState<"factors" | "events">(returnView?.matrixMode ?? "factors");

  useLayoutEffect(() => {
    if (!returnView) return;
    setPeriod(returnView.period);
    setPfFilter(returnView.filter);
    setMatrixMode(returnView.matrixMode);
  }, [location.key, returnView, setPeriod, setPfFilter]);

  const { data: d, isLoading } = useQuery({
    queryKey: ["portfolio", effectivePeriod, role, demo],
    queryFn: () =>
      api<PortfolioResponse>(
        `/api/v2/portfolio?period=${effectivePeriod}&role=${encodeURIComponent(
          role
        )}&demo=${demo}&limit=60`
      ),
  });

  const { data: matrix, isPending: matrixPending } = useQuery({
    queryKey: ["portfolio-matrix", effectivePeriod, role, demo],
    queryFn: () =>
      api<PortfolioMatrixResponse>(
        `/api/v2/portfolio/matrix?period=${effectivePeriod}&role=${encodeURIComponent(
          role
        )}&demo=${demo}&max_events=6&max_factors=6`
      ),
  });

  useLayoutEffect(() => {
    if (!returnView || !d || matrixPending || period !== returnView.period || pfFilter !== returnView.filter ||
        restoredEntry.current === location.key) return;
    window.scrollTo({ top: returnView.scrollY, behavior: "instant" });
    restoredEntry.current = location.key;
  }, [d, location.key, matrixPending, period, pfFilter, returnView]);

  if (isLoading || !d) {
    return (
      <div>
        <div className="skeleton-row skeleton-row--l" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );
  }

  const isRisk = (x: { impact: string }) =>
    x.impact === "risk" || x.impact === "mixed";

  const items = d.items.filter(
    (x) =>
      pfFilter === "all" ||
      (pfFilter === "multi" ? x.strong >= 2 : isRisk(x))
  );
  const lead = d.items.find((x) => x.strong >= 2) || d.items[0];
  const totalRisks = d.items.filter(isRisk).length;

  const goCompany = (cid: string, evId?: string) => {
    if (evId) {
      const signal = d.items.find((item) => item.event.id === evId);
      const matrixEvent = matrix?.events.find((event) => event.id === evId);
      const matrixHits = (matrix?.companies || []).flatMap((company) => {
        const cell = matrix?.event_cells[company.id]?.[evId];
        return cell ? [{ id: company.id, label: company.label,
          relevance: cell.relevance, impact: cell.impact, why: cell.why }] : [];
      });
      const companies: PortfolioInsightContext["companies"] = signal?.companies.map((company) => ({
        ...company, why: company.why || matrixHits.find((hit) => hit.id === company.id)?.why,
      })) ?? matrixHits.filter((company) => company.relevance >= 20 || company.id === cid);
      if (!companies.some((company) => company.id === cid)) {
        companies.push({ id: cid, label: d.companies.find((company) => company.id === cid)?.label || cid,
          relevance: 0, impact: "" });
      }
      const portfolioInsight: PortfolioInsightContext = {
        eventId: evId, companyId: cid, eventTitle: signal?.event.title || matrixEvent?.title || "Сигнал",
        companies, returnView: { period, filter: pfFilter, matrixMode, scrollY: window.scrollY },
      };
      navigate(`/event/${encodeURIComponent(evId)}`, { state: { portfolioInsight } });
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    setCompanyId(cid);
    navigate("/radar");
  };

  return (
    <div>
      <section className="hero">
        <div className="hero__card">
          <div className="hero__kicker">
            Все мои компании, {me?.user?.short || ""}, за{" "}
            {PERIOD_GEN[effectivePeriod]}
          </div>
          <div className="hero__big">
            {d.total} {plural(d.total, "событие", "события", "событий")}
          </div>
          <div className="hero__sub">
            по {d.companies.length} компаниям, {d.multi}{" "}
            {plural(d.multi, "затрагивает", "затрагивают", "затрагивают")} сразу
            несколько
          </div>
          {lead && (
            <div className="hero__top">
              <div className="hero__row">
                <ImpactTag impact={lead.impact} />
                <span>
                  Затрагивает {lead.strong || 1} из {d.companies.length}{" "}
                  компаний
                </span>
              </div>
              <a
                className="hero__top-title"
                href={`#/event/${lead.event.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  goCompany(lead.companies[0].id, lead.event.id);
                }}
              >
                {short(lead.event.title, 140)}
              </a>
            </div>
          )}
        </div>

        <div className="hero__card todo">
          <h3>Требует внимания</h3>
          {d.companies.map((c) => (
            <button
              key={c.id}
              className="pf-row"
              type="button"
              onClick={() => goCompany(c.id)}
            >
              <span className="pf-row__name">{c.label}</span>
              <span className="pf-idx" title="Индикатор риска">
                {(RISK_LVL[c.risk.level]?.[0] || "")
                  .replace(" риск", "")
                  .toLowerCase()}
              </span>
              <span
                className={`todo__n${c.risks ? "" : " todo__n--grey"}`}
              >
                {c.risks}
              </span>
            </button>
          ))}
        </div>

        <div className="hero__card promo">
          <div>
            <h3>Портфель под контролем</h3>
            <p>
              Риски по всем вашим компаниям на одном экране. Чтобы перейти к
              одной компании, выберите её в переключателе в шапке или нажмите на
              строку ниже.
            </p>
          </div>
        </div>
      </section>

      {<PortfolioRiskMatrix
        matrix={matrix}
        matrixMode={matrixMode}
        setMatrixMode={setMatrixMode}
        goCompany={goCompany}
      />}

      <div className="tabs">
        <div className="tabs__list">
          {(
            [
              ["all", "Все", d.items.length],
              [
                "multi",
                "Несколько компаний",
                d.items.filter((x) => x.strong >= 2).length,
              ],
              ["risk", "Риски", totalRisks],
            ] as const
          ).map(([k, label, n]) => (
            <button
              key={k}
              type="button"
              className={`tab ${pfFilter === k ? "is-on" : ""}`}
              onClick={() => setPfFilter(k)}
            >
              {label}
              <sup>{n}</sup>
            </button>
          ))}
        </div>
        <div className="tabs__tools">
          <div className="seg" role="group" aria-label="Период">
            {(["day", "week", "month"] as const).map((k) => (
              <button
                key={k}
                type="button"
                className={`seg__btn ${effectivePeriod === k ? "is-on" : ""}`}
                onClick={() => setPeriod(k)}
              >
                {PERIOD_LABEL[k]}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="board">
        <div className="feed">
          {items.length > 0 ? (
            items.slice(0, 40).map((x) => {
              const ev = x.event;
              const cls = ["risk", "opportunity", "mixed"].includes(x.impact)
                ? x.impact
                : "watch";
              return (
                <article key={ev.id} className={`item item--${cls}`}>
                  <div className="item__top">
                    <ImpactTag impact={x.impact} />
                    {x.strong >= 2 && (
                      <span className="multi">
                        {x.strong}{" "}
                        {plural(x.strong, "компания", "компании", "компаний")}
                      </span>
                    )}
                    <span>
                      {ev.is_synthetic ? "Демо" : ev.source_tag || ""}
                    </span>
                    <span>{fmtDate(ev.published)}</span>
                  </div>
                  <a
                    className="item__title"
                    href={`#/event/${ev.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      goCompany(x.companies[0].id, ev.id);
                    }}
                  >
                    {unent(ev.title)}
                  </a>
                  <div className="hits">
                    {x.companies.slice(0, 7).map((c) => (
                      <a
                        key={c.id}
                        className="hit"
                        href={`#/event/${ev.id}`}
                        title={IMPACT[c.impact] || ""}
                        onClick={(e) => {
                          e.preventDefault();
                          goCompany(c.id, ev.id);
                        }}
                      >
                        <span className={`dot dot--${c.impact}`} />
                        {c.label}
                      </a>
                    ))}
                  </div>
                </article>
              );
            })
          ) : (
            <div className="state">
              <h3>Событий нет</h3>
              <p>Выберите другой период или вкладку.</p>
            </div>
          )}
        </div>

        <aside className="widgets">
          <RiskGauge risk={d.risk} />
        </aside>
      </div>
    </div>
  );
};
