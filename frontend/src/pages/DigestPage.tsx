import React from "react";
import { useQuery } from "@tanstack/react-query";
import { api, track } from "../api/client";
import type { DigestResponse } from "../types/api";
import { fmtDate, fmtDay, plural, short, unent } from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import { ImpactTag } from "../components/Widgets/Badges";
import { PdfDownloadLink } from "../components/Widgets/PdfDownloadLink";

const DG_KIND: Record<string, [string, string]> = {
  risk: ["Риски", "#EF3124"],
  opportunity: ["Возможности", "#2B9A3E"],
  mixed: ["Риски и возможности", "#F0A000"],
  watch: ["Под наблюдением", "#8A96A3"],
};

export const DigestDonut: React.FC<{ counts: Record<string, number> }> = ({
  counts,
}) => {
  const xs = Object.entries(DG_KIND)
    .map(([k, [l, c]]) => [l, c, counts[k] || 0] as [string, string, number])
    .filter((x) => x[2] > 0);
  const total = xs.reduce((a, x) => a + x[2], 0);
  if (!total) return null;

  const R = 42;
  const C = 2 * Math.PI * R;
  let off = 0;

  return (
    <div className="dg-donut">
      <svg
        viewBox="0 0 110 110"
        width="110"
        height="110"
        role="img"
        aria-label="Распределение событий"
      >
        <g transform="rotate(-90 55 55)">
          {xs.map(([label, color, n]) => {
            const len = (n / total) * C;
            const currentOff = off;
            off += len;
            return (
              <circle
                key={label}
                r={R}
                cx={55}
                cy={55}
                fill="none"
                stroke={color}
                strokeWidth={14}
                strokeDasharray={`${len.toFixed(2)} ${(C - len).toFixed(2)}`}
                strokeDashoffset={(-currentOff).toFixed(2)}
              />
            );
          })}
        </g>
        <text x={55} y={53} textAnchor="middle" className="dg-donut__n">
          {total}
        </text>
        <text x={55} y={68} textAnchor="middle" className="dg-donut__l">
          {plural(total, "событие", "события", "событий")}
        </text>
      </svg>
      <ul className="dg-legend">
        {xs.map(([l, c, n]) => (
          <li key={l}>
            <i style={{ background: c }} />
            {l} <b>{n}</b>
          </li>
        ))}
      </ul>
    </div>
  );
};

