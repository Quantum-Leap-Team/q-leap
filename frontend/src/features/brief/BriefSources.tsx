import { Link } from "react-router-dom";
import type { PeriodBriefResponse } from "../../types/api";
import { fmtDate, safeUrl, unent } from "../../utils/format";
import { bankQuoteAlreadyShown } from "./briefContent";

export function BriefSources({ brief, events = [], bank = [], excerpts = false }: {
  brief: PeriodBriefResponse;
  events?: string[];
  bank?: string[];
  excerpts?: boolean;
}) {
  const news = events.flatMap((ref) => brief.events?.[ref] ? [[ref, brief.events[ref]] as const] : []);
  const reports = bank.flatMap((ref) => brief.bank?.[ref] ? [[ref, brief.bank[ref]] as const] : []);
  return (
    <>
      {news.length > 0 && <ul className="executive-brief__news">
        {news.map(([ref, event]) => {
          const url = safeUrl(event.link);
          return <li key={ref}>
            <Link to={`/event/${encodeURIComponent(event.id)}`}>{unent(event.title)}</Link>
            <div className="small muted">
              {[event.source_tag, fmtDate(event.published), event.synthetic ? "Демо" : ""].filter(Boolean).join(" · ")}
              {url !== "#" && <> · <a href={url} target="_blank" rel="noreferrer">Первоисточник</a></>}
            </div>
            {excerpts && event.summary && <p>{unent(event.summary)}</p>}
          </li>;
        })}
      </ul>}
      {reports.map(([ref, report]) => <BriefBankQuote key={ref} report={report} showQuote={!bankQuoteAlreadyShown(brief, ref)} />)}
    </>
  );
}

export function BriefBankQuote({ report, showQuote = true }: {
  report: NonNullable<PeriodBriefResponse["bank"]>[string];
  showQuote?: boolean;
}) {
  return (
    <aside className="executive-brief__bank">
      {showQuote && <><b>Аналитика Альфа-Банка</b><p>{unent(report.quote)}</p></>}
      <small className="muted">
        {[unent(report.title), fmtDate(report.date), report.stale ? "Архивный прогноз" : ""].filter(Boolean).join(" · ")}
      </small>
    </aside>
  );
}
