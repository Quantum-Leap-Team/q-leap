import { useQuery } from "@tanstack/react-query";
import { api } from "./client";
import type { CompanyContextResponse } from "../types/api";

export function useCompanyContext(companyId: string, role: string) {
  return useQuery({
    queryKey: ["company-context", companyId, role],
    enabled: Boolean(companyId),
    queryFn: () =>
      api<CompanyContextResponse>(
        `/api/v2/companies/${encodeURIComponent(companyId)}/context?role=${role}`
      ),
  });
}
