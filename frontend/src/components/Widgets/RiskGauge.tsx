import React from "react";
import type { RiskGaugeData } from "../../types/api";
import { PERIOD_GEN, plural, RISK_LVL } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";

export const RiskGauge: React.FC<{ risk?: RiskGaugeData | null; period?: string; indexCompany?: string; compact?: boolean }> = ({ risk, period, indexCompany, compact }) => {
  const activePeriod = useAppStore((s) => s.period);
  if (!risk) return null;

  const [label, color] = RISK_LVL[risk.level] || RISK_LVL.low;
  if (compact) return <div className="risk-gauge-compact">
    <span>Индекс риска{indexCompany && " группы"}</span>
    <div><strong>{risk.index}</strong> из 100</div>
    {indexCompany && <small title={indexCompany}>Максимум по юрлицам</small>}
  </div>;
  const percentile = risk.calibrated ? risk.percentile : null;
  const arc = "M24 118 A96 96 0 0 1 216 118";

  return (
    <section className="w gauge">
      <div className="w__head">
        <h3>Индекс риска{indexCompany && " группы"}</h3>
      </div>
      <svg viewBox="0 0 240 130" role="img" aria-label={`Индекс риска ${risk.index} из 100`}>
        <path d={arc} fill="none" stroke="var(--fill)" strokeWidth="12" strokeLinecap="round" />
        {risk.index > 0 && (
          <path
            d={arc}
            fill="none"
            stroke={color}
            strokeWidth="12"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${risk.index} 100`}
          />
        )}
        <text x="120" y="112" textAnchor="middle" className="gauge__num">
          {risk.index}<tspan className="gauge__scale"> из 100</tspan>
        </text>
      </svg>
      <div className={`gauge__val gauge__val--${risk.level}`}>{label}</div>
      {indexCompany && <p className="small muted">По компании с максимальным индексом в группе — {indexCompany}.</p>}
      {percentile != null && (
        <p className="small muted">Выше, чем у {percentile}% компаний в выборке</p>
      )}
      <details className="gauge__explanation">
        <summary>Из чего сложился индекс</summary>
        <div className="gauge__info"><RiskIndexFactors risk={risk} period={period ?? activePeriod} /></div>
      </details>
    </section>
  );
};

export function RiskIndexFactors({ risk, period }: { risk: RiskGaugeData; period: string }) {
  const contributors = risk.contributors || [];
  const eventCount = risk.events ?? 0;
  const per = PERIOD_GEN[period] || "выбранный период";
  return <>
    {eventCount > 0 ? (
      <p>За {per} в расчёт вошло {eventCount} {plural(eventCount, "событие", "события", "событий")}.</p>
    ) : (
      <p>За {per} нет событий, которые повлияли на индекс.</p>
    )}
    {contributors.length > 0 && (
      <ul className="gauge__contributors" aria-label="Основные факторы">
        {contributors.map((c) => (
          <li key={c.label}>
            <span>{c.label}</span>
            <span>
              {c.events} {plural(c.events, "событие", "события", "событий")}
              {c.share != null && ` · ${Math.round(c.share * 100)}% вклада`}
            </span>
          </li>
        ))}
      </ul>
    )}
    <p>В индекс входят значимые события с риском или смешанным влиянием. Чем сильнее связь с компанией, тем больше вклад.
      При одинаковой связи событие со смешанным влиянием весит вдвое меньше рискового.</p>
  </>;
}
