import { useEffect } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAppStore } from "../store/useAppStore";
import type { PeriodBriefResponse } from "../types/api";
import { PeriodBriefPanel } from "../components/Widgets/PeriodBriefPanel";
import { PdfDownloadLink } from "../components/Widgets/PdfDownloadLink";
import {
  briefReportPath, usePeriodBrief, useSavedBrief,
} from "../features/brief/usePeriodBrief";

export function BriefPage() {
  const { id } = useParams<{ id: string }>();
  return id === "new" ? <NewBrief /> : <SavedBrief id={id || ""} />;
}

function NewBrief() {
  const [params] = useSearchParams();
  const companyId = useAppStore((s) => s.companyId);
  const period = useAppStore((s) => s.period);
  const role = useAppStore((s) => s.role);
  const demo = useAppStore((s) => s.demo);
  const input = {
    company_id: params.get("company_id") || companyId,
    period: params.get("period") || period,
    role: params.get("role") || role,
    demo: params.has("demo") ? params.get("demo") === "true" : demo,
  };
  const query = usePeriodBrief(input);
  const navigate = useNavigate();
  const result = query.data;
  useEffect(() => {
    if (result?.status !== "draft" && result?.id) {
      navigate(briefReportPath(result.id), { replace: true });
    }
  }, [navigate, result]);
  return <BriefReport brief={result} companyId={input.company_id} period={input.period}
    failed={query.isError} retry={() => void query.refetch()} />;
}

function SavedBrief({ id }: { id: string }) {
  const query = useSavedBrief(id);
  return <BriefReport brief={query.data} failed={query.isError} retry={() => void query.refetch()} />;
}

function BriefReport({ brief, companyId, period, failed, retry }: {
  brief?: PeriodBriefResponse;
  companyId?: string;
  period?: string;
  failed: boolean;
  retry: () => void;
}) {
  const target = brief?.company_id || companyId;
  const company = useAppStore((s) => s.me?.companies.find((item) => item.id === target));
  const setCompanyId = useAppStore((s) => s.setCompanyId);
  const reportCompany = brief?.status !== "draft" ? brief?.company_id : undefined;
  useEffect(() => {
    if (reportCompany) setCompanyId(reportCompany);
  }, [reportCompany, setCompanyId]);

  return (
    <div>
      <div className="report-bar">
        <Link className="back" to="/radar">← К ленте</Link>
        <span className="report-bar__sp" />
        <Link className="btn btn--ghost btn--small" to="/history">История</Link>
        {brief?.id && brief.status !== "draft" && <PdfDownloadLink className="btn btn--small"
          href={`/api/v2/briefs/${encodeURIComponent(brief.id)}/pdf`}>Скачать PDF</PdfDownloadLink>}
      </div>
      <PeriodBriefPanel brief={brief} period={brief?.period || period} company={company?.demo_label || company?.okved || target}
        failed={failed} retry={retry} />
    </div>
  );
}
