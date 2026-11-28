import type { RadarPeriod } from "../../store/radarStore";
import { fmtDate, PERIOD_GEN, plural, short } from "../../utils/format";
import { ImpactTag } from "../../components/Widgets/Badges";
import { BusinessSignalCard } from "./BusinessSignalCard";
import { useAppStore } from "../../store/useAppStore";
import type { MutableRefObject } from "react";
import type { CompanyDetail, RiskGaugeData, ScoredEventItem } from "../../types/api";

interface RadarSummaryProps {
  c: CompanyDetail;
  period: RadarPeriod;
  all: ScoredEventItem[];
  risk: RiskGaugeData;
  lead: ScoredEventItem | undefined;
  splitRef: MutableRefObject<HTMLDivElement | null>;
}

export function RadarSummary({
  c,
  period,
  all,
  risk,
  lead,
  splitRef,
}: RadarSummaryProps) {
  const savedEvents = useAppStore((s) => s.savedEvents);
  const companyLabel = useAppStore((s) => s.me?.companies.find((company) => company.id === c.id)?.demo_label);
  const setFilter = useAppStore((s) => s.setFilter);

  const nRisks = all.filter((x) => x.impact === "risk" || x.impact === "mixed").length;
  const nOpps = all.filter((x) => x.impact === "opportunity").length;
  const nWatch = all.filter((x) => x.impact === "watch").length;
  const nSaved = Object.keys(savedEvents).length;

  const jumpTo = (cat: "risk" | "opportunity" | "watch" | "saved") => {
    setFilter(cat);
    splitRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <section className="hero hero--radar">
      <div className="hero__card">
        <div className="hero__kicker">
          Бизнес-радар · {c.id} · за {PERIOD_GEN[period]}
        </div>
        <div className="hero__head-row">
          <div className="hero__big">
            {all.length} {plural(all.length, "событие", "события", "событий")}
          </div>
          <div className="hero__counts" role="group" aria-label="Требует внимания">
            <button
              type="button"
              className={`hero__cnt hero__cnt--risk${nRisks ? "" : " is-zero"}`}
              onClick={() => jumpTo("risk")}
            >
              <span>Риски</span>
              <b>{nRisks}</b>
            </button>
            <button
              type="button"
              className={`hero__cnt hero__cnt--opp${nOpps ? "" : " is-zero"}`}
              onClick={() => jumpTo("opportunity")}
            >
              <span>Возможности</span>
              <b>{nOpps}</b>
            </button>
            <button
              type="button"
              className={`hero__cnt${nWatch ? "" : " is-zero"}`}
              onClick={() => jumpTo("watch")}
            >
              <span>Под наблюдением</span>
              <b>{nWatch}</b>
            </button>
            {nSaved > 0 && (
              <button
                type="button"
                className="hero__cnt"
                onClick={() => jumpTo("saved")}
              >
                <span>Избранное</span>
                <b>{nSaved}</b>
              </button>
            )}
          </div>
        </div>

        {lead && (lead.impact === "risk" || lead.impact === "mixed" ? (
          <section className="hero__top" aria-label="Главный бизнес-сигнал">
            <BusinessSignalCard key={`${c.id}:${period}:${lead.event.id}`} companyId={c.id}
              company={companyLabel || c.demo_label || c.okved} item={lead} risk={risk} period={period} />
          </section>
        ) : (
          <div className="hero__top">
            <div className="hero__row">
              <ImpactTag impact={lead.impact} />
              <span>
                Главное · {lead.event.source_tag || ""}, {fmtDate(lead.event.published)}
              </span>
            </div>
            <a className="hero__top-title" href={`#/event/${lead.event.id}`}>
              {short(lead.event.title, 140)}
            </a>
          </div>
        ))}
      </div>
    </section>
  );
}
