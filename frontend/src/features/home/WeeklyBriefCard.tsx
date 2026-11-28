import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { ImpactTag } from "../../components/Widgets/Badges";
import type { PeriodBriefResponse } from "../../types/api";
import { fmtDate, short, unent } from "../../utils/format";

export function WeeklyBriefCard({ companyId, role, demo }: {
  companyId: string;
  role: string;
  demo: boolean;
}) {
  const query = useQuery<PeriodBriefResponse>({
    queryKey: ["weekly-brief", companyId, role, demo],
    enabled: Boolean(companyId),
    staleTime: 60_000,
    retry: false,
    refetchInterval: ({ state }) => state.status === "error" ? false : state.data?.status === "draft" ? 2000 : 300_000,
    queryFn: ({ signal }) => api<PeriodBriefResponse>("/api/v2/period-brief", {
      method: "POST",
      body: { company_id: companyId, role, period: "week", demo },
      signal,
    }),
  });
  const brief = query.data;

  return (
    <section className="w weekly-brief" aria-labelledby="weekly-brief-title">
      <div className="w__head">
        <h3 id="weekly-brief-title">Сводка за неделю</h3>
        {brief?.id && <a href={`#/brief/${brief.id}`}>Открыть сводку</a>}
      </div>
      {brief?.empty ? (
        <p className="small muted">За неделю значимых событий для вашей компании нет.</p>
      ) : brief ? (
        <>
          <p className="small muted">{fmtDate(brief.window.from)} — {fmtDate(brief.window.to)}</p>
          <ul className="weekly-brief__topics">
            {brief.themes.slice(0, 2).map((theme, index) => (
              <li key={index}>
                <div className="w__meta"><ImpactTag impact={theme.impact} /></div>
                <p className="w__title">{short(unent(theme.text), 180)}</p>
              </li>
            ))}
          </ul>
        </>
      ) : query.isError ? (
        <p role="status" className="small">
          Не удалось загрузить сводку.{" "}
          <button type="button" className="linklike" onClick={() => void query.refetch()}>Повторить</button>
        </p>
      ) : (
        <p role="status" className="small muted">Готовим сводку для вашей компании…</p>
      )}
    </section>
  );
}
