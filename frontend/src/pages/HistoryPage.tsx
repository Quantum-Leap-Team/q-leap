import React from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import type { HistoryResponse } from "../types/api";
import { short, unent } from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import { ImpactTag } from "../components/Widgets/Badges";

export const HistoryPage: React.FC = () => {
  const me = useAppStore((s) => s.me);
  const histCompany = useAppStore((s) => s.histCompany);
  const setHistCompany = useAppStore((s) => s.setHistCompany);

  const mine = me?.companies || [];
  const validHistCompany =
    histCompany && mine.some((c) => c.id === histCompany) ? histCompany : "";

  const { data: h, isLoading } = useQuery({
    queryKey: ["history", validHistCompany],
    queryFn: () =>
      api<HistoryResponse>(
        `/api/v2/history?limit=150${
          validHistCompany
            ? `&company_id=${encodeURIComponent(validHistCompany)}`
            : ""
        }`
      ),
  });

  if (isLoading || !h) {
    return (
      <div>
        <div className="skeleton-row skeleton-row--s" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );
  }

  const myIds = new Set(mine.map((c) => c.id));
  const items = h.items.filter((x) => myIds.has(x.company_id));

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
      <div className="page-head">
        <div>
          <h1>История отчётов</h1>
          <p>
            Разборы новостей и сводки за период сохраняются автоматически. Любой
            отчёт можно открыть и скачать в PDF.
          </p>
        </div>
      </div>

      <div
        className="filters hist-filters"
        role="group"
        aria-label="Компания"
      >
        <button
          type="button"
          className={`filter ${validHistCompany ? "" : "is-on"}`}
          onClick={() => setHistCompany("")}
        >
          Все мои компании · {mine.length}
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
                <span className="small muted">
                  {x.company_id} · {fmtWhen(x.created_at)}
                </span>
              </div>
              <div className="hist__title">
                {unent(x.title || x.event_title || "")}
              </div>
              <div className="small muted">
                {x.type === "brief"
                  ? `Событий в сводке: ${x.events ?? 0}`
                  : `${x.source_tag || ""}${
                      x.event_title ? `: ${short(x.event_title, 110)}` : ""
                    }`}
              </div>
            </a>
          ))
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
    </div>
  );
};
