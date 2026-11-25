import React from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import type { SourcesResponse } from "../types/api";
import { safeUrl } from "../utils/format";

const TRUST_INFO: Record<string, [string, string, string]> = {
  official: [
    "off",
    "официально",
    "Регулятор и органы власти: событие не уходит в шум, даже если правила не нашли фактор",
  ],
  agency: ["agency", "агентство", "Информагентства: быстро и фактологично"],
  media: [
    "media",
    "СМИ",
    "Деловые и отраслевые СМИ: контекст, мнения и прогнозы",
  ],
};

const SRC_STATUS: Record<string, [string, string]> = {
  ok: ["ok", "работает"],
  error: ["bad", "нет ответа"],
  wait: ["muted", "ждёт опроса"],
  off: ["muted", "отключён"],
};

export const SourcesPage: React.FC = () => {
  const { data: d, isLoading } = useQuery({
    queryKey: ["sources"],
    queryFn: () => api<SourcesResponse>("/api/v2/sources"),
  });

  if (isLoading || !d) {
    return (
      <div>
        <div className="skeleton-row" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );
  }

  const r = d.refresh || {};
  const when = (t?: string | null) =>
    t ? String(t).replace("T", " ").slice(5, 16) : "—";
  const num = (v?: number | null) => (v == null ? "—" : v);
  const active = d.items.filter((x) => x.enabled);
  const groups = Object.keys(TRUST_INFO).map(
    (k) =>
      [k, d.items.filter((x) => x.trust === k)] as [
        string,
        SourcesResponse["items"]
      ]
  );

  const kpis: Array<[number, string]> = [
    [active.length, `Активных фидов из ${d.items.length}`],
    [
      active.filter((x) => x.status === "ok").length,
      "Ответили при последнем опросе",
    ],
    [d.live_events, "Событий в ленте"],
    [d.merged, "Повторов склеено"],
    [d.noise, "Ушло в шум"],
    ...(d.market_events
      ? ([[d.market_events, "Рыночных событий (ЦБ, биржа)"]] as Array<
          [number, string]
        >)
      : []),
  ];

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Источники новостей</h1>
          <p>
            Живой поток из публичных RSS: регуляторы, информагентства, деловые и
            отраслевые СМИ. Сохраняем заголовок, лид, ссылку и дату — карточка
            всегда ведёт на первоисточник. Автообновление — каждые{" "}
            {r.interval_min ?? "—"} мин, последнее —{" "}
            {r.last_at ? when(r.last_at) : "ещё не было"}
            {r.last_error ? ` (ошибка: ${r.last_error})` : ""}.
          </p>
        </div>
      </div>

      <div className="kpis">
        {kpis.map(([v, l]) => (
          <div key={l} className="kpi">
            <div className="kpi__v">{v}</div>
            <div className="kpi__l">{l}</div>
          </div>
        ))}
      </div>

      {groups.map(([k, list]) => {
        const [trustCls, trustLabel, trustDesc] = TRUST_INFO[k];
        return (
          <div key={k} className="panel" style={{ marginBottom: 16 }}>
            <h2>
              <span className={`trust trust--${trustCls}`} title="Тип источника">
                {trustLabel}
              </span>{" "}
              {trustDesc}
            </h2>
            <table className="t">
              <thead>
                <tr>
                  <th>Источник</th>
                  <th>Статус</th>
                  <th>Опрос</th>
                  <th>Пришло</th>
                  <th>В ленте</th>
                  <th>Склеено</th>
                  <th>Шум</th>
                </tr>
              </thead>
              <tbody>
                {list.map((x) => {
                  const accessDenied = x.status === "error" && /^HTTP (401|403)$/.test(x.error || "");
                  const [cls, label] =
                    SRC_STATUS[x.status] || SRC_STATUS.wait;
                  const note =
                    accessDenied
                      ? `${x.error}: источник запретил доступ. Требуется разрешение издателя.`
                      : x.status === "error"
                      ? x.error
                      : x.status === "off"
                      ? x.off_reason || "не ответил при проверке"
                      : x.ms != null
                      ? `${x.ms} мс`
                      : "";

                  return (
                    <tr key={x.id}>
                      <td>
                        {x.home ? (
                          <a
                            href={safeUrl(x.home)}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {x.title}
                          </a>
                        ) : (
                          x.title
                        )}
                        {x.lang !== "ru" && (
                          <>
                            {" "}
                            <span className="chip">{x.lang}</span>
                          </>
                        )}{" "}
                        <span className="small muted">{x.id}</span>
                      </td>
                      <td className={cls}>
                        {accessDenied ? "Доступ запрещён" : label}
                        {note && <div className="small muted">{note}</div>}
                        {x.fallback && <div className="small muted">Резервная лента</div>}
                        {x.status === "error" && x.last_success_at && (
                          <div className="small muted">Последний успешный ответ {when(x.last_success_at)}</div>
                        )}
                        {x.latest_published && (
                          <div className="small muted">Последняя новость {when(x.latest_published)} UTC</div>
                        )}
                      </td>
                      <td>{when(x.polled_at)}</td>
                      <td>{num(x.received)}</td>
                      <td>{x.events}</td>
                      <td>{x.merged}</td>
                      <td>{x.noise + (x.offtopic || 0)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}

      <div className="panel">
        <h2>
          <span className="demo-tag">Демо</span> Демо-набор
        </h2>
        <p className="small">
          {d.demo_events} синтетических событий по отраслям клиентов — чтобы
          сценарий проверялся без интернета. В интерфейсе помечены «Демо», в
          счётчики живого потока не входят.
        </p>
        <p className="small muted" style={{ marginTop: 8 }}>
          «Пришло» — новостей в фиде при последнем опросе; «Шум» — не про
          экономику (рубрика по адресу) или правила не нашли ни фактора, ни
          отрасли; такие события опускаются вниз ленты. Отключённые фиды не
          ответили при проверке (403/503/таймаут) или ждут перевода заголовков;
          включить — QLEAP_ENABLED_FEEDS.
        </p>
      </div>
    </div>
  );
};
