import { IMPACT, RISK_LVL, short, unent } from "../../utils/format";
import type { PortfolioMatrixResponse } from "../../types/api";

interface PortfolioRiskMatrixProps {
  matrix: PortfolioMatrixResponse | undefined;
  matrixMode: "factors" | "events";
  setMatrixMode: (mode: "factors" | "events") => void;
  goCompany: (companyId: string, eventId?: string) => void;
}

export function PortfolioRiskMatrix({
  matrix,
  matrixMode,
  setMatrixMode,
  goCompany,
}: PortfolioRiskMatrixProps) {
  if (!matrix || !matrix.companies.length) return null;

  return (
    <section className="panel hx-card">
      <div className="hx-card__head">
        <div>
          <h2>Матрица рисков холдинга</h2>
          <p className="small muted">
            Пересечение компаний группы с ключевыми макрофакторами и событиями периода;
            нажмите на ячейку для перехода к разбору.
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
                <th>Рисков</th>
                {matrix.factors.map((f) => (
                  <th key={f.factor} title={f.label}>
                    <div>{f.short}</div>
                    <small className="muted">{f.events_count} комп.</small>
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
                    {c.risks_count > 0 ? (
                      <b>{c.risks_count}</b>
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
                            title={`${c.label} × ${f.label}: событий ${cell.total_events}`}
                            onClick={() => goCompany(c.id, cell.top_event_id || undefined)}
                          >
                            <b>{cell.total_events} соб.</b>
                            <small>{IMPACT[imp] || ""}</small>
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
                <th>Уровень</th>
                {matrix.events.map((ev) => (
                  <th key={ev.id} title={unent(ev.title)}>
                    <div>{short(unent(ev.title), 36)}</div>
                    <small className="muted">{ev.source_tag || "Новость"}</small>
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
                    <span>
                      {(RISK_LVL[c.risk_level]?.[0] || "")
                        .replace(" риск", "")
                        .toLowerCase()}
                    </span>
                  </td>
                  {matrix.events.map((ev) => {
                    const cell = matrix.event_cells[c.id]?.[ev.id];
                    return (
                      <td key={ev.id}>
                        {cell ? (
                          <button
                            type="button"
                            className={`hx-cell hx-cell--${cell.impact}`}
                            title={cell.why || IMPACT[cell.impact] || ""}
                            onClick={() => goCompany(c.id, ev.id)}
                          >
                            <b>{IMPACT[cell.impact] || "Затронуто"}</b>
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
  );
}
