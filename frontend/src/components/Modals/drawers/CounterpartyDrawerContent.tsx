import React, { useEffect, useState } from "react";
import { api } from "../../../api/client";
import type { CounterpartyDetailResponse } from "../../../types/api";
import { fmtDate, unent } from "../../../utils/format";
import { useAppStore } from "../../../store/useAppStore";

export const CounterpartyDrawerContent: React.FC<{
  companyId: string;
  cpId: string;
}> = ({ companyId, cpId }) => {
  const closeDrawer = useAppStore((s) => s.closeDrawer);
  const period = useAppStore((s) => s.period);
  const demo = useAppStore((s) => s.demo);
  const [data, setData] = useState<CounterpartyDetailResponse | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErr("");
    api<CounterpartyDetailResponse>(
      `/api/v2/companies/${encodeURIComponent(
        companyId
      )}/counterparty/${encodeURIComponent(cpId)}?period=${
        period === "hour" ? "day" : period
      }&demo=${demo}`
    )
      .then((res) => {
        if (active) setData(res);
      })
      .catch((e) => {
        if (active) setErr((e as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [companyId, cpId, period, demo]);

  if (loading) {
    return (
      <div>
        <div className="small muted">Карточка контрагента</div>
        <h2 id="drawerTitle">{cpId}</h2>
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );
  }

  if (err || !data) {
    return (
      <div>
        <h2 id="drawerTitle">{cpId}</h2>
        <div className="note note--warn">{err || "Данные по контрагенту недоступны."}</div>
      </div>
    );
  }

  const concBadge =
    data.concentration === "high"
      ? ["Высокая концентрация", "risk"]
      : data.concentration === "medium"
        ? ["Средняя концентрация", "watch"]
        : ["Диверсифицировано", "opportunity"];

  return (
    <div className="cp-drawer">
      <div className="small muted">
        Связь с {data.company_id}, {data.relation}
      </div>
      <h2 id="drawerTitle">{data.id}</h2>
      <div className="cp-meta">
        <span className={`tag tag--${concBadge[1]}`}>{concBadge[0]}</span>
        {data.share_pct != null && (
          <span className="chip">Доля в расчётах: {data.share_pct}%</span>
        )}
      </div>
      <p className="small muted" style={{ margin: "8px 0 12px" }}>
        {data.concentration_note}
      </p>
      <ul className="facts-list facts-list--one">
        <li>
          <span className="k">Отрасль</span>
          <span>
            {data.okved_code ? `${data.okved_code} ` : ""}
            {data.okved}
          </span>
        </li>
        <li>
          <span className="k">Сектор</span>
          <span>{data.section_name}</span>
        </li>
      </ul>

      {data.exposed_factors.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div className="panel__title">Уязвимые макрофакторы</div>
          <div className="chips">
            {data.exposed_factors.map((f) => (
              <span key={f.factor} className="chip" title={f.label}>
                {f.short}, {Math.round(f.weight * 100)}%
              </span>
            ))}
          </div>
        </div>
      )}

      <div style={{ marginTop: 16 }}>
        <div className="panel__title">Связанные события ({data.recent_events.length})</div>
        {data.recent_events.length > 0 ? (
          <ul className="cp-events">
            {data.recent_events.map((ev) => (
              <li key={ev.id}>
                <a href={`#/event/${ev.id}`} onClick={closeDrawer}>
                  {unent(ev.title)}
                </a>
                <div className="small muted">
                  {ev.source_tag || "Источник"}
                  {ev.published ? `, ${fmtDate(ev.published)}` : ""}
                  {ev.common_factors.length > 0 ? `, ${ev.common_factors.join(", ")}` : ""}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">
            За выбранный период прямых рисковых событий по этому контрагенту не найдено.
          </p>
        )}
      </div>
    </div>
  );
};
