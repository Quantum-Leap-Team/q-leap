import { useState } from "react";
import { Link } from "react-router-dom";
import { RiskDisclosure } from "../../components/Widgets/RiskExplanation";
import type { RiskExplanation, RiskGaugeData, ScoredEventItem } from "../../types/api";
import { newsHeadline } from "../../utils/format";

export function BusinessSignalCard({ companyId, company, item, risk, period, calendarPath }: {
  companyId: string;
  company: string;
  item: ScoredEventItem;
  risk?: RiskGaugeData;
  period: string;
  calendarPath?: string;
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
    reportLink={() => <>
      <Link to={`/event/${encodeURIComponent(item.event.id)}`}>Открыть разбор</Link>
      {calendarPath && <> · <Link to={calendarPath}>Срок в календаре</Link></>}
    </>} />;
}
