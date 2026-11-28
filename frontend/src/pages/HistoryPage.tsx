import { PageHeader } from "../components/ui/PageHeader";
import React, { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import type { HistoryResponse } from "../types/api";
import { short, unent } from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import { ImpactTag } from "../components/Widgets/Badges";

function highlightText(raw: string, query: string): React.ReactNode {
  const clean = unent(raw || "");
  const q = query.trim();
  if (!q) return clean;
  const words = [
    ...new Set(q.toLowerCase().match(/[а-яёa-z0-9]{2,}/g) || []),
  ].map((w) => w.slice(0, Math.max(3, w.length > 5 ? w.length - 2 : w.length)));
  if (!words.length) return clean;
  const re = new RegExp(
    `(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")}[а-яёa-z0-9]*)`,
    "gi"
  );
  const parts = clean.split(re);
  return parts.map((part, i) =>
    i % 2 === 1 ? <mark key={i}>{part}</mark> : <React.Fragment key={i}>{part}</React.Fragment>
  );
}

export const HistoryPage: React.FC = () => {
  const me = useAppStore((s) => s.me);
  const histCompany = useAppStore((s) => s.histCompany);
  const setHistCompany = useAppStore((s) => s.setHistCompany);
  const histQ = useAppStore((s) => s.histQ);
  const setHistQ = useAppStore((s) => s.setHistQ);
  const histKind = useAppStore((s) => s.histKind);
  const setHistKind = useAppStore((s) => s.setHistKind);
  const histImpact = useAppStore((s) => s.histImpact);
  const setHistImpact = useAppStore((s) => s.setHistImpact);
  const histMode = useAppStore((s) => s.histMode);
  const setHistMode = useAppStore((s) => s.setHistMode);
  const histDays = useAppStore((s) => s.histDays);
  const setHistDays = useAppStore((s) => s.setHistDays);
  const resetHistFilters = useAppStore((s) => s.resetHistFilters);

  const [debouncedQ, setDebouncedQ] = useState(histQ);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(histQ.trim()), 220);
    return () => clearTimeout(t);
  }, [histQ]);

  const companies = me?.companies;
  const mine = useMemo(() => companies ?? [], [companies]);
  const myIds = useMemo(() => new Set(mine.map((c) => c.id)), [mine]);
  const validHistCompany =
    histCompany && myIds.has(histCompany) ? histCompany : "";

  const queryString = useMemo(() => {
    const p = new URLSearchParams({ limit: "150" });
    if (validHistCompany) p.set("company_id", validHistCompany);
    if (debouncedQ) p.set("q", debouncedQ);
    if (histKind !== "all") p.set("kind", histKind);
    if (histImpact !== "all") p.set("impact", histImpact);
    if (histMode !== "all") p.set("mode", histMode);
    if (histDays) p.set("days", histDays);
    return p.toString();
  }, [validHistCompany, debouncedQ, histKind, histImpact, histMode, histDays]);

  const { data: h, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["history", queryString],
    queryFn: () => api<HistoryResponse>(`/api/v2/history?${queryString}`),
    placeholderData: (prev) => prev,
  });

  const hasFilters = Boolean(
    validHistCompany ||
      histQ.trim() ||
      histKind !== "all" ||
      histImpact !== "all" ||
      histMode !== "all" ||
      histDays
  );

  const rawItems = h?.items || [];
  const items = rawItems.filter((x) => myIds.has(x.company_id));
  const trimmed = items.length !== rawItems.length;
  const counts = trimmed ? null : h?.counts || null;
  const totalAll = trimmed ? items.length : h?.total_all ?? items.length;

  const fmtWhen = (iso?: string) =>
    iso
      ? new Date(iso).toLocaleString("ru-RU", {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";

  return (
    <div>
      <PageHeader
        title="История отчётов"
        description={<>
            Разборы новостей и сводки за период сохраняются автоматически. Любой
            отчёт можно открыть и скачать в PDF.
          </>}
      />

      <div className="filters hist-filters" role="group" aria-label="Компания">
        <button
          type="button"
          className={`filter ${validHistCompany ? "" : "is-on"}`}
          onClick={() => setHistCompany("")}
        >
          Все мои компании ({mine.length})
        </button>
        {mine.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`filter ${validHistCompany === c.id ? "is-on" : ""}`}
            title={c.okved || ""}
            onClick={() => setHistCompany(c.id)}
          >
            {c.demo_label || c.id}
          </button>
        ))}
      </div>

      <div className="panel hist-bar">
        <div className="hist-bar__top">
          <div className="hist-search">
            <input
              className="alfa-input"
              id="histSearch"
              type="search"
              placeholder="Поиск по заголовку, новости, источнику, компании, роли…"
              aria-label="Поиск по истории отчётов"
              value={histQ}
              onChange={(e) => setHistQ(e.target.value)}
            />
          </div>
          <div className="seg hist-tabs" role="tablist" aria-label="Тип отчёта">
            {(
              [
                ["all", "Все"],
                ["insight", "Разборы"],
                ["brief", "Сводки"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={histKind === k}
                className={`seg__btn ${histKind === k ? "is-on" : ""}`}
                onClick={() => setHistKind(k)}
              >
                {label}
                {counts && counts[k] != null && (
                  <span className="hist-cnt">{counts[k]}</span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="hist-bar__filters">
          <select
            className="alfa-input hist-select"
            aria-label="Фильтр по влиянию"
            value={histImpact}
            onChange={(e) =>
              setHistImpact(
                e.target.value as "all" | "risk" | "opportunity" | "watch"
              )
            }
          >
            <option value="all">Любое влияние</option>
            <option value="risk">Риски</option>
            <option value="opportunity">Возможности</option>
            <option value="watch">Под наблюдением</option>
          </select>

          <select
            className="alfa-input hist-select"
            aria-label="Фильтр по режиму"
            value={histMode}
            onChange={(e) =>
              setHistMode(e.target.value as "all" | "llm" | "deterministic")
            }
          >
            <option value="all">Любой режим</option>
            <option value="llm">AI (LLM)</option>
            <option value="deterministic">По правилам</option>
          </select>

          <select
            className="alfa-input hist-select"
            aria-label="Фильтр по периоду"
            value={histDays}
            onChange={(e) => setHistDays(e.target.value as "" | "7" | "30")}
          >
            <option value="">За всё время</option>
            <option value="7">За 7 дней</option>
            <option value="30">За 30 дней</option>
          </select>

          {hasFilters && (
            <button
              className="btn btn--ghost btn--small"
              type="button"
              onClick={resetHistFilters}
            >
              Сбросить
            </button>
          )}
        </div>
      </div>

      <div className="hist-meta small muted">
        {!isLoading && !error && (
          <>
            {hasFilters
              ? `Найдено: ${items.length}${totalAll ? ` из ${totalAll}` : ""}`
              : items.length
              ? `Всего отчётов: ${items.length}`
              : ""}
            {isFetching ? " (обновляем…)" : ""}
          </>
        )}
      </div>

      {isLoading && !h ? (
        <div className="hist">
          <div className="skeleton-row" />
          <div className="skeleton-row" />
          <div className="skeleton-row" />
        </div>
      ) : error ? (
        <div className="state state--error" role="alert">
          <h3>Не удалось загрузить историю</h3>
          <p>{(error as Error).message}</p>
          <button
            className="btn btn--ghost"
            type="button"
            onClick={() => refetch()}
          >
            Повторить
          </button>
        </div>
      ) : (
        <div className="hist">
          {items.length > 0 ? (
            items.map((x) => (
              <a
                key={`${x.type}-${x.id}`}
                className="panel hist__item"
                href={`#/${x.type === "brief" ? "brief" : "insight"}/${x.id}`}
              >
                <div className="hist__row">
                  <span className={`hist__type hist__type--${x.type}`}>
                    {x.type === "brief"
                      ? `Сводка: ${(x.period_label || "").toLowerCase()}`
                      : "Разбор новости"}
                  </span>
                  {x.impact && <ImpactTag impact={x.impact} />}
                  {x.mode === "llm" ? (
                    <span className="hist__mode hist__mode--ai">AI</span>
                  ) : x.mode === "deterministic" ? (
                    <span className="hist__mode">Правила</span>
                  ) : null}
                  <span className="small muted">
                    {highlightText(x.company_id, debouncedQ)}
                    {x.role_label ? (
                      <>, {highlightText(x.role_label, debouncedQ)}</>
                    ) : null}
                    {x.created_at ? `, ${fmtWhen(x.created_at)}` : ""}
                  </span>
                </div>
                <div className="hist__title">
                  {highlightText(x.title || x.event_title || "", debouncedQ)}
                </div>
                <div className="small muted">
                  {x.type === "brief" ? (
                    `Событий в сводке: ${x.events ?? 0}`
                  ) : (
                    <>
                      {highlightText(x.source_tag || "", debouncedQ)}
                      {x.event_title ? (
                        <>: {highlightText(short(x.event_title, 110), debouncedQ)}</>
                      ) : null}
                    </>
                  )}
                </div>
              </a>
            ))
          ) : hasFilters && totalAll > 0 ? (
            <div className="state">
              <h3>По фильтрам ничего не найдено</h3>
              <p>Попробуйте изменить поисковый запрос или сбросить фильтры.</p>
              <button
                className="btn btn--ghost"
                type="button"
                onClick={resetHistFilters}
              >
                Сбросить фильтры
              </button>
            </div>
          ) : (
            <div className="state">
              <h3>Пока пусто</h3>
              <p>
                Откройте разбор новости или соберите сводку за период в
                Бизнес-радаре: отчёты появятся здесь.
              </p>
              <a className="btn" href="#/radar">
                Перейти в радар
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
