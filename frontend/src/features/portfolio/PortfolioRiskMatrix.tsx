import { useId, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { IMPACT, short, unent } from "../../utils/format";
import type { PortfolioMatrixResponse } from "../../types/api";
import type { PortfolioMatrixState } from "./portfolioNavigation";

const COMPACT_FACTORS = 4;

interface PortfolioRiskMatrixProps {
  matrix: PortfolioMatrixResponse;
  state: PortfolioMatrixState;
  onChange: (state: PortfolioMatrixState) => void;
  scrollRef: RefObject<HTMLDivElement>;
  goCompany: (companyId: string) => void;
  openReport: (companyId: string, eventId: string, title: string) => void;
}

export function PortfolioRiskMatrix({ matrix, state, onChange, scrollRef, goCompany, openReport }: PortfolioRiskMatrixProps) {
  const detailId = useId();
  const detailsRef = useRef<HTMLDivElement>(null);
  const focusDetails = useRef(false);
  const factors = state.expanded ? matrix.factors : matrix.factors.slice(0, COMPACT_FACTORS);
  const columns = state.mode === "factors"
    ? factors.map((factor) => ({ id: factor.factor, short: factor.short, title: factor.label }))
    : matrix.events.map((event) => ({ id: event.id, short: short(unent(event.title), 42), title: unent(event.title) }));

  const getCell = (companyId: string, columnId: string) => {
    if (state.mode === "events") {
      const cell = matrix.event_cells[companyId]?.[columnId];
      const event = matrix.events.find((item) => item.id === columnId);
      return cell && { impact: cell.impact, why: cell.why, eventId: columnId, eventTitle: event?.title || "" };
    }
    const cell = matrix.factor_cells[companyId]?.[columnId];
    return cell?.total_events ? {
      impact: cell.impact, why: cell.why, eventId: cell.top_event_id, eventTitle: cell.top_event_title || "",
    } : undefined;
  };

  const selected = state.cell && getCell(state.cell.companyId, state.cell.columnId);
  const selectedCompany = matrix.companies.find((company) => company.id === state.cell?.companyId);
  const selectedColumn = columns.find((column) => column.id === state.cell?.columnId);
  useLayoutEffect(() => {
    if (focusDetails.current) {
      detailsRef.current?.focus();
      focusDetails.current = false;
    }
  }, [state.cell]);

  return (
    <>
      <div className="seg" role="group" aria-label="Срез матрицы">
        {([["factors", "По факторам"], ["events", "По событиям"]] as const).map(([mode, label]) => (
          <button type="button" key={mode} aria-pressed={state.mode === mode}
            className={`seg__btn ${state.mode === mode ? "is-on" : ""}`}
            onClick={() => {
              if (state.mode === mode) return;
              if (scrollRef.current) scrollRef.current.scrollLeft = 0;
              onChange({ ...state, mode, cell: null, scrollLeft: 0 });
            }}>
            {label}
          </button>
        ))}
      </div>

      {columns.length ? <div className="hx-scroll" ref={scrollRef} tabIndex={0} role="region" aria-label="Компании и факторы">
        <table className="hx-matrix">
          <thead>
            <tr>
              <th scope="col">Юрлицо</th>
              {columns.map((column) => <th key={column.id} scope="col" title={column.title}>{column.short}</th>)}
            </tr>
          </thead>
          <tbody>
            {matrix.companies.map((company) => (
              <tr key={company.id}>
                <th scope="row" className="portfolio-matrix__company">
                  <button type="button" className="hx-comp" onClick={() => goCompany(company.id)}>
                    <b>{company.label}</b>
                  </button>
                </th>
                {columns.map((column) => {
                  const cell = getCell(company.id, column.id);
                  const active = state.cell?.companyId === company.id && state.cell.columnId === column.id;
                  const label = cell?.impact === "mixed" ? "Смешанное влияние" : IMPACT[cell?.impact || ""] || IMPACT.watch;
                  return <td key={column.id}>
                    {cell ? <button type="button" className={`hx-cell hx-cell--${cell.impact}`}
                      aria-label={`${company.label}, ${column.title}, ${label}`}
                      aria-expanded={active} aria-controls={detailId}
                      onClick={() => {
                        focusDetails.current = !active;
                        onChange({ ...state, cell: active ? null : { companyId: company.id, columnId: column.id } });
                      }}>
                      <b>{label}</b>
                    </button> : <span className="hx-cell hx-cell--none" aria-label="Нет сигнала">—</span>}
                  </td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div> : <p className="muted">{matrix.status === "no_data" ? "Нет данных за выбранный период" : "Нет сигналов для матрицы за выбранный период"}</p>}

      {state.mode === "factors" && matrix.factors.length > COMPACT_FACTORS && <button type="button"
        className="portfolio-link" aria-expanded={state.expanded}
        onClick={() => {
          const cell = !state.expanded || factors.slice(0, COMPACT_FACTORS).some((f) => f.factor === state.cell?.columnId)
            ? state.cell : null;
          onChange({ ...state, expanded: !state.expanded, cell });
        }}>
        {state.expanded ? "Показать только основные факторы" : "Показать больше факторов"}
      </button>}

      <div id={detailId} ref={detailsRef} tabIndex={-1} hidden={!selected || !selectedCompany || !selectedColumn}
        className="portfolio-matrix__details">
        {selected && selectedCompany && selectedColumn && <>
          <h3>{selectedCompany.label} · {selectedColumn.title}</h3>
          <p>{selected.why ? unent(selected.why) : "Связь выявлена при оценке события по профилю компании."}</p>
          {selected.eventId && <button type="button" className="portfolio-link"
            onClick={() => openReport(selectedCompany.id, selected.eventId!, selected.eventTitle)}>
            Открыть разбор
          </button>}
        </>}
      </div>
    </>
  );
}
