import React from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import type { SectorBenchmarkResponse } from "../../types/api";
import { plural, short } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";

/* =========================================================================
   5. Отраслевой бенчмарк (Peer Benchmark Pulse)
   ========================================================================= */
export const SectorBenchmarkWidget: React.FC<{ companyId: string }> = ({ companyId }) => {
  const openDrawer = useAppStore((s) => s.openDrawer);
  const { data: b } = useQuery({
    queryKey: ["company-benchmark", companyId],
    enabled: Boolean(companyId),
    queryFn: () =>
      api<SectorBenchmarkResponse>(
        `/api/v2/companies/${encodeURIComponent(companyId)}/benchmark`
      ),
  });

  if (!b) return null;

  return (
    <div className="panel bm-widget">
      <div className="panel__title">Отраслевой ориентир</div>
      <div className="small muted" style={{ marginBottom: 8 }}>
        {b.section_name}, {b.peer_count.toLocaleString("ru-RU")}{" "}
        {plural(b.peer_count, "компания", "компании", "компаний")} ({b.size_band})
      </div>
      <div className="bm-stat">
        <div className="bm-stat__row">
          <span>Выручка выше</span>
          <b>{Math.round(b.revenue_percentile)}% отрасли</b>
        </div>
        <div className="bm-bar">
          <span
            className="bm-bar__fill"
            style={{ width: `${Math.max(4, Math.min(100, b.revenue_percentile))}%` }}
          />
        </div>
        <div className="small muted">
          Компания: {b.company_revenue_fmt}, медиана: {b.median_revenue_fmt}
        </div>
      </div>

      {b.product_benchmarks.length > 0 && (
        <div className="bm-prods">
          <div className="small muted" style={{ marginBottom: 6 }}>
            Какие инструменты используют аналоги:
          </div>
          {b.product_benchmarks.slice(0, 4).map((p) => (
            <div key={p.product} className="bm-prod">
              <div className="bm-prod__head">
                <span className={p.company_has ? "" : "bm-prod__gap"}>
                  {p.company_has ? "✓ " : "○ "}
                  {p.product}
                </span>
                <b>{Math.round(p.adoption_pct)}%</b>
              </div>
              <div className="bm-bar bm-bar--thin">
                <span
                  className={`bm-bar__fill ${p.company_has ? "bm-bar__fill--ok" : ""}`}
                  style={{ width: `${Math.min(100, p.adoption_pct)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {b.missing_peer_products.length > 0 && (
        <button
          className="btn btn--ghost btn--small bm-cta"
          type="button"
          onClick={() => {
            const topProd = b.missing_peer_products[0].product;
            openDrawer({
              kind: "bank_request",
              title: `Обсудить продукт: ${topProd}`,
              bankRequest: {
                kind: "application",
                product: topProd,
                companyId,
                defaultMessage: `По отраслевому бенчмарку (${b.section_name}) инструмент «${topProd}» используют ${Math.round(
                  b.missing_peer_products[0].adoption_pct
                )}% аналогичных компаний. Хотим обсудить условия подключения.`,
              },
            });
          }}
        >
          Обсудить «{short(b.missing_peer_products[0].product, 34)}»
        </button>
      )}
    </div>
  );
};
