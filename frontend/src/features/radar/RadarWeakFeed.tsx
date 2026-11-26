import { fmtDate, plural, unent, whyLine } from "../../utils/format";
import { ImpactTag } from "../../components/Widgets/Badges";
import type { Dispatch, SetStateAction, MutableRefObject } from "react";
import type { ScoredEventItem } from "../../types/api";
import type { MouseEvent } from "react";

interface RadarWeakFeedProps {
  includeWeak: boolean;
  weakSectionRef: MutableRefObject<HTMLDivElement | null>;
  weakFilteredItems: ScoredEventItem[];
  weakTotal: number;
  weakReturned: number;
  q: string;
  weakShownItems: ScoredEventItem[];
  handleCardClick: (event: MouseEvent, eventId: string) => void;
  setWeakShown: Dispatch<SetStateAction<number>>;
}

export function RadarWeakFeed({
  includeWeak,
  weakSectionRef,
  weakFilteredItems,
  weakTotal,
  weakReturned,
  q,
  weakShownItems,
  handleCardClick,
  setWeakShown,
}: RadarWeakFeedProps) {
  return (
    <>
      {includeWeak && (
        <section
          className="radar-weak-section"
          id="weakBox"
          ref={weakSectionRef}
          aria-label="Слабый информационный фон"
        >
          <div className="radar-weak-section__head">
            <span className="radar-weak-section__title">Слабый информационный фон</span>
            <span className="radar-weak-section__note">
              {weakFilteredItems.length > 0
                ? `${weakFilteredItems.length} ${plural(
                    weakFilteredItems.length,
                    "новость",
                    "новости",
                    "новостей"
                  )} со слабой связью с вашим бизнесом — скоринг ниже порога значимости${
                    weakTotal > weakReturned
                      ? `; показаны первые ${weakReturned} из ${weakTotal}`
                      : ""
                  }`
                : q
                  ? "По вашему запросу слабых событий нет"
                  : weakTotal > 0
                    ? `Слабые события (${weakTotal}) не попали в выдачу — уточните период`
                    : "Слабых событий за этот период нет"}
            </span>
          </div>
          {weakShownItems.length > 0 && (
            <>
              <div className="feed feed--weak">
                {weakShownItems.map((x) => {
                  const ev = x.event;
                  return (
                    <article
                      key={ev.id}
                      className="item item--watch item--weak"
                      onClick={(e) => handleCardClick(e, ev.id)}
                    >
                      <div className="item__top">
                        <ImpactTag impact={x.impact} />
                        {!ev.is_synthetic && <span>{ev.source_tag || ""}</span>}
                        <span>{fmtDate(ev.published)}</span>
                        {ev.is_synthetic && (
                          <span
                            className="demo-tag"
                            title="Синтетическое событие для демонстрации"
                          >
                            Демо
                          </span>
                        )}
                      </div>
                      <a className="item__title" href={`#/event/${ev.id}`}>
                        {unent(ev.title)}
                      </a>
                      <div className="item__why">{whyLine(x)}</div>
                    </article>
                  );
                })}
              </div>
              {weakFilteredItems.length > weakShownItems.length && (
                <div className="more">
                  <button
                    className="btn btn--ghost btn--small"
                    type="button"
                    onClick={() => setWeakShown((v) => v + 20)}
                  >
                    Показать ещё{" "}
                    {Math.min(20, weakFilteredItems.length - weakShownItems.length)} из{" "}
                    {weakFilteredItems.length - weakShownItems.length}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}
