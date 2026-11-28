import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { useAppStore } from "../../store/useAppStore";
import type { PortfolioMatrixResponse, PortfolioResponse } from "../../types/api";

function usePortfolioContext(period: string) {
  const userId = useAppStore((s) => s.me?.user.id);
  const role = useAppStore((s) => s.role);
  const demo = useAppStore((s) => s.demo);
  const params = `period=${period}&role=${encodeURIComponent(role)}&demo=${demo}`;
  return { key: [userId, period, role, demo], params, enabled: Boolean(userId) };
}

export function usePortfolio(period: string) {
  const { key, params, enabled } = usePortfolioContext(period);
  return useQuery({
    queryKey: ["portfolio", ...key],
    queryFn: ({ signal }) => api<PortfolioResponse>(`/api/v2/portfolio?${params}&limit=60`, {
      signal, headers: { "X-Qleap-Scope": "mine" },
    }),
    enabled,
  });
}

export function usePortfolioMatrix(period: string, open: boolean) {
  const { key, params, enabled } = usePortfolioContext(period);
  return useQuery({
    queryKey: ["portfolio", "matrix", ...key],
    queryFn: ({ signal }) => api<PortfolioMatrixResponse>(
      `/api/v2/portfolio/matrix?${params}&max_events=6&max_factors=12`, { signal },
    ),
    enabled: enabled && open,
    retry: false,
  });
}
