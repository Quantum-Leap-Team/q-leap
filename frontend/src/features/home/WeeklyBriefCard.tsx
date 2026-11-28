import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { PeriodBriefPanel } from "../../components/Widgets/PeriodBriefPanel";
import { useAppStore } from "../../store/useAppStore";
import { briefReportPath, briefStartPath, usePeriodBrief } from "../brief/usePeriodBrief";

export function WeeklyBriefCard({ companyId, role, demo }: {
  companyId: string;
  role: string;
  demo: boolean;
}) {
  const company = useAppStore((s) => s.me?.companies.find((item) => item.id === companyId));
  const input = { company_id: companyId, role, demo, period: "week" };
  const query = usePeriodBrief(input);
  const brief = query.data;
  return (
    <PeriodBriefPanel compact period="week" company={company?.demo_label || company?.okved || companyId}
      brief={brief} failed={query.isError} retry={() => void query.refetch()}
      shortcut={!brief?.empty && <Link className="executive-brief__open" to={brief?.id ? briefReportPath(brief.id) : briefStartPath(input)}>
        Открыть сводку <ArrowRight size={16} aria-hidden="true" />
      </Link>}
    />
  );
}
