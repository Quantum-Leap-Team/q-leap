import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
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
import { ImpactTag, ScoreBadge } from "../components/Widgets/Badges";
import { RiskGauge } from "../components/Widgets/RiskGauge";

export const PortfolioPage: React.FC = () => {
  const navigate = useNavigate();
  const me = useAppStore((s) => s.me);
  const role = useAppStore((s) => s.role);
  const period = useAppStore((s) => s.period);
  const setPeriod = useAppStore((s) => s.setPeriod);
  const demo = useAppStore((s) => s.demo);
  const pfFilter = useAppStore((s) => s.pfFilter);
  const setPfFilter = useAppStore((s) => s.setPfFilter);
  const setCompanyId = useAppStore((s) => s.setCompanyId);

  const effectivePeriod = period === "hour" ? "day" : period;
  const [matrixMode, setMatrixMode] = useState<"factors" | "events">("factors");

  const { data: d, isLoading } = useQuery({
    queryKey: ["portfolio", effectivePeriod, role, demo],
    queryFn: () =>
      api<PortfolioResponse>(
        `/api/v2/portfolio?period=${effectivePeriod}&role=${encodeURIComponent(
          role
        )}&demo=${demo}&limit=60`
      ),
  });

  const { data: matrix } = useQuery({
    queryKey: ["portfolio-matrix", effectivePeriod, role, demo],
    queryFn: () =>
      api<PortfolioMatrixResponse>(
        `/api/v2/portfolio/matrix?period=${effectivePeriod}&role=${encodeURIComponent(
          role
        )}&demo=${demo}&max_events=6&max_factors=6`
      ),
  });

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
    setCompanyId(cid);
    if (evId) navigate(`/event/${evId}`);
    else navigate("/radar");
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

      {matrix && matrix.companies.length > 0 && (
        <section className="panel hx-card">
          <div className="hx-card__head">
            <div>
              <h2>Матрица рисков холдинга</h2>
              <p className="small muted">
                Пересечение компаний группы с ключевыми макрофакторами и
                событиями периода; нажмите на ячейку для перехода к разбору.
              </p>
            </div>
            <div className="seg" role="tablist" aria-label="Срез матрицы">
              <button
                type="button"
                role="tab"
                aria-selected={matrixMode === "factors"}
                className={`seg__btn ${matrixMode === "factors" ? "is-on" : ""}`}
                onClick={() => setMatrixMode("factors")}
              >
                По факторам
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={matrixMode === "events"}
                className={`seg__btn ${matrixMode === "events" ? "is-on" : ""}`}
                onClick={() => setMatrixMode("events")}
              >
                По событиям
              </button>
            </div>
          </div>

          <div className="hx-scroll">
            {matrixMode === "factors" ? (
              <table className="hx-matrix">
                <thead>
                  <tr>
                    <th>Компания</th>
                    <th>Под риском</th>
                    {matrix.factors.map((f) => (
                      <th key={f.factor} title={f.label}>
                        <div>{f.short}</div>
                        <small className="muted">
                          {f.total_at_risk_rub_m > 0
                            ? `≈ ${f.total_at_risk_rub_m} млн ₽`
                            : `${f.events_count} комп.`}
                        </small>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matrix.companies.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <button
                          type="button"
                          className="hx-comp"
                          onClick={() => goCompany(c.id)}
                        >
                          <b>{c.label}</b>
                          <small className="muted">
                            {c.id}, {c.revenue_fmt}
                          </small>
                        </button>
                      </td>
                      <td className="hx-rub">
                        {c.total_at_risk_rub_m > 0 ? (
                          <b>{c.total_at_risk_rub_m} млн ₽</b>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      {matrix.factors.map((f) => {
                        const cell = matrix.factor_cells[c.id]?.[f.factor];
                        const imp = cell?.impact || "none";
                        return (
                          <td key={f.factor}>
                            {cell && cell.total_events > 0 ? (
                              <button
                                type="button"
                                className={`hx-cell hx-cell--${imp}`}
                                title={`${c.label} × ${f.label}: событий ${cell.total_events}, макс. значимость ${cell.max_relevance}/100`}
                                onClick={() =>
                                  goCompany(
                                    c.id,
                                    cell.top_event_id || undefined
                                  )
                                }
                              >
                                <b>{cell.max_relevance}</b>
                                <small>
                                  {cell.est_rub_m > 0
                                    ? `${cell.est_rub_m} млн`
                                    : `${cell.total_events} соб.`}
                                </small>
                              </button>
                            ) : (
                              <span className="hx-cell hx-cell--none">—</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="hx-matrix">
                <thead>
                  <tr>
                    <th>Компания</th>
                    <th>Индекс</th>
                    {matrix.events.map((ev) => (
                      <th key={ev.id} title={unent(ev.title)}>
                        <div>{short(unent(ev.title), 36)}</div>
                        <small className="muted">
                          {ev.source_tag || "Новость"}
                        </small>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matrix.companies.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <button
                          type="button"
                          className="hx-comp"
                          onClick={() => goCompany(c.id)}
                        >
                          <b>{c.label}</b>
                          <small className="muted">{c.id}</small>
                        </button>
                      </td>
                      <td>
                        <span className={`dot dot--${c.risk_level}`} />{" "}
                        <b>{c.risk_index}</b>
                      </td>
                      {matrix.events.map((ev) => {
                        const cell = matrix.event_cells[c.id]?.[ev.id];
                        return (
                          <td key={ev.id}>
                            {cell ? (
                              <button
                                type="button"
                                className={`hx-cell hx-cell--${cell.impact}`}
                                title={cell.why || `${cell.relevance}/100`}
                                onClick={() => goCompany(c.id, ev.id)}
                              >
                                <b>{cell.relevance}</b>
                                <small>
                                  {cell.est_rub_m > 0
                                    ? `${cell.est_rub_m} млн`
                                    : IMPACT[cell.impact] || ""}
                                </small>
                              </button>
                            ) : (
                              <span className="hx-cell hx-cell--none">—</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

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
                    <span className="item__right">
                      <ScoreBadge score={x.relevance} />
                    </span>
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
                        title={`Значимость ${c.relevance}/100, ${
                          IMPACT[c.impact] || ""
                        }`}
                        onClick={(e) => {
                          e.preventDefault();
                          goCompany(c.id, ev.id);
                        }}
                      >
                        <span className={`dot dot--${c.impact}`} />
                        {c.label} <b>{c.relevance}</b>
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
