import type { ReactNode } from "react";
import type { BriefAction, BriefClaim, PeriodBriefResponse } from "../../types/api";
import { OWNER, SEV, fmtDate, unent } from "../../utils/format";
import { ImpactTag } from "../../components/Widgets/Badges";
import { BriefSources } from "./BriefSources";
import { BriefDisclosure } from "./BriefDisclosure";
import { briefContent, sameBriefText } from "./briefContent";

interface FullBriefContentProps {
  brief: PeriodBriefResponse;
  signals: ReactNode;
}

export function FullBriefContent({ brief, signals }: FullBriefContentProps) {
  const headline = brief.headline || brief.executive?.takeaway;
  const overview = sameBriefText(brief.overview, headline) ? undefined : brief.overview;
  const { actions, bankView, risks, opportunities, topics } = briefContent(brief);
  const events = Object.keys(brief.events || {});
  const bank = Object.keys(brief.bank || {});
  const hasSide = actions.length > 0 || bankView.length > 0;
  return (
    <>
      <div className={`executive-brief__overview${hasSide ? " executive-brief__overview--with-side" : ""}`}>
        <section className="executive-brief__lead">
          <h2 className="executive-brief__subhead">Главное за период</h2>
          <p className="executive-brief__takeaway">{unent(headline)}</p>
          {overview && <p className="executive-brief__context">{unent(overview)}</p>}
        </section>
        {hasSide && <aside className="executive-brief__side">
          {actions.length > 0 && <section className="executive-brief__group">
            <h2 className="executive-brief__subhead">Что поручить</h2>
            <ActionList actions={actions.slice(0, 3)} brief={brief} />
            {actions.length > 3 && <BriefDisclosure label="Остальные поручения" count={actions.length - 3}>
              <ActionList actions={actions.slice(3)} brief={brief} />
            </BriefDisclosure>}
          </section>}
          {bankView.length > 0 && <section className="executive-brief__group executive-brief__group--bank">
            <h2 className="executive-brief__subhead">Позиция Альфа-Банка</h2>
            <ClaimList claims={bankView.slice(0, 1)} brief={brief} />
            {bankView.length > 1 && <BriefDisclosure label="Другие выводы банка" count={bankView.length - 1}>
              <ClaimList claims={bankView.slice(1)} brief={brief} />
            </BriefDisclosure>}
          </section>}
        </aside>}
        {signals && <div className="executive-brief__highlights">{signals}</div>}
      </div>
      {(risks.length > 0 || opportunities.length > 0) && <div className="executive-brief__impacts">
        <ImpactList title="Дополнительные риски" impact="risk" claims={risks} brief={brief} />
        <ImpactList title="Дополнительные возможности" impact="opportunity" claims={opportunities} brief={brief} />
      </div>}
      {(topics.length > 0 || Boolean(brief.caveats?.length) || events.length + bank.length > 0) &&
        <div className="executive-brief__sections">
          {topics.length > 0 && <BriefDisclosure section label="Подробности сюжетов" count={topics.length}>
            <ClaimList claims={topics} brief={brief} />
          </BriefDisclosure>}
          {Boolean(brief.caveats?.length) && <BriefDisclosure section label="Ограничения и допущения">
            <ul className="executive-brief__limitations">
              {brief.caveats?.map((caveat, index) => <li key={index}>{unent(caveat)}</li>)}
            </ul>
          </BriefDisclosure>}
          {events.length + bank.length > 0 && <BriefDisclosure section label="Все источники" count={events.length + bank.length}>
            <BriefSources brief={brief} events={events} bank={bank} />
          </BriefDisclosure>}
        </div>}
      {typeof brief.counts?.considered === "number" && <p className="small muted">
        Событий учтено в сводке — {brief.counts.considered}
      </p>}
    </>
  );
}

function ClaimRefs({ claim, brief }: { claim: BriefClaim; brief: PeriodBriefResponse }) {
  if (!claim.events?.length && !claim.bank?.length) return null;
  return <BriefDisclosure label="Источники вывода">
    <BriefSources brief={brief} events={claim.events} bank={claim.bank} />
  </BriefDisclosure>;
}

function ClaimList({ claims, brief, impact }: { claims: BriefClaim[]; brief: PeriodBriefResponse; impact?: string }) {
  return <ul className="executive-brief__list">
    {claims.map((claim, index) => <li key={index}>
      {claim.impact && claim.impact !== impact && <ImpactTag impact={claim.impact} />}
      {claim.title && <strong>{unent(claim.title)}</strong>}
      <p>{unent(claim.text)}</p>
      {claim.severity && SEV[claim.severity] && <small className="muted">{SEV[claim.severity]}</small>}
      <ClaimRefs claim={claim} brief={brief} />
    </li>)}
  </ul>;
}

function ImpactList({ title, impact, claims, brief }: { title: string; impact: string; claims: BriefClaim[]; brief: PeriodBriefResponse }) {
  if (claims.length === 0) return null;
  return <section className="executive-brief__group">
    <h2 className="executive-brief__subhead">{title}</h2>
    <ClaimList claims={claims.slice(0, 2)} brief={brief} impact={impact} />
    {claims.length > 2 && <BriefDisclosure label="Показать ещё" count={claims.length - 2}>
      <ClaimList claims={claims.slice(2)} brief={brief} impact={impact} />
    </BriefDisclosure>}
  </section>;
}

function ActionList({ actions, brief }: { actions: BriefAction[]; brief: PeriodBriefResponse }) {
  return <ol className="executive-brief__list executive-brief__actions">
    {actions.map((action, index) => <li key={index}>
      <div className="executive-brief__tags">
        {action.owner_role && <strong>{OWNER[action.owner_role] || action.owner_role}</strong>}
        {action.priority === "high" && <small className="executive-brief__priority">В первую очередь</small>}
        {action.effective_date && <small className="muted">
          Изменение с {fmtDate(action.effective_date + "T00:00:00")}
        </small>}
      </div>
      <p>{unent(action.text)}</p>
      <ClaimRefs claim={action} brief={brief} />
    </li>)}
  </ol>;
}
