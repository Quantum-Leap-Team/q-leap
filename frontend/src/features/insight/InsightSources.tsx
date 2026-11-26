import { EV_TYPE_LABELS, short, unent } from "../../utils/format";
import { getRefInfo } from "../../components/Widgets/Badges";
import type { EvidenceRecord, InsightReport } from "../../types/api";
import type { DrawerState } from "../../store/useAppStore";

interface InsightSourcesProps {
  usedEvidence: [string, EvidenceRecord][];
  citationNumbers: Record<string, number>;
  insight: InsightReport;
  openDrawer: (drawer: DrawerState) => void;
}

export function InsightSources({
  usedEvidence,
  citationNumbers,
  insight,
  openDrawer,
}: InsightSourcesProps) {
  return (
    <>
      {usedEvidence.length > 0 && (
        <div className="panel ins-sources-card">
          <div className="panel__title">Источники разбора ({usedEvidence.length})</div>
          <ul className="ins-src-list">
            {usedEvidence
              .slice()
              .sort(
                (a, b) => (citationNumbers[a[0]] || 999) - (citationNumbers[b[0]] || 999)
              )
              .map(([eid, v]) => {
                const rInfo = getRefInfo(eid, insight.evidence);
                return (
                  <li key={eid}>
                    <button
                      type="button"
                      className="ins-src-item"
                      onClick={() =>
                        openDrawer({
                          kind: "evidence",
                          title: unent(v.title),
                          evidenceId: eid,
                          evidence: v,
                        })
                      }
                    >
                      {citationNumbers[eid] && (
                        <sup className={`cite cite--${rInfo.cls}`}>
                          {citationNumbers[eid]}
                        </sup>
                      )}
                      <span className="ins-src-item__body">
                        <span className="ins-src-item__title">
                          {short(unent(v.title), 72)}
                        </span>
                        <span className="ins-src-item__meta">
                          {EV_TYPE_LABELS[v.type] || v.type}
                          {v.date ? `, ${v.date}` : ""}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
          </ul>
        </div>
      )}
    </>
  );
}
