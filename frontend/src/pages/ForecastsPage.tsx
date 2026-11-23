import React from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import type { ForecastsResponse } from "../types/api";
import { unent } from "../utils/format";
import { useAppStore } from "../store/useAppStore";

export const ForecastsPage: React.FC = () => {
  const companyId = useAppStore((s) => s.companyId);
  const openChat = useAppStore((s) => s.openChat);

  const { data: f, isLoading } = useQuery({
    queryKey: ["forecasts", companyId],
    enabled: Boolean(companyId),
    queryFn: () =>
      api<ForecastsResponse>(
        `/api/v2/forecasts?company_id=${encodeURIComponent(companyId)}`
      ),
  });

  if (isLoading || !f) {
    return (
      <div>
        <div className="skeleton-row" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Прогнозы Альфа-Банка</h1>
          <p>
            Позиция Центра макроэкономических исследований по темам, к которым
            чувствительна компания {companyId}: свежие тезисы сверху, ниже — что
            банк говорил раньше. Отметка «пересмотр» — в отчёте прямо сказано об
            изменении прогноза.
          </p>
        </div>
      </div>

      {f.topics.length > 0 ? (
        f.topics.map((t, idx) => {
          const topicTitle = t.short || t.label;
          return (
            <section key={idx} className="panel fc">
              <div className="fc__head">
                <h2>{topicTitle}</h2>
                <span className="small muted">{t.direction || ""}</span>
              </div>
              {t.views.map((v, i) => (
                <div
                  key={i}
                  className={`fc__view${i > 0 ? " fc__view--old" : ""}`}
                >
                  <div className="fc__meta">
                    <b>{String(v.date || "").slice(0, 10)}</b>
                    {v.changed && <span className="fc__chg">пересмотр</span>}
                    {v.stale && <span className="small muted">устарел</span>}
                    <span className="small muted">{unent(v.title)}</span>
                  </div>
                  <p>«{unent(v.quote)}»</p>
                </div>
              ))}
              <button
                className="btn btn--ghost btn--small"
                type="button"
                onClick={() =>
                  openChat(
                    `Что прогноз Альфа-Банка по теме «${topicTitle}» означает для нашей компании?`,
                    true
                  )
                }
              >
                Что это значит для компании
              </button>
            </section>
          );
        })
      ) : (
        <div className="state">
          <h3>Нет позиции банка по темам компании</h3>
          <p>В отчётах ЦМИ нет тезисов по главным факторам этой компании.</p>
        </div>
      )}
    </div>
  );
};
