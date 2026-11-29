import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Compass, Network, Sliders, ChevronDown, ChevronUp, Award } from "lucide-react";
import { api } from "../../api/client";
import { Radar360AndDuel, type Radar360Data } from "./Radar360AndDuel";
import { BusinessNetworkMap, type BusinessNetworkData } from "./BusinessNetworkMap";
import { ProfitImpactCalculator } from "./ProfitImpactCalculator";
import styles from "./ExecutiveHub.module.css";

type TabKey = "radar360" | "network" | "simulator";

export const ExecutiveHub: React.FC<{
  companyId: string;
  role: string;
  period: string;
  demo: boolean;
}> = ({ companyId, role, period, demo }) => {
  const [tab, setTab] = useState<TabKey>("radar360");
  const [collapsed, setCollapsed] = useState(false);

  const radarQuery = useQuery({
    queryKey: ["radar360", companyId, role, period, demo],
    queryFn: () =>
      api<Radar360Data>(
        `/api/v2/companies/${encodeURIComponent(companyId)}/radar360?period=${period}&role=${role}&demo=${demo}`
      ),
    enabled: Boolean(companyId),
    staleTime: 45_000,
  });

  const netQuery = useQuery({
    queryKey: ["network-radar", companyId, role, demo],
    queryFn: () =>
      api<BusinessNetworkData>(
        `/api/v2/companies/${encodeURIComponent(companyId)}/network-radar?period=week&role=${role}&demo=${demo}`
      ),
    enabled: Boolean(companyId),
    staleTime: 60_000,
  });

  if (!companyId) return null;

  const riskFmt =
    netQuery.data && netQuery.data.summary.cash_flow_at_risk_rub > 0
      ? netQuery.data.summary.cash_flow_at_risk_fmt
      : null;

  const winPct = radarQuery.data?.duel.win_percentile;

  return (
    <section className={styles.hub} aria-label="Наглядная аналитика бизнеса">
      <div className={styles.hubHead}>
        <div className={styles.tabs} role="tablist" aria-label="Режимы наглядного радара">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "radar360" && !collapsed}
            className={`${styles.tab} ${tab === "radar360" && !collapsed ? styles.tabActive : ""}`}
            onClick={() => {
              setTab("radar360");
              setCollapsed(false);
            }}
          >
            <Compass size={16} />
            <span>Локатор 360° и Конкуренты</span>
            {winPct && winPct >= 55 && <span className={styles.tabBadgeWin}>Топ {100 - winPct}%</span>}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === "network" && !collapsed}
            className={`${styles.tab} ${tab === "network" && !collapsed ? styles.tabActive : ""}`}
            onClick={() => {
              setTab("network");
              setCollapsed(false);
            }}
          >
            <Network size={16} />
            <span>Карта связей бизнеса</span>
            {riskFmt && <span className={styles.tabBadgeRisk}>риск {riskFmt}</span>}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === "simulator" && !collapsed}
            className={`${styles.tab} ${tab === "simulator" && !collapsed ? styles.tabActive : ""}`}
            onClick={() => {
              setTab("simulator");
              setCollapsed(false);
            }}
          >
            <Sliders size={16} />
            <span>Калькулятор прибыли «Что если»</span>
          </button>
        </div>

        <button
          type="button"
          className={styles.collapseBtn}
          onClick={() => setCollapsed((v) => !v)}
        >
          {collapsed ? (
            <>
              Развернуть пульт <ChevronDown size={14} />
            </>
          ) : (
            <>
              Свернуть <ChevronUp size={14} />
            </>
          )}
        </button>
      </div>

      {!collapsed && (
        <div className={styles.hubBody}>
          {tab === "radar360" &&
            (radarQuery.data ? (
              <Radar360AndDuel data={radarQuery.data} />
            ) : (
              <div className="muted small">Строю локатор 360° и отраслевое сравнение…</div>
            ))}

          {tab === "network" &&
            (netQuery.data ? (
              <BusinessNetworkMap data={netQuery.data} />
            ) : (
              <div className="muted small">Загружаю граф расчётов с поставщиками и покупателями…</div>
            ))}

          {tab === "simulator" && <ProfitImpactCalculator companyId={companyId} />}
        </div>
      )}
    </section>
  );
};

export const InsightExecutiveStrip: React.FC<{
  companyId: string;
  eventId: string;
  role: string;
  demo: boolean;
}> = ({ companyId, eventId, role, demo }) => {
  const [simOpen, setSimOpen] = useState(false);

  const radarQuery = useQuery({
    queryKey: ["radar360-event", companyId, eventId, role, demo],
    queryFn: () =>
      api<Radar360Data>(
        `/api/v2/companies/${encodeURIComponent(companyId)}/radar360?period=month&role=${role}&demo=${demo}&event_id=${encodeURIComponent(eventId)}`
      ),
    enabled: Boolean(companyId && eventId),
    staleTime: 60_000,
  });

  const evDuel = radarQuery.data?.duel.event_duel;

  return (
    <div style={{ margin: "14px 0 18px", display: "flex", flexDirection: "column", gap: 12 }}>
      <div
        className={`${styles.eventVerdict} ${
          evDuel?.verdict === "advantage"
            ? styles.verdictAdv
            : evDuel?.verdict === "vulnerable"
            ? styles.verdictVuln
            : styles.verdictParity
        }`}
        style={{ alignItems: "center", flexWrap: "wrap" }}
      >
        <div style={{ flex: 1, minWidth: 240 }}>
          <div className={styles.sectionEyebrow} style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <Award size={13} /> Дуэль с отраслью ({radarQuery.data?.peer_count.toLocaleString("ru-RU") || "…"} компаний Альфа-Бизнеса)
          </div>
          <div className={styles.verdictHead} style={{ marginTop: 3 }}>
            {evDuel ? evDuel.headline : "Сравниваю влияние новости на вас и конкурентов…"}
          </div>
          {evDuel && <div className={styles.verdictSub}>{evDuel.explanation}</div>}
        </div>

        <button
          type="button"
          className={styles.primaryBtn}
          onClick={() => setSimOpen((v) => !v)}
        >
          <Sliders size={14} />
          {simOpen ? "Скрыть калькулятор" : "Посчитать удар в рублях"}
        </button>
      </div>

      {simOpen && (
        <div className={styles.hub} style={{ margin: 0 }}>
          <div className={styles.hubBody}>
            <ProfitImpactCalculator companyId={companyId} eventId={eventId} />
          </div>
        </div>
      )}
    </div>
  );
};
