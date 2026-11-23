import React, { useState } from "react";
import type { RiskGaugeData } from "../../types/api";
import { PERIOD_GEN, plural, RISK_LVL } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";

export const RiskGauge: React.FC<{ risk?: RiskGaugeData | null }> = ({
  risk,
}) => {
  const period = useAppStore((s) => s.period);
  const [infoOpen, setInfoOpen] = useState(false);

  if (!risk) return null;
  const [label, col] = RISK_LVL[risk.level] || RISK_LVL.low;
  const v = risk.calibrated ? risk.percentile ?? risk.index : risk.index;
  const per = PERIOD_GEN[period] || "период";
  const top = (risk.contributors || [])
    .slice(0, 2)
    .map(
      (c) =>
        `${c.label} (${c.events} ${plural(
          c.events,
          "событие",
          "события",
          "событий"
        )})`
    )
    .join(", ");
  const arc = "M24 118 A96 96 0 0 1 216 118";

  return (
    <section className="w gauge">
      <div className="w__head">
        <h3>Индикатор риска</h3>
        <button
          className="info-btn"
          type="button"
          aria-expanded={infoOpen}
          aria-label="Как считается индикатор"
          onClick={() => setInfoOpen(!infoOpen)}
        >
          i
        </button>
      </div>
      {infoOpen && (
        <div className="gauge__info">
          <p>
            Показывает, насколько велик риск для компании за {per} по сравнению
            с другими крупными компаниями.
          </p>
          <p>
            Учитываются события с негативным влиянием на компанию: чем сильнее,
            свежее и ближе к её бизнесу событие, тем больше вклад. Несколько
            сильных событий усиливают друг друга, много слабых — почти нет.
          </p>
          {risk.calibrated ? (
            <p>
              {risk.percentile}% — риск выше, чем у {risk.percentile}% крупных
              компаний. До 50% — низкий, до 90% — умеренный, выше — высокий.
            </p>
          ) : (
            <p>Шкала ещё калибруется по крупным компаниям.</p>
          )}
          {top && <p>Основной вклад: {top}.</p>}
        </div>
      )}
      <svg viewBox="0 0 240 130" role="img" aria-label={label}>
        <path
          d={arc}
          fill="none"
          stroke="var(--fill)"
          strokeWidth="12"
          strokeLinecap="round"
        />
        <path
          d={arc}
          fill="none"
          stroke={col}
          strokeWidth="12"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${Math.max(v, 0.5)} 100`}
        />
        <text x="120" y="112" textAnchor="middle" className="gauge__num">
          {v}
          {risk.calibrated ? "%" : ""}
        </text>
      </svg>
      <div className={`gauge__val gauge__val--${risk.level}`}>{label}</div>
    </section>
  );
};
