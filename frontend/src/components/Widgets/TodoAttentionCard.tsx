import React from "react";
import { useNavigate } from "react-router-dom";
import type { ScoredEventItem } from "../../types/api";
import { useAppStore } from "../../store/useAppStore";

// ---------------------------------------------------------------- "Требует внимания" Card
// Счётчики считаем из той же ленты, что видит пользователь на радаре
// (после фильтра слабой релевантности и скрытий), той же логикой, что табы
// фильтров ленты (RadarPage), — чтобы числа карточки совпадали с числами
// на табах и с результатом перехода по клику (хаб-задача #10).
export const TodoAttentionCard: React.FC<{
  items: ScoredEventItem[];
  asLinks?: boolean;
  onSelectCategory?: (
    cat: "all" | "risk" | "opportunity" | "watch" | "new" | "saved"
  ) => void;
}> = ({ items, asLinks = false, onSelectCategory }) => {
  const navigate = useNavigate();
  const seenPrev = useAppStore((s) => s.seenPrev);
  const savedEvents = useAppStore((s) => s.savedEvents);
  const setFilter = useAppStore((s) => s.setFilter);

  const isNew = (x: ScoredEventItem) =>
    Boolean(
      seenPrev && x.event.published && String(x.event.published).slice(0, 19) > seenPrev
    );
  const nBy = (imp: "risk" | "opportunity" | "watch") =>
    items.filter((x) =>
      imp === "risk" ? x.impact === "risk" || x.impact === "mixed" : x.impact === imp
    ).length;
  const nNew = items.filter(isNew).length;

  const rows: Array<
    ["risk" | "opportunity" | "watch" | "new" | "saved", string, number, boolean]
  > = [
    ["risk", "Риски", nBy("risk"), false],
    ["opportunity", "Возможности", nBy("opportunity"), false],
    ["watch", "Под наблюдением", nBy("watch"), true],
    ...(nNew
      ? ([["new", "Новое с прошлого визита", nNew, false]] as Array<
          ["new", string, number, boolean]
        >)
      : []),
    ["saved", "Избранное", Object.keys(savedEvents).length, true],
  ];

  return (
    <div className="hero__card todo">
      <h3 title="Категории ленты «Бизнес-радар» за выбранный период — клик открывает нужный фильтр">
        Требует внимания
      </h3>
      {rows.map(([k, label, v, grey]) => {
        const badgeCls = `todo__n${
          grey ? " todo__n--grey" : k === "opportunity" ? " todo__n--green" : ""
        }`;
        if (asLinks) {
          return (
            <a
              key={k}
              href="#/radar"
              className={`todo__item${v ? "" : " is-zero"}`}
              onClick={(e) => {
                e.preventDefault();
                setFilter(k);
                navigate("/radar");
              }}
            >
              <span>{label}</span>
              <span className={badgeCls}>{v}</span>
            </a>
          );
        }
        return (
          <button
            key={k}
            type="button"
            className={`todo__item${v ? "" : " is-zero"}`}
            onClick={() => {
              setFilter(k);
              onSelectCategory?.(k);
            }}
          >
            <span>{label}</span>
            <span className={badgeCls}>{v}</span>
          </button>
        );
      })}
    </div>
  );
};
