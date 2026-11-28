import { useId } from "react";
import { Link } from "react-router-dom";
import { ImpactTag } from "../../components/Widgets/Badges";
import type { PortfolioCompanyStat, PortfolioDirection, PortfolioEventItem, PortfolioSignal } from "../../types/api";
import { fmtDate, plural, unent } from "../../utils/format";

type OpenReport = (companyId: string, eventId: string, title: string) => void;

interface PortfolioSignalCardProps {
  signal: PortfolioSignal & { item: PortfolioEventItem };
  companies: PortfolioCompanyStat[];
  open: boolean;
  onToggle: () => void;
  onOpenReport: OpenReport;
}

export function PortfolioSignalCard({ signal, companies, open, onToggle, onOpenReport }: PortfolioSignalCardProps) {
  const detailsId = useId();
  const { item } = signal;
  const lead = item.companies.find((company) => company.id === signal.lead_company_id);
  const direction = companies.find((company) => company.id === signal.lead_company_id)?.section_name;
  return (
    <article className="panel portfolio-signal">
      <div className="portfolio-signal__meta">
        <ImpactTag impact={signal.impact} />
        {direction && <span>{direction}</span>}
        {signal.effective_date && <span>{signal.deadline_soon ? "Ближайший срок" : "Срок"} {fmtDate(signal.effective_date + "T00:00:00")}</span>}
      </div>
      <h3>{unent(signal.headline)}</h3>
      <p className="small"><span className="muted">Затронутый процесс</span> {unent(signal.process)}</p>
      {signal.basis && <p className="portfolio-signal__basis"><span className="muted">Почему важно</span> {unent(signal.basis)}</p>}
      <p className="small">
        <b>{lead?.label}</b>{item.strong > 1 && <> и ещё {item.strong - 1}</>}
        <span className="muted"> · касается {item.strong} из {companies.length}</span>
      </p>
      <p className="portfolio-signal__check"><b>Что поручить</b> {signal.next_step}</p>
      <div className="portfolio-links">
        <button type="button" className="portfolio-link" aria-expanded={open} aria-controls={detailsId} onClick={onToggle}>
          {open ? "Скрыть юрлица и основания" : "Показать юрлица и основания"}
        </button>
        <Link className="portfolio-link" to={`/event/${encodeURIComponent(signal.event_id)}`}
          onClick={(e) => { e.preventDefault(); onOpenReport(signal.lead_company_id, signal.event_id, item.event.title); }}>
          Открыть разбор
        </Link>
      </div>
      <div id={detailsId} hidden={!open} className="portfolio-signal__details">
        <p className="muted small">
          Оценено {companies.length} {plural(companies.length, "юрлицо", "юрлица", "юрлиц")} · сигнал касается {item.strong}
        </p>
        <ul>
          {item.companies.map((company, index) => (
            <li key={company.id}>
              <div className="portfolio-signal__meta">
                <b>{company.label}</b>
                <ImpactTag impact={company.impact} />
                {index >= item.strong && <span className="muted">Слабая связь</span>}
              </div>
              {company.why && <p>{unent(company.why)}</p>}
              <Link className="portfolio-link" to={`/event/${encodeURIComponent(signal.event_id)}`}
                onClick={(e) => { e.preventDefault(); onOpenReport(company.id, signal.event_id, item.event.title); }}>
                Открыть разбор для юрлица
              </Link>
            </li>
          ))}
        </ul>
      </div>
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
