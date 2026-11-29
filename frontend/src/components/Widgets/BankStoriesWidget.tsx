import React from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import type { CompanyContextResponse, SearchCorpusResponse } from "../../types/api";
import { monthYear, short, unent } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";

// ---------------------------------------------------------------- "Позиция Альфа-Банка" Stories Widget
export const BankStoriesWidget: React.FC<{
  ctx?: CompanyContextResponse | null;
  topics?: { label: string; short?: string }[];
}> = ({ ctx, topics }) => {
  const openDrawer = useAppStore((s) => s.openDrawer);
  const companyId = ctx?.company?.id || "";

  const factors = (topics ?? ctx?.exposures ?? []).slice(0, 4);

  const { data: stories, isLoading } = useQuery({
    queryKey: ["bank-stories", companyId, factors],
    enabled: factors.length > 0,
    queryFn: async () => {
      const res = await Promise.all(
        factors.map((f) =>
          api<SearchCorpusResponse>(
            `/api/v2/search?kind=bank&q=${encodeURIComponent(f.label)}`
          )
            .then((r) => ({ f, r }))
            .catch(() => null)
        )
      );
      const seen = new Set<string>();
      const out: Array<{
        title: string;
        date?: string;
        text?: string;
        snippet: string;
        factor: string;
      }> = [];
      for (const x of res) {
        if (!x) continue;
        const hit =
          x.r.bank.find((b) => b.has_view && !b.stale && !seen.has(b.title)) ||
          x.r.bank.find((b) => !b.stale && !seen.has(b.title));
        if (!hit) continue;
        seen.add(hit.title);
        out.push({
          ...hit,
          factor: x.f.short || x.f.label,
        });
        if (out.length >= 2) break;
      }
      return out;
    },
  });

  if (isLoading) {
    return (
      <section className="w">
        <div className="w__head">
          <h3>Позиция Альфа-Банка</h3>
        </div>
        <div className="skeleton-row" />
      </section>
    );
  }

  if (!stories || !stories.length) return null;

  return (
    <section className="w">
      <div className="w__head">
        <h3>Позиция Альфа-Банка</h3>
      </div>
      <div className="stories">
        {stories.map((x, i) => (
          <button
            key={i}
            className="story"
            type="button"
            onClick={() =>
              openDrawer({
                kind: "story",
                title: unent(x.title),
                eyebrow: `Альфа-Банк, Центр макроэкономических исследований, ${monthYear(
                  x.date
                )}`,
                story: {
                  title: unent(x.title),
                  date: x.date,
                  text: unent(x.text || x.snippet),
                  factor: x.factor,
                },
              })
            }
          >
            <span>
              <span className="story__kicker">{x.factor}</span>
              <span className="story__title" style={{ display: "block" }}>
                {short(x.title, 70)}
              </span>
            </span>
            <span className="story__date">ЦМИ, {monthYear(x.date)}</span>
          </button>
        ))}
      </div>
    </section>
  );
};
