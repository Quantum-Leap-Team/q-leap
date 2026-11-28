import { Landmark } from "lucide-react";
import { InlineCitations } from "../../components/Widgets/Badges";
import type { InsightReport } from "../../types/api";
import { unent } from "../../utils/format";

const CMI_BOILERPLATE_RE =
  /данный материал предназначен|для распространения в российской федерации|не является индивидуальной инвестиционной|не является (?:публичной )?офертой|отказ от ответственности|ао\s*[«"]?альфа-банк[»"]?\s*\(далее|копирование и распространение|все права защищены/i;

function cleanBankText(raw: string): string {
  return unent(raw || "")
    .replace(/\s+/g, " ")
    .replace(/([а-яё])\.\s+([а-яё])/g, "$1 $2")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
}

function normKey(raw: string): string {
  return cleanBankText(raw).toLowerCase().slice(0, 90);
}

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
  const rawItems = insight.bank_view?.items || [];
  const items = rawItems.filter((item) => {
    const t = cleanBankText(item.text);
    return t.length > 20 && !CMI_BOILERPLATE_RE.test(t);
  });

  const usedTitles = new Set<string>();
  const usedTexts = new Set<string>();
  for (const item of items) {
    usedTexts.add(normKey(item.text));
    for (const id of item.evidence || []) {
      const ev = insight.evidence?.[id];
      if (ev?.type === "bank_research" && ev.title) {
        usedTitles.add(ev.title.toLowerCase());
      }
    }
  }

  const precedents = (insight.historical_precedents || []).filter((p) => {
    const excerpt = cleanBankText(p.excerpt);
    if (excerpt.length < 25 || CMI_BOILERPLATE_RE.test(excerpt)) return false;
    if (p.title && usedTitles.has(p.title.toLowerCase())) return false;
    if (usedTexts.has(normKey(excerpt))) return false;
    return true;
  });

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
        const text = cleanBankText(item.text);
        return (
          <blockquote key={index} className="bank-quote">
            <div>
              {text}
              <InlineCitations
                ids={item.evidence}
                claimText={text}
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
                <p>{cleanBankText(precedent.excerpt)}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
