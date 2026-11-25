import React, { useEffect } from "react";
import { useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import type { PeriodBriefResponse } from "../types/api";
import { useAppStore } from "../store/useAppStore";
import { PeriodBriefPanel } from "../components/Widgets/DashboardWidgets";
import { PdfDownloadLink } from "../components/Widgets/PdfDownloadLink";

export const BriefPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const companyId = useAppStore((s) => s.companyId);
  const setCompanyId = useAppStore((s) => s.setCompanyId);

  const { data: brief, isLoading } = useQuery({
    queryKey: ["brief", id],
    enabled: Boolean(id),
    queryFn: () =>
      api<PeriodBriefResponse>(
        `/api/v2/briefs/${encodeURIComponent(id || "")}`
      ),
  });

  useEffect(() => {
    if (brief?.company_id && brief.company_id !== companyId) {
      setCompanyId(brief.company_id);
    }
  }, [brief, companyId, setCompanyId]);

  useEffect(() => {
    if (!brief || brief.status !== "draft") return;
    const timer = setTimeout(() => {
      queryClient.invalidateQueries({ queryKey: ["brief", id] });
    }, 3500);
    return () => clearTimeout(timer);
  }, [brief, id, queryClient]);

  if (isLoading || !brief) {
    return (
      <div>
        <div className="skeleton-row skeleton-row--s" />
        <div className="skeleton-row skeleton-row--l" />
        <div className="skeleton-row" />
      </div>
    );
  }

  return (
    <div>
      <div className="report-bar">
        <a className="back" href="#/radar">
          ← К ленте
        </a>
        <span className="report-bar__sp" />
        <a className="btn btn--ghost btn--small" href="#/history">
          История
        </a>
        <PdfDownloadLink
          className="btn btn--small"
          href={`/api/v2/briefs/${encodeURIComponent(brief.id)}/pdf`}
        >
          Скачать PDF
        </PdfDownloadLink>
      </div>
      <PeriodBriefPanel brief={brief} onRadar={false} />
    </div>
  );
};
