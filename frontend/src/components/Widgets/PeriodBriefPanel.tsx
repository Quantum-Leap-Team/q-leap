import { useId } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { BriefSignal, PeriodBriefResponse } from "../../types/api";
import { BRIEF_LABEL, fmtDate, OWNER, safeUrl, unent } from "../../utils/format";
import { ImpactTag } from "./Badges";
import "../../features/brief/brief.css";

interface PeriodBriefPanelProps {
  period?: string;
  company?: string;
  brief?: PeriodBriefResponse;
  failed?: boolean;
  retry: () => void;
  compact?: boolean;
  shortcut?: ReactNode;
}

const NO_SIGNALS = "За период существенных сигналов нет";

export function PeriodBriefPanel({ period, company, brief, failed, retry, compact, shortcut }: PeriodBriefPanelProps) {
  const headingId = useId();
  const ready = brief?.status !== "draft" ? brief?.executive : undefined;
  const title = period && BRIEF_LABEL[period] ? `Сводка за ${BRIEF_LABEL[period]}` : "Сводка";
  const Heading = compact ? "h3" : "h1";
  return (
    <section className={`panel executive-brief${compact ? " executive-brief--compact" : ""}`}
      aria-labelledby={headingId}>
      <header className="executive-brief__header">
        <div>
          <Heading id={headingId}>{title}</Heading>
          {company && <p className="small muted">
            {company}{brief?.window && <> · {fmtDate(brief.window.from)} — {fmtDate(brief.window.to)}</>}
          </p>}
        </div>
        {shortcut}
      </header>
      {ready && brief ? (
        <>
          <p className="executive-brief__takeaway">{ready.signals.length ? unent(ready.takeaway) : NO_SIGNALS}</p>
          {ready.signals.length > 0 && <div className="executive-brief__signals">
            {ready.signals.slice(0, 3).map((signal) => <SignalCard key={signal.id} signal={signal} brief={brief} compact={compact} />)}
          </div>}
          {!brief?.empty && brief?.mode === "deterministic" && <p className="small muted">Сводка составлена на правилах</p>}
        </>
      ) : failed ? (
        <div role="alert">
          <p>Не удалось загрузить сводку</p>
          <button className="btn btn--small" type="button" onClick={retry}>Повторить</button>
        </div>
      ) : (
        <>
          <p role="status" className="small muted">Готовим сводку</p>
          <div aria-hidden="true" className="executive-brief__placeholder skeleton-row" />
          <div className="executive-brief__signals" aria-hidden="true">
            {Array.from({ length: 3 }, (_, index) => <div key={index} className="executive-brief__signal">
              <div className="skeleton-row skeleton-row--s" />
              <div className="skeleton-row" />
              <div className="skeleton-row skeleton-row--l" />
            </div>)}
          </div>
        </>
      )}
    </section>
  );
}

function SignalCard({ signal, brief, compact }: {
  signal: BriefSignal;
  brief: PeriodBriefResponse;
  compact?: boolean;
}) {
  const bank = brief.bank || {};
  const promoted = signal.prominent_bank ? bank[signal.prominent_bank] : undefined;
  const Heading = compact ? "h4" : "h2";
  return (
    <article className="executive-brief__signal">
      <div className="executive-brief__tags">
        <ImpactTag impact={signal.impact} />
        {signal.effective_date && <span className="small muted">
          Срок {fmtDate(signal.effective_date + "T00:00:00")}
        </span>}
      </div>
      <Heading>{unent(signal.headline)}</Heading>
      {signal.explanation && <p>{unent(signal.explanation)}</p>}
      {signal.next_step && <p className="executive-brief__step">
        <b>{OWNER[signal.next_step.owner_role || ""] || "Что поручить"}</b> {unent(signal.next_step.text)}
      </p>}
      {promoted && <BankView report={promoted} />}
      <details className="executive-brief__sources">
        <summary>Подробнее и источники</summary>
        {signal.evidence?.map((evidence) => <p key={evidence}>{unent(evidence)}</p>)}
        <ul>
          {signal.events.map((ref) => {
            const event = brief.events?.[ref];
            if (!event) return null;
            const url = safeUrl(event.link);
            return <li key={ref}>
              <Link to={`/event/${encodeURIComponent(event.id)}`}>{unent(event.title)}</Link>
              <div className="small muted">
                {[event.source_tag, fmtDate(event.published), event.synthetic ? "Демо" : ""].filter(Boolean).join(" · ")}
                {event.link && url !== "#" && <> · <a href={url} target="_blank" rel="noreferrer">Первоисточник</a></>}
              </div>
            </li>;
          })}
        </ul>
        {signal.bank.filter((ref) => ref !== signal.prominent_bank && bank[ref]).map((ref) => <BankView key={ref} report={bank[ref]} />)}
        {signal.limitations?.map((item) => <p key={item} className="small muted">{unent(item)}</p>)}
      </details>
    </article>
  );
}

function BankView({ report }: { report: NonNullable<PeriodBriefResponse["bank"]>[string] }) {
  return (
    <aside className="executive-brief__bank">
      <b>Позиция Альфа-Банка</b>
      <p>{unent(report.quote)}</p>
      <small className="muted">
        {unent(report.title)} · {fmtDate(report.date)}{report.stale && " · архивный прогноз"}
      </small>
    </aside>
  );
}
