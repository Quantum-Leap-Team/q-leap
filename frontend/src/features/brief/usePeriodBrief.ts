import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import { useAppStore } from "../../store/useAppStore";
import type { PeriodBriefResponse } from "../../types/api";

interface BriefRequest {
  company_id: string;
  role: string;
  period: string;
  demo: boolean;
}

const pollOptions = {
  retry: 2,
  retryDelay: 1000,
  refetchInterval: (query: { state: { status: string; data?: PeriodBriefResponse } }) =>
    query.state.status !== "error" && query.state.data?.status === "draft" ? 1500 : false as const,
};

function useBriefScope() {
  const userId = useAppStore((s) => s.me?.user.id);
  const scope = useAppStore((s) => s.scope);
  return { userId, scope };
}

export function briefReportPath(id: string) {
  return `/brief/${encodeURIComponent(id)}`;
}

export function briefStartPath(input: BriefRequest) {
  const params = new URLSearchParams({ ...input, demo: String(input.demo) });
  return `/brief/new?${params}`;
}

export function usePeriodBrief(input: BriefRequest, start = true) {
  const { userId, scope } = useBriefScope();
  const queryClient = useQueryClient();
  const key = ["period-brief", userId, scope, input] as const;
  return useQuery({
    ...pollOptions,
    queryKey: key,
    staleTime: 300_000,
    enabled: (query) => Boolean(userId && input.company_id &&
      (start || query.state.data?.status === "draft")),
    queryFn: async ({ signal }) => {
      const current = queryClient.getQueryData<PeriodBriefResponse>(key);
      const result = await (current?.status === "draft" && current.id
        ? api<PeriodBriefResponse>(`/api/v2/briefs/${encodeURIComponent(current.id)}`, { signal })
        : api<PeriodBriefResponse>("/api/v2/period-brief", { method: "POST", body: input, signal }));
      if (result.id && result.status !== "draft") {
        queryClient.setQueryData(["saved-brief", userId, scope, result.id], result);
      }
      return result;
    },
  });
}

export function useSavedBrief(id: string) {
  const { userId, scope } = useBriefScope();
  const queryClient = useQueryClient();
  return useQuery({
    ...pollOptions,
    queryKey: ["saved-brief", userId, scope, id],
    enabled: Boolean(userId && id),
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const result = await api<PeriodBriefResponse>(`/api/v2/briefs/${encodeURIComponent(id)}`, { signal });
      if (result.status !== "draft") {
        queryClient.setQueriesData<PeriodBriefResponse>(
          { queryKey: ["period-brief", userId, scope] },
          (current) => current?.id === id ? result : current,
        );
      }
      return result;
    },
  });
}
