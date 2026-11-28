import { useId } from "react";
import type { BriefSignal, PeriodBriefResponse } from "../../types/api";
import { BRIEF_LABEL, fmtDate, OWNER, unent } from "../../utils/format";
import { ImpactTag } from "./Badges";
import { BriefDisclosure } from "../../features/brief/BriefDisclosure";
import { FullBriefContent } from "../../features/brief/FullBriefContent";
import { BriefBankQuote, BriefSources } from "../../features/brief/BriefSources";
import { BRIEF_HIGHLIGHT_LIMIT, sameBriefText } from "../../features/brief/briefContent";
import "../../features/brief/brief.css";

interface PeriodBriefPanelProps {
  period?: string;
  company?: string;
  brief?: PeriodBriefResponse;
  failed?: boolean;
  retry: () => void;
}

const NO_SIGNALS = "За период существенных сигналов нет";

export function PeriodBriefPanel({ period, company, brief, failed, retry }: PeriodBriefPanelProps) {
  const headingId = useId();
  const ready = brief?.status !== "draft" ? brief?.executive : undefined;
  const title = period && BRIEF_LABEL[period] ? `Сводка за ${BRIEF_LABEL[period]}` : "Сводка";
  const signals = ready?.signals.slice(0, BRIEF_HIGHLIGHT_LIMIT) || [];
  const cards = brief && signals.length > 0 && <div className="executive-brief__signals">
    {signals.map((signal) => <SignalCard key={signal.id} signal={signal} brief={brief} />)}
  </div>;
  return (
    <section className="panel executive-brief" aria-labelledby={headingId}>
      <header className="executive-brief__header">
        <div>
          <h1 id={headingId}>{title}</h1>
          {(company || brief?.window) && <div className="executive-brief__meta">
            {company && <span className="executive-brief__company">{company}</span>}
            {brief?.window && <span>{fmtDate(brief.window.from)} — {fmtDate(brief.window.to)}</span>}
          </div>}
        </div>
      </header>
      {ready && brief ? (
        <>
          {brief.empty ? <p className="executive-brief__takeaway">{NO_SIGNALS}</p>
            : <FullBriefContent brief={brief} signals={cards} />}
          {!brief?.empty && brief?.mode === "deterministic" && <p className="executive-brief__mode small muted">Сводка составлена на правилах</p>}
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
            {Array.from({ length: BRIEF_HIGHLIGHT_LIMIT }, (_, index) => <div key={index} className="executive-brief__signal">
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

function SignalCard({ signal, brief }: {
  signal: BriefSignal;
  brief: PeriodBriefResponse;
}) {
  const bank = brief.bank || {};
  const promoted = signal.prominent_bank ? bank[signal.prominent_bank] : undefined;
  return (
    <article className="executive-brief__signal" data-impact={signal.impact}>
      <div className="executive-brief__tags">
        <ImpactTag impact={signal.impact} />
        {signal.effective_date && <span className="small muted">
          Изменение с {fmtDate(signal.effective_date + "T00:00:00")}
        </span>}
      </div>
      <h2>{unent(signal.headline)}</h2>
      {signal.explanation && !sameBriefText(signal.explanation, brief.overview) && <p>{unent(signal.explanation)}</p>}
      {signal.next_step && !brief.actions?.some((action) =>
        action.owner_role === signal.next_step?.owner_role && sameBriefText(action.text, signal.next_step?.text),
      ) && <p className="executive-brief__step">
        <b>{OWNER[signal.next_step.owner_role || ""] || "Что поручить"}</b> {unent(signal.next_step.text)}
      </p>}
      {promoted && !brief.bank_view?.length && <BriefBankQuote report={promoted} />}
      <BriefDisclosure label="Подробнее и источники">
        {signal.evidence?.map((evidence) => <p key={evidence}>{unent(evidence)}</p>)}
        <BriefSources brief={brief} events={signal.events}
          bank={signal.bank.filter((ref) => ref !== signal.prominent_bank || Boolean(brief.bank_view?.length))}
          excerpts />
        {signal.limitations?.map((item) => <p key={item} className="small muted">{unent(item)}</p>)}
      </BriefDisclosure>
    </article>
  );
}
