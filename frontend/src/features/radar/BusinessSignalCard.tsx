import { useState } from "react";
import { Link } from "react-router-dom";
import { RiskDisclosure } from "../../components/Widgets/RiskExplanation";
import type { BriefSignal, RiskExplanation, RiskGaugeData, ScoredEventItem } from "../../types/api";
import { fmtDay, newsHeadline, OWNER, unent } from "../../utils/format";

export function BusinessSignalCard({ companyId, company, item, risk, period, deadline, nextStep }: {
  companyId: string;
  company: string;
  item: ScoredEventItem;
  risk?: RiskGaugeData;
  period: string;
  deadline?: string;
  nextStep?: BriefSignal["next_step"];
}) {
  const [open, setOpen] = useState(false);
  const explanation: RiskExplanation = item.risk_explanation ?? {
    severity: "risk",
    severity_basis: null,
    applicability: item.business_signal?.applicability ?? "conditional",
    applicability_basis: item.business_signal?.basis || item.why || null,
    check: null,
    summary: newsHeadline(item),
  };
  return <RiskDisclosure inline event={item.event} companies={[{ id: companyId, label: company, ...explanation }]}
    risk={risk} period={period} open={open} onToggle={() => setOpen(!open)}
    recommendation={nextStep && <>
      <b>{OWNER[nextStep.owner_role || ""] || "Что поручить"}</b> {unent(nextStep.text)}
    </>}
    reportLink={() => <>
      <Link to={`/event/${encodeURIComponent(item.event.id)}`}>Открыть разбор</Link>
      {deadline && <> <Link to="/calendar" style={{ marginLeft: 10 }}>Календарь, {fmtDay(deadline)}</Link></>}
    </>} />;
}
