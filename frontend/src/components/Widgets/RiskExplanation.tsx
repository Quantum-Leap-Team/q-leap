import { useId } from "react";
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { EventCard, RiskExplanation, RiskGaugeData } from "../../types/api";
import { PERIOD_GEN, unent } from "../../utils/format";
import { ImpactTag } from "./Badges";
import { RiskIndexFactors } from "./RiskGauge";
import styles from "./RiskExplanation.module.css";

type RiskCompany = RiskExplanation & { id: string; label: string };

export function RiskDisclosure({ event, companies, risk, period, indexCompany, open, onToggle, reportLink, inline, recommendation }: {
  event: EventCard;
  companies: RiskCompany[];
  risk?: RiskGaugeData | null;
  period: string;
  indexCompany?: string;
  open: boolean;
  onToggle: () => void;
  reportLink: (companyId: string) => ReactNode;
  inline?: boolean;
  recommendation?: ReactNode;
}) {
  const detailsId = useId();
  const lead = companies[0];
  const sourceName = event.is_synthetic ? "Демо-событие" : event.source_tag || "Публикация";
  const sources = [{ source_tag: sourceName, link: event.link }, ...(event.also_reported_by || [])];
  const uniqueSources = [...new Map(sources.map((source) => [source.link || source.source_tag, source])).values()];
  const per = PERIOD_GEN[period] || "выбранный период";
  return (
    <div className={`${styles.card}${inline ? ` ${styles.inline}` : ""}`}>
      <div className={styles.badge}>
        <ImpactTag impact="risk" label={lead?.severity === "high" ? "Высокий риск" : "Риск"} />
      </div>
      <div className={styles.copy}>
        <p className={styles.summary}>{unent(lead?.summary || event.title)}</p>
        {recommendation && <p className={styles.recommendation}>{recommendation}</p>}
      </div>
      <button className={styles.toggle} type="button" aria-expanded={open} aria-controls={detailsId} onClick={onToggle}>
        Почему такая оценка <ChevronDown size={15} aria-hidden="true" />
      </button>
      <div className={styles.details} id={detailsId} hidden={!open}>
        <h4>Кого касается сигнал</h4>
        <ul className={styles.companies}>
          {companies.map((company) => (
            <li key={company.id}>
              <strong>{company.label}</strong>
              <dl>
                <div>
                  <dt>Серьёзность</dt>
                  <dd><b>{company.severity === "high" ? "Высокая" : "Обычная"}.</b>{" "}
                    {unent(company.severity_basis || event.title)}</dd>
                </div>
                <div>
                  <dt>Применимость</dt>
                  <dd><b>{company.applicability === "confirmed" ? "Подтверждена" : "Нужно уточнить"}.</b>{" "}
                    {unent(company.applicability_basis)}
                    {company.check && company.check !== lead.check && <> Уточните, {unent(company.check)}.</>}</dd>
                </div>
              </dl>
              {reportLink(company.id)}
            </li>
          ))}
        </ul>
        <h4>Источники</h4>
        <ul className={styles.sources}>
          {uniqueSources.map((source) => (
            <li key={source.link || source.source_tag}>
              {source.link && /^https?:\/\//i.test(source.link)
                ? <a href={source.link} target="_blank" rel="noreferrer">{unent(source.source_tag)}</a>
                : unent(source.source_tag)}
            </li>
          ))}
          {companies.some((company) => company.applicability_basis) && <li>Профили юрлиц</li>}
        </ul>
        {risk && <section className={styles.index}>
          <h4>Индекс риска {indexCompany ? "группы" : "компании"} за {per}</h4>
          <p className={styles.score}><strong>{risk.index}</strong> из 100</p>
          {indexCompany && <p>По компании с максимальным индексом в группе — {indexCompany}.</p>}
          {risk.calibrated && risk.percentile != null && <p>Выше, чем у {risk.percentile}% компаний в выборке</p>}
          <RiskIndexFactors risk={risk} period={period} />
        </section>}
      </div>
    </div>
  );
}
