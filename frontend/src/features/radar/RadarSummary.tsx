import type { RadarPeriod } from "../../store/radarStore";
import { BRIEF_LABEL, fmtDate, PERIOD_GEN, plural, short } from "../../utils/format";
import { ImpactTag } from "../../components/Widgets/Badges";
import { useAppStore } from "../../store/useAppStore";
import type { MutableRefObject } from "react";
import type {
  ScoredEventItem,
  FeedResponse,
  CompanyDetail,
  CompanyContextResponse,
} from "../../types/api";

interface RadarSummaryProps {
  c: CompanyDetail;
  period: RadarPeriod;
  all: ScoredEventItem[];
  feed: FeedResponse;
  ctx: CompanyContextResponse;
  lead: ScoredEventItem | undefined;
  splitRef: MutableRefObject<HTMLDivElement | null>;
  briefLoading: boolean;
  runBrief: (refresh?: boolean) => Promise<void>;
  briefRef: MutableRefObject<HTMLDivElement | null>;
}

export function RadarSummary({
  c,
  period,
  all,
  lead,
  splitRef,
  briefLoading,
  runBrief,
  briefRef,
}: RadarSummaryProps) {
  const savedEvents = useAppStore((s) => s.savedEvents);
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

        {lead && (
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
        )}
      </div>

      <div className="hero__card promo promo--radar">
        <div>
          <h3>Сводка за {BRIEF_LABEL[period] || "период"}</h3>
          <p>
            AI соберёт главное в одну страницу: темы, риски и возможности, позицию
            Альфа-Банка и что сделать. Со ссылками на источники.
          </p>
        </div>
        <button
          className="btn btn--small"
          id="briefBtn2"
          type="button"
          disabled={briefLoading}
          onClick={() => {
            runBrief(false);
            briefRef.current?.scrollIntoView({
              behavior: "smooth",
              block: "start",
            });
          }}
        >
          Собрать сводку
        </button>
      </div>
    </section>
  );
}
