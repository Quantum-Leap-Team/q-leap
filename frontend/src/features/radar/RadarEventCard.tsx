import { Check, ChevronDown, Layers, Plus, Star, X } from "lucide-react";
import { track } from "../../api/client";
import type { ScoredEventItem } from "../../types/api";
import { fmtDate, OWNER, plural, short, unent, whyLine } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";
import {
  EffectiveDateTag,
  ImpactTag,
  ModelImportanceChip,
  TrustTag,
} from "../../components/Widgets/Badges";
import type { MouseEvent } from "react";
import { useAddTask } from "../actions/useAddTask";

interface RadarEventCardProps {
  item: ScoredEventItem;
  selected: boolean;
  isNew: boolean;
  saved: boolean;
  storyExpanded: boolean;
  onToggleStory: () => void;
  onSelect: (event: MouseEvent, eventId: string) => void;
}

export function RadarEventCard({
  item,
  selected,
  isNew,
  saved,
  storyExpanded,
  onToggleStory,
  onSelect,
}: RadarEventCardProps) {
  const { addTask, addingTask } = useAddTask();
  const companyId = useAppStore((state) => state.companyId);
  const role = useAppStore((state) => state.role);
  const tasks = useAppStore((state) => state.tasks);
  const toggleSaved = useAppStore((state) => state.toggleSaved);
  const hideEvent = useAppStore((state) => state.hideEvent);
  const unhideEvent = useAppStore((state) => state.unhideEvent);
  const showToast = useAppStore((state) => state.showToast);

  const event = item.event;
  const cls = ["risk", "opportunity", "mixed"].includes(item.impact)
    ? item.impact
    : "watch";
  const also = (event.also_reported_by || []).length;
  const alsoTitle = also
    ? `Тот же сюжет: ${Array.from(
        new Set((event.also_reported_by || []).map((a) => a.source_tag))
      ).join(", ")}`
    : undefined;

  const hasTask = tasks.some(
    (t) => t.company_id === companyId && t.event_id === event.id && t.status !== "done"
  );

  return (
    <article
      className={`item item--${cls}${selected ? " is-selected" : ""}`}
      onClick={(click) => onSelect(click, event.id)}
    >
      <div className="item__top">
        <ImpactTag impact={item.impact} />
        {isNew && <span className="new-dot">Новое</span>}
        {!event.is_synthetic && (
          <>
            <span title={alsoTitle}>
              {event.source_tag || ""}
              {also ? ` +${also}` : ""}
            </span>
            <TrustTag event={event} />
          </>
        )}
        <span>{fmtDate(event.published)}</span>
        <EffectiveDateTag event={event} />
        {event.is_synthetic && (
          <span className="demo-tag" title="Синтетическое событие для демонстрации">
            Демо
          </span>
        )}
        <span className="item__right">
          <button
            type="button"
            className={`star${saved ? " is-on" : ""}`}
            title={saved ? "Убрать из избранного" : "В избранное"}
            aria-label="В избранное"
            aria-pressed={saved}
            onClick={(e) => {
              e.stopPropagation();
              toggleSaved(item);
            }}
          >
            <Star size={16} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
          </button>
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
        {unent(event.title)}
      </a>
      <div className="item__why">{whyLine(item)}</div>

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
        <div className="chips">
          <ModelImportanceChip modelImportance={item.model_importance} />
          {(event.factors || []).slice(0, 3).map((f, idx) => (
            <span
              key={idx}
              className="chip"
              title={f.by_model ? "Тема определена моделью" : undefined}
            >
              {f.label}
            </span>
          ))}
        </div>
        <div className="item__foot-btns">
          {(() => {
            return (
              <button
                type="button"
                className={`btn btn--ghost btn--small item__quick-task ${
                  hasTask ? "is-done" : ""
                }`}
                disabled={hasTask || addingTask}
                title={
                  hasTask
                    ? "Событие уже в разделе «Мои действия»"
                    : "Поставить задачу в «Мои действия» в 1 клик"
                }
                onClick={(click) => {
                  click.stopPropagation();
                  void addTask({
                    company_id: companyId,
                    text: `Оценить влияние и план действий: ${short(unent(event.title), 110)}`,
                    owner: OWNER[role] || "",
                    priority: item.priority_level === "high" ? "high" : "medium",
                    event_id: event.id,
                  });
                }}
              >
                {hasTask ? (
                  <>
                    <Check size={13} aria-hidden="true" />
                    <span>В задачах</span>
                  </>
                ) : (
                  <>
                    <Plus size={13} aria-hidden="true" />
                    <span>В задачи</span>
                  </>
                )}
              </button>
            );
          })()}
          <a className="btn btn--ghost btn--small" href={`#/event/${event.id}`}>
            Разобрать
          </a>
        </div>
      </div>
    </article>
  );
}
