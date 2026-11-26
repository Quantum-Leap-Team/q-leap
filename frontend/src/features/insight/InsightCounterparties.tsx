import type { InsightReport } from "../../types/api";
import type { DrawerState } from "../../store/useAppStore";

interface InsightCounterpartiesProps {
  allCounterparties: {
    rel: string;
    hit: boolean;
    id: string;
    okved?: string;
    section_name?: string;
  }[];
  openDrawer: (drawer: DrawerState) => void;
  insight: InsightReport;
}

export function InsightCounterparties({
  allCounterparties,
  openDrawer,
  insight,
}: InsightCounterpartiesProps) {
  return (
    <>
      {allCounterparties.length > 0 && (
        <div className="panel">
          <div className="panel__title">Контрагенты и группа</div>
          <ul className="ins-cp-list">
            {allCounterparties.slice(0, 6).map((cp) => (
              <li key={`${cp.rel}-${cp.id}`}>
                <button
                  type="button"
                  className={`ins-cp-item ${cp.hit ? "is-hit" : ""}`}
                  onClick={() =>
                    openDrawer({
                      kind: "counterparty",
                      title: `${cp.rel} ${cp.id}`,
                      counterparty: {
                        companyId: insight.company.id,
                        cpId: cp.id,
                        label: cp.rel,
                      },
                    })
                  }
                >
                  <div>
                    <div className="ins-cp-item__top">
                      <b>{cp.section_name || cp.okved || cp.id}</b>
                      {cp.hit && <span className="ins-cp-hit">Затронут</span>}
                    </div>
                    <div className="small muted">
                      {cp.rel}, {cp.id}
                    </div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
