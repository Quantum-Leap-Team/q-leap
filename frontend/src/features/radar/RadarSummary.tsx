import type { RadarPeriod } from "../../store/radarStore";
import { BRIEF_LABEL, fmtDate, PERIOD_GEN, plural, short } from "../../utils/format";
import { ImpactTag } from "../../components/Widgets/Badges";
import { TodoAttentionCard } from "../../components/Widgets/TodoAttentionCard";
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
  feed,
  ctx,
  lead,
  splitRef,
  briefLoading,
  runBrief,
  briefRef,
}: RadarSummaryProps) {
  return (
    <section className="hero">
      <div className="hero__card">
        <div className="hero__kicker">
          Бизнес-радар, {c.id}, за {PERIOD_GEN[period]}
        </div>
        <div className="hero__big">
          {all.length} {plural(all.length, "событие", "события", "событий")}
        </div>
        <div className="hero__sub">
          важных для вашей компании
          {feed.summary?.merged_duplicates
            ? `, повторов объединено: ${feed.summary.merged_duplicates}`
            : ""}
        </div>
        {ctx.role_label && ctx.role_focus && (
          <div className="hero__role-lens">
            <b>{ctx.role_label}:</b> {ctx.role_focus}
          </div>
        )}
        {lead && (
          <div className="hero__top">
            <div className="hero__row">
              <ImpactTag impact={lead.impact} />
              <span>
                Главное, {lead.event.source_tag || ""}, {fmtDate(lead.event.published)}
              </span>
            </div>
            <a className="hero__top-title" href={`#/event/${lead.event.id}`}>
              {short(lead.event.title, 140)}
            </a>
          </div>
        )}
      </div>

      <TodoAttentionCard
        items={all}
        asLinks={false}
        onSelectCategory={() => {
          splitRef.current?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          });
        }}
      />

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
