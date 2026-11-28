import { Link } from "react-router-dom";
import { RiskDisclosure } from "../../components/Widgets/RiskExplanation";
import type { PortfolioDirection, PortfolioPrioritySignal, RiskGaugeData } from "../../types/api";
import { unent } from "../../utils/format";

type OpenReport = (companyId: string, eventId: string, title: string) => void;

interface PortfolioSignalCardProps {
  signal: PortfolioPrioritySignal;
  risk: RiskGaugeData | null;
  period: string;
  indexCompany?: string;
  open: boolean;
  onToggle: () => void;
  onOpenReport: OpenReport;
  showCompanyChips?: boolean;
}

export function PortfolioSignalCard({ signal, risk, period, indexCompany, open, onToggle, onOpenReport, showCompanyChips }: PortfolioSignalCardProps) {
  const { item, event_id: eventId } = signal;
  const affected = signal.risk_companies?.length ? signal.risk_companies : item.companies.slice(0, item.strong);
  return (
    <article className="panel portfolio-signal">
      <RiskDisclosure event={item.event} companies={signal.risk_companies ?? []} risk={risk}
        period={period} indexCompany={indexCompany} open={open} onToggle={onToggle}
        reportLink={(companyId) => <Link to={`/event/${encodeURIComponent(eventId)}`}
          onClick={(e) => { e.preventDefault(); onOpenReport(companyId, eventId, item.event.title); }}>
          Открыть разбор для юрлица
        </Link>} />
      {showCompanyChips && affected.length > 0 && <div className="hits portfolio-signal__companies" role="group" aria-label="Разборы по юрлицам">
        {affected.map((company) => <button className="hit" type="button" key={company.id}
          aria-label={`Открыть разбор для ${company.label}`}
          onClick={() => onOpenReport(company.id, eventId, item.event.title)}>{company.label}</button>)}
      </div>}
    </article>
  );
}

export function PortfolioDirections({ directions, onOpenReport }: {
  directions: PortfolioDirection[];
  onOpenReport: OpenReport;
}) {
  return (
    <section className="portfolio-section" aria-labelledby="portfolio-directions">
      <h2 id="portfolio-directions">По направлениям</h2>
      <ul className="panel portfolio-directions">
        {directions.map((direction) => (
          <li key={direction.section ?? "unknown"}>
            <h3>{direction.label}</h3>
            {direction.status !== "signals" ?
              <span className="muted">{direction.status === "no_signals" ? "Существенных сигналов за период нет" :
                direction.section ? "Нет данных за выбранный период" : "Нет данных об основном ОКВЭД"}</span>
              : <div className="portfolio-directions__signals">
                {([["Риск", direction.risk], ["Возможность", direction.opportunity]] as const).map(([label, signal]) =>
                  signal && <div key={label}>
                    <b>{label}</b>{" "}
                    <Link className="portfolio-link" title={unent(signal.headline)}
                      to={`/event/${encodeURIComponent(signal.event_id)}`}
                      onClick={(e) => {
                        e.preventDefault();
                        onOpenReport(signal.lead_company_id, signal.event_id, signal.headline);
                      }}>
                      {unent(signal.effect || signal.headline)}
                    </Link>
                  </div>,
                )}
              </div>}
          </li>
        ))}
      </ul>
    </section>
  );
}
