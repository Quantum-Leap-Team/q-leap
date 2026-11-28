import { ChevronDown, Layers, X } from "lucide-react";
import { type MouseEvent } from "react";
import { track } from "../../api/client";
import type { ScoredEventItem } from "../../types/api";
import {
  fmtDate,
  getTrustLevel,
  newsHeadline,
  plural,
  short,
  unent,
  whyLine,
} from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";
import {
  AiHoverBadge,
  EffectiveDateTag,
  ImpactTag,
} from "../../components/Widgets/Badges";

interface RadarEventCardProps {
  item: ScoredEventItem;
  selected: boolean;
  isNew: boolean;
  storyExpanded: boolean;
  onToggleStory: () => void;
  onAsk: () => void;
  askOpen: boolean;
  onSelect: (event: MouseEvent, eventId: string) => void;
}

export function RadarEventCard({
  item,
  selected,
  isNew,
  storyExpanded,
  onToggleStory,
  onSelect,
  onAsk,
  askOpen,
}: RadarEventCardProps) {
  const companyId = useAppStore((state) => state.companyId);
  const hideEvent = useAppStore((state) => state.hideEvent);
  const unhideEvent = useAppStore((state) => state.unhideEvent);
  const showToast = useAppStore((state) => state.showToast);

  const event = item.event;
  const cls = ["risk", "opportunity", "mixed"].includes(item.impact)
    ? item.impact
    : "watch";
  const also = (event.also_reported_by || []).length;
  const trust = event.is_synthetic ? null : getTrustLevel(event);
  const alsoTitle = also
    ? `Тот же сюжет: ${Array.from(
        new Set((event.also_reported_by || []).map((a) => a.source_tag))
      ).join(", ")}`
    : undefined;

  return (
    <article
      className={`item item--${cls}${selected ? " is-selected" : ""}`}
      onClick={(click) => onSelect(click, event.id)}
    >
      {/* Верхняя полоса: главный статус + дата вступления + AI-бейдж и скрытие */}
      <div className="item__top">
        <ImpactTag impact={item.impact} />
        {item.priority_risk && <strong className="item__priority">Приоритетный риск</strong>}
        <EffectiveDateTag event={event} />
        {isNew && <span className="new-dot">Новое</span>}
        {event.is_synthetic && (
          <span className="demo-tag" title="Синтетическое событие для демонстрации">
            Демо
          </span>
        )}
        <span className="item__right">
          <span className="item__date-muted">{fmtDate(event.published)}</span>
          <AiHoverBadge
            whyText={whyLine(item)}
            modelImportance={item.model_importance}
          />
          <button
            type="button"
            className="hide-btn"
            data-hide={event.id}
            title="Не про мой бизнес — скрыть и опустить похожие"
            aria-label="Скрыть новость"
            onClick={(e) => {
              e.stopPropagation();
              hideEvent(item, companyId);
              track("hide", { event_id: event.id, company_id: companyId });
              showToast("Скрыто. Похожие новости опущены ниже в ленте", false, {
                label: "Вернуть",
                onClick: () => unhideEvent(event.id, companyId),
              });
            }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </span>
      </div>

      {item._lowered && (
        <div className="lowered">
          ▼ Ниже в ленте: вы скрыли похожие новости ({item._lowered})
        </div>
      )}

      <a className="item__title" href={`#/event/${event.id}`}>
        {newsHeadline(item)}
      </a>
      <button type="button" className="preview__more item__ask"
        aria-expanded={askOpen} onClick={(e) => { e.stopPropagation(); onAsk(); }}>
        Уточнить у AI
      </button>

      {item.story &&
        (() => {
          const otherUpdates = (item.story.updates || []).filter((u) => u.id !== event.id);
          if (!otherUpdates.length) return null;
          return (
            <div className="story-box" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className={`story-box__toggle ${storyExpanded ? "is-open" : ""}`}
                aria-expanded={Boolean(storyExpanded)}
                onClick={() => onToggleStory()}
              >
                <span className="story-box__badge">
                  <Layers size={12} aria-hidden="true" />
                  Живой сюжет
                </span>
                <span className="story-box__cnt">
                  ещё {otherUpdates.length}{" "}
                  {plural(otherUpdates.length, "событие", "события", "событий")}
                </span>
                <span className="story-box__delta">
                  {short(unent(item.story.delta), 96)}
                </span>
                <ChevronDown size={14} className="story-box__chev" aria-hidden="true" />
              </button>

              {storyExpanded && (
                <ol className="story-tl">
                  {otherUpdates.map((u, uIdx) => (
                    <li
                      key={u.id}
                      className={`story-tl__item ${uIdx === 0 ? "is-latest" : ""}`}
                    >
                      <span
                        className={`story-tl__dot story-tl__dot--${
                          u.impact === "risk"
                            ? "risk"
                            : u.impact === "opportunity"
                              ? "opp"
                              : "watch"
                        }`}
                        aria-hidden="true"
                      />
                      <div className="story-tl__body">
                        <div className="story-tl__meta">
                          <span>{fmtDate(u.published)}</span>
                          {u.source_tag && <span>{u.source_tag}</span>}
                          {uIdx === 0 &&
                            String(u.published || "") > String(event.published || "") && (
                              <span className="story-tl__new">Новое</span>
                            )}
                        </div>
                        <a className="story-tl__link" href={`#/event/${u.id}`}>
                          {unent(u.title)}
                        </a>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          );
        })()}

      <div className="item__foot">
        {/* Второстепенные детали (источник, доверие, теги) убраны на второй уровень */}
        <div className="item__secondary-meta">
          {!event.is_synthetic && (
            <span className="item__src-quiet" title={alsoTitle}>
              {trust ? `${trust.label}: ` : ""}
              {event.source_tag || ""}
              {also ? ` +${also}` : ""}
            </span>
          )}
          {(event.factors || []).slice(0, 2).map((f, idx) => (
            <span
              key={idx}
              className="chip chip--quiet"
              title={f.by_model ? "Тема определена моделью" : undefined}
            >
              {f.label}
            </span>
          ))}
        </div>
        <div className="item__foot-btns">
          <a className="btn btn--small" href={`#/event/${event.id}`}>
            Разобрать
          </a>
        </div>
      </div>

    </article>
  );
}
