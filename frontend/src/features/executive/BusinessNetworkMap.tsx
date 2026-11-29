import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, CheckCircle2, ShieldCheck, ArrowUpRight } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import styles from "./ExecutiveHub.module.css";

export interface NetworkNode {
  id: string;
  relation: "supplier" | "customer";
  title: string;
  okved: string;
  okved_code: string | null;
  region: string;
  share_pct: number;
  flow_rub: number;
  flow_fmt: string;
  risk_rub: number;
  risk_fmt: string | null;
  status: "critical" | "warning" | "healthy";
  negative_mark: boolean;
  fts_countries: string[];
  tier2: {
    id: string;
    okved: string;
    fts: string | null;
    negative_mark: boolean;
  } | null;
  reasons: string[];
  hit_event: { id: string; title: string; relevance: number } | null;
  rescue_alternatives: Array<{
    id: string;
    title: string;
    okved_code: string | null;
    region: string;
    revenue_fmt: string;
    same_region: boolean;
    fts_clean: boolean;
    badge: string;
  }>;
}

export interface BusinessNetworkData {
  company_id: string;
  scope: string;
  center: {
    id: string;
    title: string;
    okved: string | null;
    region: string;
    quarterly_in_fmt: string;
    quarterly_out_fmt: string;
    group_size: number;
  };
  suppliers: NetworkNode[];
  customers: NetworkNode[];
  summary: {
    total_nodes: number;
    critical_count: number;
    warning_count: number;
    cash_flow_at_risk_rub: number;
    cash_flow_at_risk_fmt: string;
    tier2_alerts_count: number;
  };
}

function statusColor(status: NetworkNode["status"]) {
  if (status === "critical") return "var(--red)";
  if (status === "warning") return "var(--amber)";
  return "var(--green)";
}

