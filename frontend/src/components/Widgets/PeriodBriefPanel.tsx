import React from "react";
import type { PeriodBriefResponse } from "../../types/api";
import {
  fmtDate,
  IMPACT,
  monthYear,
  OWNER,
  PERIOD_GEN,
  plural,
  safeUrl,
  SEV,
  short,
  unent,
} from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";
import { AiDisclaimer } from "./Badges";
import { PdfDownloadLink } from "./PdfDownloadLink";

// ---------------------------------------------------------------- Period Brief Panel Component
export const PeriodBriefPanel: React.FC<{
  brief: PeriodBriefResponse;
  onRadar?: boolean;
  onRebuild?: () => void;
}> = ({ brief, onRadar = true, onRebuild }) => {
  const briefHiddenId = useAppStore((s) => s.briefHiddenId);
  const setBriefHiddenId = useAppStore((s) => s.setBriefHiddenId);

  if (brief.empty) {
    return (
      <div className="state">
        <h3>Нет событий для сводки</h3>
        <p>{brief.message}</p>
      </div>
    );
  }

  if (onRadar && briefHiddenId === brief.id) {
    return (
      <div className="brief-mini">
        <span className="dot dot--low" />
        <span>
          <b>Сводка за {PERIOD_GEN[brief.period]} готова</b>, {short(brief.headline, 90)}
        </span>
        <button
          className="btn btn--ghost btn--small"
          type="button"
          onClick={() => setBriefHiddenId(null)}
        >
          Показать
        </button>
      </div>
    );
  }

  // Build deterministic citation number map across brief
  const citeMap: Record<string, number> = {};
  let citeSeq = 0;
  const citeNum = (id: string) => {
    if (!citeMap[id]) citeMap[id] = ++citeSeq;
    return citeMap[id];
  };

  const renderBriefRefs = (evIds?: string[], bankIds?: string[]) => {
    const validEv = (evIds || []).filter((id) => brief.events?.[id]);
    const validBk = (bankIds || []).filter((id) => brief.bank?.[id]);
    if (!validEv.length && !validBk.length) return null;

    return (
      <span className="cites">
        {validEv.map((id) => {
          const e = brief.events[id];
          const num = citeNum(id);
          return (
            <a
              key={id}
              className="cite cite--news"
              href={`#/event/${e.id}`}
              title={`${e.source_tag || "Новость"}, ${fmtDate(e.published)}: ${short(
                e.title,
                200
              )}`}
            >
              {num}
            </a>
          );
        })}
        {validBk.map((id) => {
          const b = brief.bank[id];
          const num = citeNum(id);
          return (
            <sup
              key={id}
              className="cite cite--bank"
              tabIndex={0}
              title={`Отчёт банка, ${monthYear(b.date)}: ${short(
                b.title,
                70
              )}\n«${short(b.quote, 240)}»`}
            >
              {num}
            </sup>
          );
        })}
      </span>
    );
  };

  const w = (iso?: string) => (iso ? `${fmtDate(iso)} ${String(iso).slice(11, 16)}` : "");

  const renderCol = (
    title: string,
    xs?: Array<{
      text: string;
      severity?: string;
      events?: string[];
      bank?: string[];
    }>
  ) => {
    if (!xs || !xs.length) return null;
    return (
      <div className="brief__col">
        <h3>{title}</h3>
        {xs.map((x, i) => (
          <div key={i} className="claim">
            {unent(x.text)}
            {renderBriefRefs(x.events, x.bank)}
            {x.severity && <span className="small muted"> {SEV[x.severity] || ""}</span>}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div>
      {brief.status === "draft" && (
        <div className="banner" role="status">
          <span className="spinner" />
          <div>
            <b>Черновик сводки на правилах.</b> AI собирает связный вывод с позицией банка —
            обычно до минуты; сводка обновится сама.
          </div>
        </div>
      )}
      <div className="panel brief">
        <div className="brief__head">
          <div>
            <div className="brief__kicker">
              Сводка за {PERIOD_GEN[brief.period]}, {w(brief.window?.from)} —{" "}
              {w(brief.window?.to)}
            </div>
            <h2>{unent(brief.headline)}</h2>
          </div>
          <span className="brief__side">
            {onRadar && (
              <button
                className="btn btn--ghost btn--small"
                type="button"
                onClick={() => setBriefHiddenId(brief.id)}
              >
                Скрыть
              </button>
            )}
          </span>
        </div>

        <p className="brief__overview">{unent(brief.overview)}</p>

        {brief.themes?.length > 0 && (
          <div className="brief__themes">
            {brief.themes.map((t, i) => (
              <div key={i} className="theme">
                <div className="theme__row">
                  <span className={`dot dot--${t.impact}`} title={IMPACT[t.impact] || ""} />
                  <strong>{unent(t.title)}</strong>
                </div>
                <p>
                  {unent(t.text)}
                  {renderBriefRefs(t.events, t.bank)}
                </p>
              </div>
            ))}
          </div>
        )}

        <div className="brief__cols">
          {renderCol("Риски", brief.risks)}
          {renderCol("Возможности", brief.opportunities)}
          {renderCol("Позиция Альфа-Банка", brief.bank_view)}
        </div>

        {brief.actions?.length > 0 && (
          <div className="brief__actions">
            <h3>Что сделать</h3>
            {brief.actions.map((a, i) => (
              <div key={i} className="action">
                <div>
                  {unent(a.text)}
                  {renderBriefRefs(a.events, a.bank)}
                </div>
                <span className="owner">
                  {(a.owner_role && OWNER[a.owner_role]) || ""}
                  {a.priority === "high" ? ", в первую очередь" : ""}
                </span>
              </div>
            ))}
          </div>
        )}

        {brief.caveats?.length > 0 && (
          <div className="note">
            {brief.caveats.map((c, i) => (
              <div key={i}>{unent(c)}</div>
            ))}
          </div>
        )}

        <details className="brief__src">
          <summary>
            Источники сводки: {Object.keys(brief.events || {}).length}{" "}
            {plural(
              Object.keys(brief.events || {}).length,
              "событие",
              "события",
              "событий"
            )}
            , {Object.keys(brief.bank || {}).length}{" "}
            {plural(Object.keys(brief.bank || {}).length, "отчёт", "отчёта", "отчётов")}{" "}
            банка
          </summary>
          <ul>
            {Object.entries(brief.events || {})
              .sort((a, b) => (citeMap[a[0]] || 999) - (citeMap[b[0]] || 999))
              .map(([k, e]) => (
                <li key={k}>
                  {citeMap[k] && <sup className="cite cite--news">{citeMap[k]}</sup>}{" "}
                  <a href={`#/event/${e.id}`}>{unent(e.title)}</a>{" "}
                  <span className="muted small">
                    {e.source_tag || ""}, {w(e.published)}
                    {e.synthetic ? ", демо" : ""}
                    {e.link && (
                      <>
                        ,{" "}
                        <a href={safeUrl(e.link)} target="_blank" rel="noopener noreferrer">
                          первоисточник
                        </a>
                      </>
                    )}
                  </span>
                </li>
              ))}
            {Object.entries(brief.bank || {})
              .sort((a, b) => (citeMap[a[0]] || 999) - (citeMap[b[0]] || 999))
              .map(([k, b]) => (
                <li key={k}>
                  {citeMap[k] && <sup className="cite cite--bank">{citeMap[k]}</sup>}{" "}
                  {unent(b.title)}{" "}
                  <span className="muted small">
                    {b.date}
                    {b.stale ? ", устарел" : ""}
                  </span>
                </li>
              ))}
          </ul>
        </details>

        <div className="brief__foot">
          <span className="small muted">
            Проанализировано значимых событий: {brief.counts?.considered || 0}
          </span>
          <span className="no-print" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {onRadar && (
              <a className="btn btn--ghost btn--small" href={`#/brief/${brief.id}`}>
                Открыть отдельно
              </a>
            )}
            {onRebuild && (
              <button
                className="btn btn--ghost btn--small"
                type="button"
                onClick={onRebuild}
              >
                Обновить
              </button>
            )}
            <PdfDownloadLink
              className="btn btn--small"
              href={`/api/v2/briefs/${encodeURIComponent(brief.id)}/pdf`}
            >
              Скачать PDF
            </PdfDownloadLink>
          </span>
        </div>
        <div style={{ marginTop: 12 }}>
          <AiDisclaimer compact />
        </div>
      </div>
    </div>
  );
};
