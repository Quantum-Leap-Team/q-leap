import { Landmark } from "lucide-react";
import { InlineCitations } from "../../components/Widgets/Badges";
import type { InsightReport } from "../../types/api";
import { unent } from "../../utils/format";

interface InsightBankAnalyticsProps {
  insight: InsightReport;
  citationNumbers: Record<string, number>;
  prominent?: boolean;
}

export function InsightBankAnalytics({
  insight,
  citationNumbers,
  prominent = false,
}: InsightBankAnalyticsProps) {
  const items = insight.bank_view?.items || [];
  const precedents = insight.historical_precedents || [];
  const note = insight.bank_view?.note || (!items.length ? "По этому событию пока нет оценки Альфа-Банка." : "");

  return (
    <section
      className={prominent ? "ins-bank-spotlight" : "ins-sec ins-sec--bank"}
      aria-label="Позиция Альфа-Банка"
    >
      {prominent && (
        <div className="ins-bank-spotlight__head">
          <div className="ins-bank-spotlight__title">
            <Landmark size={16} aria-hidden="true" />
            <h2>Позиция Альфа-Банка</h2>
          </div>
          <span className="ins-bank-spotlight__badge">ЦМИ Альфа-Банка</span>
        </div>
      )}
      {items.map((item, index) => {
        const source = (item.evidence || [])
          .map((id) => insight.evidence?.[id])
          .find((evidence) => evidence?.type === "bank_research");
        return (
          <blockquote key={index} className="bank-quote">
            <div>
              {unent(item.text)}
              <InlineCitations
                ids={item.evidence}
                claimText={item.text}
                evidenceMap={insight.evidence}
                citeNumberMap={citationNumbers}
              />
            </div>
            <footer className="bank-quote__src">
              {source ? (
                <>
                  {unent(source.title)}
                  {source.date && `, ${source.date}`}
                  {source.stale && " (архивный выпуск)"}
                </>
              ) : "Центр макроэкономического анализа Альфа-Банка"}
            </footer>
          </blockquote>
        );
      })}

      {note && <div className="ins-caveat">{unent(note)}</div>}

      {precedents.length > 0 && (
        <div className="ins-prec">
          <div className="ins-prec__title">Исторический ориентир из архива ЦМИ</div>
          <div className="ins-prec__list">
            {precedents.map((precedent) => (
              <div key={precedent.id} className="ins-prec__item">
                <div className="ins-prec__top">
                  <b>{unent(precedent.title)}</b>
                  {precedent.date && <span className="small muted">{precedent.date}</span>}
                </div>
                <p>{unent(precedent.excerpt)}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
