import type { RadarCategory } from "./getRadarFeedView";
import type { RadarFilter, RadarPeriod } from "../../store/radarStore";
import {
  Calendar,
  Check,
  ChevronDown,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from "lucide-react";
import { PERIOD_LABEL } from "../../utils/format";
import type { Dispatch, SetStateAction, MutableRefObject } from "react";
import type { FeedResponse } from "../../types/api";

interface RadarFiltersProps {
  filterBarRef: MutableRefObject<HTMLDivElement | null>;
  search: string;
  setSearch: (search: string) => void;
  categories: RadarCategory[];
  filter: RadarFilter;
  openFilterMenu: "period" | "category" | null;
  setOpenFilterMenu: Dispatch<SetStateAction<"period" | "category" | null>>;
  setFilter: (filter: RadarFilter) => void;
  period: RadarPeriod;
  feed: FeedResponse;
  setPeriod: (period: RadarPeriod) => void;
}

export function RadarFilters({
  filterBarRef,
  search,
  setSearch,
  categories,
  filter,
  openFilterMenu,
  setOpenFilterMenu,
  setFilter,
  period,
  feed,
  setPeriod,
}: RadarFiltersProps) {
  return (
    <div className="radar-bar" ref={filterBarRef}>
      <div className="radar-search">
        <Search size={16} className="radar-search__ico" aria-hidden="true" />
        <input
          className="radar-search__input"
          id="feedSearch"
          type="text"
          placeholder="Поиск по событиям, источникам и темам…"
          aria-label="Поиск по событиям"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search && (
          <button
            type="button"
            className="radar-search__clear"
            aria-label="Очистить поиск"
            onClick={() => setSearch("")}
          >
            <X size={15} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="radar-bar__controls">
        {(() => {
          const activeCat = categories.find(([k]) => k === filter) || categories[0];
          const [activeKey, activeLabel, activeCount] = activeCat;
          const isFiltered = activeKey !== "all";
          const isCatOpen = openFilterMenu === "category";
          return (
            <div className="radar-dd">
              <button
                type="button"
                className={`radar-dd__btn ${isFiltered ? "is-active" : ""} ${
                  isCatOpen ? "is-open" : ""
                }`}
                aria-haspopup="listbox"
                aria-expanded={isCatOpen}
                onClick={() => setOpenFilterMenu(isCatOpen ? null : "category")}
              >
                {activeKey === "risk" ? (
                  <span className="radar-dd__dot radar-dd__dot--risk" aria-hidden="true" />
                ) : activeKey === "opportunity" ? (
                  <span className="radar-dd__dot radar-dd__dot--opp" aria-hidden="true" />
                ) : activeKey === "saved" ? (
                  <Star size={14} aria-hidden="true" />
                ) : (
                  <SlidersHorizontal
                    size={14}
                    className="radar-dd__ico"
                    aria-hidden="true"
                  />
                )}
                <span className="radar-dd__lbl">
                  {activeKey === "all" ? "Все события" : activeLabel}
                </span>
                <span className="radar-dd__cnt">{activeCount}</span>
                {isFiltered ? (
                  <span
                    role="button"
                    tabIndex={0}
                    className="radar-dd__reset"
                    title="Сбросить фильтр"
                    aria-label="Сбросить фильтр"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFilter("all");
                      setOpenFilterMenu(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        e.stopPropagation();
                        setFilter("all");
                        setOpenFilterMenu(null);
                      }
                    }}
                  >
                    <X size={13} aria-hidden="true" />
                  </span>
                ) : (
                  <ChevronDown size={14} className="radar-dd__chev" aria-hidden="true" />
                )}
              </button>

              {isCatOpen && (
                <div
                  className="radar-dd__menu"
                  role="listbox"
                  aria-label="Категории событий"
                >
                  <div className="radar-dd__head">Категория</div>
                  {categories.map(([k, label, n]) => {
                    const on = filter === k;
                    return (
                      <button
                        key={k}
                        type="button"
                        role="option"
                        aria-selected={on}
                        className={`radar-dd__item ${on ? "is-on" : ""}`}
                        onClick={() => {
                          setFilter(k);
                          setOpenFilterMenu(null);
                        }}
                      >
                        <span className="radar-dd__item-left">
                          {k === "risk" ? (
                            <span
                              className="radar-dd__dot radar-dd__dot--risk"
                              aria-hidden="true"
                            />
                          ) : k === "opportunity" ? (
                            <span
                              className="radar-dd__dot radar-dd__dot--opp"
                              aria-hidden="true"
                            />
                          ) : k === "saved" ? (
                            <Star size={13} aria-hidden="true" />
                          ) : (
                            <span
                              className="radar-dd__dot radar-dd__dot--muted"
                              aria-hidden="true"
                            />
                          )}
                          <span>{k === "all" ? "Все события" : label}</span>
                        </span>
                        <span className="radar-dd__item-right">
                          <span className="radar-dd__item-cnt">{n}</span>
                          {on && <Check size={14} aria-hidden="true" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}

        {(() => {
          const isPeriodOpen = openFilterMenu === "period";
          const periodNames: Record<RadarPeriod, string> = {
            hour: "За час",
            day: "За день",
            week: "За неделю",
            month: "За месяц",
          };
          return (
            <div className="radar-dd">
              <button
                type="button"
                className={`radar-dd__btn ${isPeriodOpen ? "is-open" : ""}`}
                aria-haspopup="listbox"
                aria-expanded={isPeriodOpen}
                onClick={() => setOpenFilterMenu(isPeriodOpen ? null : "period")}
              >
                <Calendar size={14} className="radar-dd__ico" aria-hidden="true" />
                <span className="radar-dd__lbl">
                  {periodNames[period] || PERIOD_LABEL[period]}
                </span>
                <ChevronDown size={14} className="radar-dd__chev" aria-hidden="true" />
              </button>

              {isPeriodOpen && (
                <div
                  className="radar-dd__menu radar-dd__menu--right"
                  role="listbox"
                  aria-label="Период"
                >
                  <div className="radar-dd__head">Период</div>
                  {(["hour", "day", "week", "month"] as const).map((k) => {
                    const on = period === k;
                    const cnt = feed.period_counts?.[k] ?? 0;
                    return (
                      <button
                        key={k}
                        type="button"
                        role="option"
                        aria-selected={on}
                        className={`radar-dd__item ${on ? "is-on" : ""}`}
                        onClick={() => {
                          setPeriod(k);
                          setOpenFilterMenu(null);
                        }}
                      >
                        <span className="radar-dd__item-left">
                          <span>{periodNames[k]}</span>
                        </span>
                        <span className="radar-dd__item-right">
                          <span className="radar-dd__item-cnt">{cnt}</span>
                          {on && <Check size={14} aria-hidden="true" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}
      </div>
    </div>
  );
}
