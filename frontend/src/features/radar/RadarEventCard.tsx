import { ArrowUp, ChevronDown, Layers, Sparkles, Star, X } from "lucide-react";
import { useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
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
  affectedCompanies?: ReactNode;
  group?: boolean;
  onOpenReport?: () => void;
  onSelect: (event: MouseEvent, eventId: string) => void;
}

export function RadarEventCard({
  item,
  selected,
  isNew,
  storyExpanded,
  onToggleStory,
  onSelect,
  affectedCompanies,
  group = false,
  onOpenReport,
}: RadarEventCardProps) {
  const companyId = useAppStore((state) => state.companyId);
  const hideEvent = useAppStore((state) => state.hideEvent);
  const unhideEvent = useAppStore((state) => state.unhideEvent);
  const toggleSaved = useAppStore((state) => state.toggleSaved);
  const saved = useAppStore((state) => Boolean(state.savedEvents[item.event.id]));
  const openChat = useAppStore((state) => state.openChat);
  const showToast = useAppStore((state) => state.showToast);

  const [askOpen, setAskOpen] = useState(false);
  const [aiQuestion, setAiQuestion] = useState("");

  const event = item.event;
  const headline = newsHeadline(item);
  const rawSummary = unent(
    item.business_signal?.effect ||
    item.model_importance?.reason ||
    event.summary ||
    ""
  ).replace(/\s+/g, " ").trim();
  const normTitle = unent(event.title || "").replace(/[.!?…]+$/, "").trim();
  let cardSummary = rawSummary;
  if (normTitle.length > 15 && cardSummary.toLowerCase().startsWith(normTitle.toLowerCase())) {
    cardSummary = cardSummary.slice(normTitle.length).replace(/^[\s.:;—–-]+/, "").trim();
  }
  const showSummary = cardSummary.length > 20 && cardSummary.toLowerCase() !== headline.toLowerCase();

  const handleAskAi = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const trimmed = aiQuestion.trim();
    const prompt = trimmed
      ? `По новости «${short(unent(event.title), 100)}»: ${trimmed}`
      : `Объясни коротко, как новость «${short(unent(event.title), 100)}» повлияет на нашу компанию и что сделать в первую очередь?`;
    openChat(prompt, true);
    setAiQuestion("");
    setAskOpen(false);
  };
  const href = `#/event/${event.id}`;
  const handleReport = (click: MouseEvent) => {
    if (!onOpenReport || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return;
    click.preventDefault();
    click.stopPropagation();
    onOpenReport();
  };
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
        <EffectiveDateTag event={event} />
        {isNew && <span className="new-dot">Новое</span>}
        <span className="item__right">
          <span className="item__date-muted">{fmtDate(event.published)}</span>
          {!group && <AiHoverBadge
            whyText={whyLine(item)}
            modelImportance={item.model_importance}
          />}
          {!group && <button
            type="button"
            className="hide-btn"
            title={saved ? "Убрать из избранного" : "Добавить в избранное"}
            aria-label={saved ? "Убрать из избранного" : "Добавить в избранное"}
            aria-pressed={saved}
            onClick={(e) => {
              e.stopPropagation();
              const added = toggleSaved(item);
              showToast(added ? "Добавлено в избранное" : "Убрано из избранного");
            }}
          >
            <Star
              size={15}
              aria-hidden="true"
              fill={saved ? "currentColor" : "none"}
              style={saved ? { color: "#F59E0B" } : undefined}
            />
          </button>}
          {!group && <button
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
          </button>}
        </span>
      </div>

      {item._lowered && (
        <div className="lowered">
          ▼ Ниже в ленте: вы скрыли похожие новости ({item._lowered})
        </div>
      )}

      <a className="item__title" href={href} onClick={handleReport}>
        {headline}
      </a>

      {showSummary && (
        <p className="item__why" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", margin: "6px 0 0" }}>
          {short(cardSummary, 180)}
        </p>
      )}

      {affectedCompanies}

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
          {!group && (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              aria-expanded={askOpen}
              onClick={(e) => {
                e.stopPropagation();
                setAskOpen((v) => !v);
              }}
            >
              <Sparkles size={13} aria-hidden="true" />
              <span>Спросить AI</span>
            </button>
          )}
          <a className="btn btn--small" href={href} onClick={handleReport}>
            Разобрать
          </a>
        </div>
      </div>

      {!group && askOpen && (
        <form
          className="item__ai-ask"
          onClick={(e) => e.stopPropagation()}
          onSubmit={handleAskAi}
        >
          <Sparkles size={13} className="item__ai-ask-ico" aria-hidden="true" />
          <input
            type="text"
            className="item__ai-ask-input"
            autoFocus
            value={aiQuestion}
            onChange={(e) => setAiQuestion(e.target.value)}
            placeholder="Уточнить у AI по этой новости…"
            aria-label="Уточнить у AI по этой новости"
          />
          <button
            type="submit"
            className="item__ai-ask-btn"
            title="Спросить у AI-ассистента"
            aria-label="Спросить у AI"
          >
            <ArrowUp size={13} aria-hidden="true" />
          </button>
        </form>
      )}
    </article>
  );
}