export const DigestPage: React.FC = () => {
  const me = useAppStore((s) => s.me);
  const companyId = useAppStore((s) => s.companyId);
  const role = useAppStore((s) => s.role);
  const demo = useAppStore((s) => s.demo);
  const digestPeriod = useAppStore((s) => s.digestPeriod);
  const setDigestPeriod = useAppStore((s) => s.setDigestPeriod);
  const showToast = useAppStore((s) => s.showToast);

  const { data: d, isLoading } = useQuery({
    queryKey: ["digest", companyId, digestPeriod, role, demo],
    enabled: Boolean(companyId),
    queryFn: () =>
      api<DigestResponse>(
        `/api/v2/digest?company_id=${encodeURIComponent(
          companyId
        )}&period=${digestPeriod}&role=${role}&demo=${demo}`
      ),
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

  const per = d.period === "day" ? "за день" : "за неделю";
  const c = d.counts;
  const total = Object.values(c).reduce((a, b) => a + b, 0);
  const countsText = Object.entries(DG_KIND)
    .filter(([k]) => c[k])
    .map(([k, [l]]) => `${l.toLowerCase()} — ${c[k]}`)
    .join(", ");
  const lead = d.quiet
    ? "За период значимых для компании событий не было — менять планы не нужно. Ниже — что остаётся в фокусе."
    : `${
        countsText ? countsText[0].toUpperCase() + countsText.slice(1) : ""
      }. Фокус для роли «${d.role_label}»: ${d.focus}.`;

  const comp = me?.companies?.find((x) => x.id === companyId);
  const perm =
    "Notification" in window ? Notification.permission : "unsupported";
  const pdfHref = `/api/v2/digest/pdf?company_id=${encodeURIComponent(
    companyId
  )}&period=${encodeURIComponent(digestPeriod)}&role=${encodeURIComponent(
    role
  )}&demo=${demo}`;

  const donutCounts = d.quiet
    ? d.top.reduce(
        (m, t) => ({ ...m, [t.impact]: (m[t.impact] || 0) + 1 }),
        {} as Record<string, number>
      )
    : c;

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">Сводка под роль</div>
          <h1>Дайджест</h1>
        </div>
        <div className="page-head__btns">
          <PdfDownloadLink className="btn btn--ghost" href={pdfHref}>
            Скачать PDF
          </PdfDownloadLink>
          <div className="seg" role="group" aria-label="Период">
            {(
              [
                ["week", "Неделя"],
                ["day", "День"],
              ] as const
            ).map(([k, v]) => (
              <button
                key={k}
                type="button"
                className={`seg__btn ${digestPeriod === k ? "is-on" : ""}`}
                onClick={() => setDigestPeriod(k)}
              >
                {v}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="dg">
        <section className="panel dg-main">
          <div className="eyebrow">
            {d.role_label}, {per}
          </div>
          <h2 className="dg-main__h">
            {comp?.demo_label || comp?.okved || companyId}{" "}
            <span className="muted">{companyId}</span>
          </h2>

          <DigestDonut counts={donutCounts} />

          <p className="dg-lead">{lead}</p>

          <div className="panel__title">Главное</div>
          <ul className="dg-list">
            {d.top.length > 0 ? (
              d.top.map((t) => (
                <li key={t.event_id}>
                  <a href={`#/event/${t.event_id}`}>
                    <ImpactTag impact={t.impact} /> <b>{unent(t.title)}</b>
                  </a>
                  <div className="small muted">
                    {fmtDate(t.published)}
                    {t.demo ? ", демо" : ""}, {short(t.why || "", 160)}
                  </div>
                </li>
              ))
            ) : (
              <li className="muted">Событий нет</li>
            )}
          </ul>

          {d.stories?.length > 0 && (
            <>
              <div className="panel__title">
                Сюжеты, о которых писали несколько источников
              </div>
              <ul className="dg-list">
                {d.stories.map((x) => (
                  <li key={x.event_id}>
                    <a href={`#/event/${x.event_id}`}>
                      <b>{unent(x.title)}</b>
                    </a>
                    <div className="small muted">{x.sources.join(", ")}</div>
                  </li>
                ))}
              </ul>
            </>
          )}

          <p className="small muted">
            Подробная AI-сводка с позицией банка и выводами — кнопка «Сводка» в{" "}
            <a href="#/radar">Бизнес-радаре</a>.
          </p>
        </section>

        <aside className="dg-side">
          <section className="dg-nums">
            <div className="eyebrow">
              {d.period === "day" ? "День" : "Неделя"} в цифрах
            </div>
            <div className="dn-grid">
              <div className="dn dn--risk">
                <b>{(c.risk || 0) + (c.mixed || 0)}</b>
                <span>
                  {plural(
                    (c.risk || 0) + (c.mixed || 0),
                    "риск",
                    "риска",
                    "рисков"
                  )}
                </span>
              </div>
              <div className="dn dn--opp">
                <b>{c.opportunity || 0}</b>
                <span>
                  {plural(
                    c.opportunity || 0,
                    "возможность",
                    "возможности",
                    "возможностей"
                  )}
                </span>
              </div>
              <div className="dn">
                <b>{c.watch || 0}</b>
                <span>под наблюдением</span>
              </div>
              <div className="dn">
                <b>{d.dates?.length || 0}</b>
                <span>
                  {plural(d.dates?.length || 0, "срок", "срока", "сроков")}
                </span>
              </div>
            </div>
            <div className="small dg-nums__f">
              {total} {plural(total, "событие", "события", "событий")} про
              компанию {per}
            </div>
          </section>

          {d.dates?.length > 0 && (
            <section className="panel">
              <div className="panel__title">Сроки</div>
              <ul className="dg-list">
                {d.dates.map((x, idx) => (
                  <li key={idx}>
                    <a href={`#/event/${x.event_id}`}>
                      ⏱ <b>{fmtDay(x.date)}</b> — через {x.days}{" "}
                      {plural(x.days, "день", "дня", "дней")}: {unent(x.title)}
                    </a>
                  </li>
                ))}
              </ul>
              <a className="small" href="#/calendar">
                Все даты в календаре →
              </a>
            </section>
          )}

          {d.bank_revisions?.length > 0 && (
            <section className="panel">
              <div className="panel__title">
                Альфа-Банк пересмотрел прогнозы
              </div>
              <ul className="dg-list">
                {d.bank_revisions.map((x, idx) => (
                  <li key={idx}>
                    <b>{x.topic}</b>
                    <div className="small">{short(x.quote, 200)}</div>
                    <div className="small muted">
                      {unent(x.title)}, {String(x.date || "").slice(0, 10)}
                    </div>
                  </li>
                ))}
              </ul>
              <a className="small" href="#/forecasts">
                Все прогнозы банка →
              </a>
            </section>
          )}

          <section className="panel dg-pdf">
            <div className="dg-pdf__ico" aria-hidden="true">
              📄
            </div>
            <div>
              <b>Дайджест для руководителя</b>
              <p className="small muted">
                PDF сразу на диск: диаграмма, главное {per}, сроки, сюжеты и
                пересмотры прогнозов банка.
              </p>
              <PdfDownloadLink className="btn btn--small" href={pdfHref}>
                Скачать PDF
              </PdfDownloadLink>
            </div>
          </section>

          <section className="panel">
            <b>Уведомления в браузере</b>
            <p className="small muted">
              О новых сильных рисках и готовых отчётах, когда вкладка в фоне.
            </p>
            {perm === "granted" ? (
              <span className="small ok">✓ Включены</span>
            ) : perm === "default" ? (
              <button
                className="btn btn--ghost btn--small"
                type="button"
                onClick={async () => {
                  const r = await Notification.requestPermission();
                  if (r === "granted") track("notify_on");
                  showToast(
                    r === "granted"
                      ? "Уведомления в браузере включены"
                      : "Браузер не разрешил уведомления"
                  );
                }}
              >
                Включить уведомления
              </button>
            ) : (
              <span className="small muted">
                {perm === "denied"
                  ? "Запрещены в настройках браузера"
                  : "Браузер не поддерживает"}
              </span>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
};
