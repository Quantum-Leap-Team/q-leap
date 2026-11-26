import { IMPACT, short, unent } from "../../utils/format";
import type { InsightReport } from "../../types/api";

interface InsightRelatedEventsProps {
  insight: InsightReport;
  factors: Record<string, { label?: string; short?: string }>;
}

export function InsightRelatedEvents({ insight, factors }: InsightRelatedEventsProps) {
  return (
    <>
      {(insight.related_events || []).length > 0 && (
        <div className="panel">
          <div className="panel__title">Похожие события</div>
          <div className="ins-rel-list">
            {insight.related_events.slice(0, 4).map((r) => (
              <a key={r.id} className="ins-rel-item" href={`#/event/${r.id}`}>
                <span>{short(unent(r.title), 84)}</span>
                <small className="muted">
                  {(r.common_factors || [])
                    .slice(0, 2)
                    .map((f) => factors[f]?.short || f)
                    .join(", ")}
                  {r.impact && IMPACT[r.impact] ? `, ${IMPACT[r.impact]}` : ""}
                </small>
              </a>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