export const BusinessNetworkMap: React.FC<{ data: BusinessNetworkData }> = ({ data }) => {
  const navigate = useNavigate();
  const openDrawer = useAppStore((s) => s.openDrawer);
  const allNodes = [...data.suppliers, ...data.customers];
  const initial =
    allNodes.find((n) => n.status === "critical") ||
    allNodes.find((n) => n.status === "warning") ||
    allNodes[0] ||
    null;

  const [selectedId, setSelectedId] = useState<string | null>(initial?.id || null);
  const selected = allNodes.find((n) => n.id === selectedId) || initial;

  const W = 680;
  const H = 310;
  const centerX = W / 2;
  const centerY = H / 2;

  const yPos = (idx: number, total: number) => {
    if (total <= 1) return centerY;
    const span = Math.min(220, (total - 1) * 72);
    return centerY - span / 2 + (idx * span) / (total - 1);
  };

  return (
    <div className={styles.netLayout}>
      {/* ИНТЕРАКТИВНЫЙ ГРАФ ДЕНЕЖНЫХ ПОТОКОВ */}
      <div className={styles.netCanvasWrap}>
        <div className={styles.netSummaryBar}>
          <div>
            <span className={styles.sectionEyebrow}>
              Живая карта расчётов {data.scope === "group_enriched" ? "· с контуром группы" : "· прямые потоки"}
            </span>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--ink)", marginTop: 2 }}>
              Поставщики (исходящие) → Ваша компания → Покупатели (выручка)
            </div>
          </div>
          {data.summary.cash_flow_at_risk_rub > 0 && (
            <span className={`${styles.statusPill} ${styles.statusCrit}`}>
              <AlertTriangle size={13} /> Под ударом ~{data.summary.cash_flow_at_risk_fmt} / кв.
            </span>
          )}
        </div>

        <svg viewBox={`0 0 ${W} ${H}`} className={styles.netSvg} role="img" aria-label="Карта связей бизнеса">
          {/* Линии от поставщиков к компании */}
          {data.suppliers.map((sup, i) => {
            const sx = 128;
            const sy = yPos(i, data.suppliers.length);
            const strokeW = Math.max(2, Math.min(8, sup.share_pct / 6));
            const col = statusColor(sup.status);
            const path = `M ${sx + 74} ${sy} C ${sx + 135} ${sy}, ${centerX - 130} ${centerY}, ${centerX - 78} ${centerY}`;
            return (
              <g key={`link-s-${sup.id}`}>
                <path
                  d={path}
                  fill="none"
                  stroke={col}
                  strokeWidth={strokeW}
                  strokeOpacity={selected?.id === sup.id ? 0.9 : 0.42}
                />
                <text
                  x={(sx + 74 + centerX - 78) / 2}
                  y={(sy + centerY) / 2 - 6}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight={700}
                  fill="var(--ink-2)"
                >
                  {sup.flow_fmt}
                </text>
              </g>
            );
          })}

          {/* Линии от компании к покупателям */}
          {data.customers.map((cus, i) => {
            const cx2 = W - 128;
            const cy2 = yPos(i, data.customers.length);
            const strokeW = Math.max(2, Math.min(8, cus.share_pct / 6));
            const col = statusColor(cus.status);
            const path = `M ${centerX + 78} ${centerY} C ${centerX + 130} ${centerY}, ${cx2 - 135} ${cy2}, ${cx2 - 74} ${cy2}`;
            return (
              <g key={`link-c-${cus.id}`}>
                <path
                  d={path}
                  fill="none"
                  stroke={col}
                  strokeWidth={strokeW}
                  strokeOpacity={selected?.id === cus.id ? 0.9 : 0.42}
                />
                <text
                  x={(centerX + 78 + cx2 - 74) / 2}
                  y={(centerY + cy2) / 2 - 6}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight={700}
                  fill="var(--ink-2)"
                >
                  {cus.flow_fmt}
                </text>
              </g>
            );
          })}

          {/* Центральный узел — ВАША КОМПАНИЯ */}
          <g transform={`translate(${centerX - 76}, ${centerY - 36})`}>
            <rect
              width={152}
              height={72}
              rx={14}
              fill="var(--ink)"
              stroke="var(--red)"
              strokeWidth="2"
            />
            <text x={76} y={24} textAnchor="middle" fontSize="10" fontWeight={700} fill="#FF8A80">
              ВАШ БИЗНЕС
            </text>
            <text x={76} y={42} textAnchor="middle" fontSize="11.5" fontWeight={700} fill="#FFFFFF">
              {data.center.title.slice(0, 18)}
            </text>
            <text x={76} y={58} textAnchor="middle" fontSize="9.5" fill="rgba(255,255,255,0.75)">
              Приток ~{data.center.quarterly_in_fmt}/кв.
            </text>
          </g>

          {/* Узлы поставщиков (слева) */}
          {data.suppliers.map((sup, i) => {
            const x = 16;
            const y = yPos(i, data.suppliers.length) - 27;
            const col = statusColor(sup.status);
            const isSel = selected?.id === sup.id;
            return (
              <g
                key={sup.id}
                transform={`translate(${x}, ${y})`}
                style={{ cursor: "pointer" }}
                onClick={() => setSelectedId(sup.id)}
              >
                <rect
                  width={186}
                  height={54}
                  rx={11}
                  fill="var(--surface)"
                  stroke={isSel ? "var(--ink)" : col}
                  strokeWidth={isSel ? 2.2 : 1.5}
                />
                <circle cx={14} cy={18} r={5} fill={col} />
                <text x={25} y={21} fontSize="10.5" fontWeight={700} fill="var(--ink)">
                  {sup.title.slice(0, 21)}
                </text>
                <text x={14} y={39} fontSize="9.5" fill="var(--ink-3)">
                  Поставщик · {sup.share_pct}% потока {sup.tier2 ? "· ⚡Tier-2" : ""}
                </text>
              </g>
            );
          })}

          {/* Узлы покупателей (справа) */}
          {data.customers.map((cus, i) => {
            const x = W - 202;
            const y = yPos(i, data.customers.length) - 27;
            const col = statusColor(cus.status);
            const isSel = selected?.id === cus.id;
            return (
              <g
                key={cus.id}
                transform={`translate(${x}, ${y})`}
                style={{ cursor: "pointer" }}
                onClick={() => setSelectedId(cus.id)}
              >
                <rect
                  width={186}
                  height={54}
                  rx={11}
                  fill="var(--surface)"
                  stroke={isSel ? "var(--ink)" : col}
                  strokeWidth={isSel ? 2.2 : 1.5}
                />
                <circle cx={14} cy={18} r={5} fill={col} />
                <text x={25} y={21} fontSize="10.5" fontWeight={700} fill="var(--ink)">
                  {cus.title.slice(0, 21)}
                </text>
                <text x={14} y={39} fontSize="9.5" fill="var(--ink-3)">
                  Покупатель · {cus.share_pct}% выручки
                </text>
              </g>
            );
          })}
        </svg>

        <div className="muted small" style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <span>Нажмите на любого поставщика или покупателя на схеме для рентгена рисков и подбора замены</span>
          {data.summary.tier2_alerts_count > 0 && (
            <strong style={{ color: "var(--amber)" }}>
              ⚡ Обнаружены скрытые риски 2-го звена: {data.summary.tier2_alerts_count}
            </strong>
          )}
        </div>
      </div>

      {/* ПРАВЫЙ ИНСПЕКТОР УЗЛА + 3 НАДЁЖНЫЕ ЗАМЕНЫ */}
      <div className={styles.netInspector}>
        {selected ? (
          <>
            <div className={styles.inspectorBadgeRow}>
              <span className={styles.sectionEyebrow}>
                {selected.relation === "supplier" ? "Поставщик" : "Покупатель"} · {selected.id}
              </span>
              <span
                className={`${styles.statusPill} ${
                  selected.status === "critical"
                    ? styles.statusCrit
                    : selected.status === "warning"
                    ? styles.statusWarn
                    : styles.statusOk
                }`}
              >
                {selected.status === "critical"
                  ? "Высокий риск"
                  : selected.status === "warning"
                  ? "Требует внимания"
                  : "Надёжен"}
              </span>
            </div>

            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: "var(--ink)", lineHeight: 1.3 }}>
                {selected.okved}
              </div>
              <div className="muted small" style={{ marginTop: 4 }}>
                {selected.region} · Поток ~{selected.flow_fmt}/кв. ({selected.share_pct}%)
                {selected.risk_fmt ? ` · Под риском ~${selected.risk_fmt}` : ""}
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {selected.reasons.map((r, idx) => (
                <div
                  key={idx}
                  style={{
                    fontSize: 12.5,
                    padding: "7px 10px",
                    borderRadius: 8,
                    background: "var(--fill)",
                    color: "var(--ink-2)",
                  }}
                >
                  {r}
                </div>
              ))}
            </div>

            {selected.tier2 && (
              <div
                style={{
                  fontSize: 12,
                  padding: "8px 10px",
                  borderRadius: 9,
                  background: "var(--amber-tint)",
                  color: "var(--amber)",
                  fontWeight: 600,
                }}
              >
                ⚡ Цепочка 2-го уровня ({selected.tier2.id}): {selected.tier2.okved}
                {selected.tier2.fts ? ` · Импорт: ${selected.tier2.fts}` : ""}
                {selected.tier2.negative_mark ? " · Есть риск-метка" : ""}
              </div>
            )}

            {selected.hit_event && (
              <button
                type="button"
                className={styles.moneyBtn}
                onClick={() => navigate(`/event/${selected.hit_event!.id}`)}
              >
                Свежий удар в новостях: «{selected.hit_event.title.slice(0, 44)}…»{" "}
                <ArrowUpRight size={13} style={{ verticalAlign: "middle" }} />
              </button>
            )}

            {selected.rescue_alternatives.length > 0 ? (
              <div className={styles.rescueBox}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "var(--green)", display: "flex", alignItems: "center", gap: 5 }}>
                  <ShieldCheck size={15} /> Проверенные замены в Альфа-Банке ({selected.rescue_alternatives.length})
                </div>
                {selected.rescue_alternatives.map((alt) => (
                  <div key={alt.id} className={styles.rescueItem}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: "var(--ink)" }}>
                        {alt.id} · {alt.region}
                      </div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        Выручка {alt.revenue_fmt} · {alt.fts_clean ? "без ВЭД-риска" : "без риск-меток"}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={styles.moneyBtn}
                      onClick={() =>
                        openDrawer({
                          kind: "bank_request",
                          title: "Запрос комплаенс-знакомства с поставщиком",
                          bankRequest: {
                            companyId: data.company_id,
                            kind: "manager",
                            product: "Подбор и аккредитив с проверенным контрагентом",
                            defaultMessage: `Прошу провести комплаенс-подтверждение и условия защищённых расчётов (аккредитив/гарантия) с альтернативным поставщиком ${alt.id} (${alt.region}) взамен уязвимого узла ${selected.id}.`,
                          },
                        })
                      }
                    >
                      Запросить
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ marginTop: "auto", display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--green)" }}>
                <CheckCircle2 size={15} /> Замена не требуется — расчёты в зелёной зоне
              </div>
            )}
          </>
        ) : (
          <div className="muted">Нет данных по контрагентам</div>
        )}
      </div>
    </div>
  );
};
