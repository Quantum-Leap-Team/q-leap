import React, { useEffect, useState } from "react";
import { Shield, CheckSquare } from "lucide-react";
import { api } from "../../api/client";
import { fetchTasksAndRequests } from "../../api/tasks";
import { useAppStore } from "../../store/useAppStore";
import styles from "./ExecutiveHub.module.css";

interface SimResponse {
  company_id: string;
  basis: string;
  inputs: {
    key_rate_bp: number;
    fx_pct: number;
    logistics_pct: number;
    demand_pct: number;
  };
  baseline: {
    quarterly_revenue_fmt: string;
    quarterly_costs_fmt: string;
    base_surplus_rub: number;
    base_surplus_fmt: string;
  };
  channels: Array<{
    key: string;
    label: string;
    delta_rub: number;
    delta_fmt: string;
    sign: number;
  }>;
  result: {
    net_quarterly_delta_rub: number;
    net_quarterly_delta_fmt: string;
    stressed_surplus_fmt: string;
    safety_cushion_pct: number;
    status: string;
    status_label: string;
    recommended_product: string;
    recommended_task: string;
  };
  presets: Array<{
    key: string;
    label: string;
    subtitle: string;
    key_rate_bp: number;
    fx_pct: number;
    logistics_pct: number;
    demand_pct: number;
  }>;
}

export const ProfitImpactCalculator: React.FC<{
  companyId: string;
  eventId?: string | null;
}> = ({ companyId, eventId }) => {
  const openDrawer = useAppStore((s) => s.openDrawer);
  const showToast = useAppStore((s) => s.showToast);
  const setTasksAndRequests = useAppStore((s) => s.setTasksAndRequests);

  const [keyRateBp, setKeyRateBp] = useState(100);
  const [fxPct, setFxPct] = useState(6);
  const [logisticsPct, setLogisticsPct] = useState(7);
  const [demandPct, setDemandPct] = useState(-2);
  const [activePreset, setActivePreset] = useState<string>(eventId ? "from_event" : "cmi_base");
  const [sim, setSim] = useState<SimResponse | null>(null);
  const [savingTask, setSavingTask] = useState(false);

  // При первом открытии из конкретной новости подставляем её шок
  useEffect(() => {
    let cancelled = false;
    api<SimResponse>(`/api/v2/companies/${encodeURIComponent(companyId)}/simulate`, {
      method: "POST",
      body: {
        key_rate_bp: keyRateBp,
        fx_pct: fxPct,
        logistics_pct: logisticsPct,
        demand_pct: demandPct,
        event_id: eventId || null,
        use_event_preset: Boolean(eventId),
      },
    })
      .then((res) => {
        if (cancelled) return;
        setSim(res);
        if (eventId) {
          setKeyRateBp(res.inputs.key_rate_bp);
          setFxPct(res.inputs.fx_pct);
          setLogisticsPct(res.inputs.logistics_pct);
          setDemandPct(res.inputs.demand_pct);
          setActivePreset("from_event");
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, eventId]);

  // Мгновенный пересчёт при движении ползунков (debounce 70 мс)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      api<SimResponse>(`/api/v2/companies/${encodeURIComponent(companyId)}/simulate`, {
        method: "POST",
        body: {
          key_rate_bp: keyRateBp,
          fx_pct: fxPct,
          logistics_pct: logisticsPct,
          demand_pct: demandPct,
          event_id: eventId || null,
          use_event_preset: false,
        },
      })
        .then((res) => setSim(res))
        .catch(() => {});
    }, 70);
    return () => window.clearTimeout(timer);
  }, [companyId, keyRateBp, fxPct, logisticsPct, demandPct, eventId]);

  const applyPreset = (p: SimResponse["presets"][number]) => {
    setActivePreset(p.key);
    setKeyRateBp(p.key_rate_bp);
    setFxPct(p.fx_pct);
    setLogisticsPct(p.logistics_pct);
    setDemandPct(p.demand_pct);
  };

  const handleCreateTask = async () => {
    if (!sim || savingTask) return;
    setSavingTask(true);
    try {
      await api("/api/v2/tasks", {
        method: "POST",
        body: {
          company_id: companyId,
          text: `${sim.result.recommended_task} (стресс-тест: ${sim.result.net_quarterly_delta_fmt}/кв.)`,
          owner: "Финансовый директор",
          priority: "high",
          event_id: eventId || null,
        },
      });
      const { tasks, requests } = await fetchTasksAndRequests();
      setTasksAndRequests(tasks, requests);
      showToast("Защитное поручение добавлено в «Мои действия»", false, {
        label: "Открыть",
        href: "#/actions",
      });
    } catch (e) {
      showToast(`Ошибка создания задачи: ${(e as Error).message}`, true);
    } finally {
      setSavingTask(false);
    }
  };

  const maxAbsChannel = Math.max(
    1,
    ...(sim?.channels.map((c) => Math.abs(c.delta_rub)) || [1])
  );

  const fmtSigned = (n: number, suffix: string) => `${n > 0 ? "+" : ""}${n}${suffix}`;

  return (
    <div className={styles.simLayout}>
      {/* ЛЕВАЯ ЧАСТЬ: ПОЛЗУНКИ И ПРЕСЕТЫ ЦМИ */}
      <div className={styles.simControls}>
        <div>
          <div className={styles.sectionEyebrow}>Готовые сценарии в 1 клик</div>
          <div className={styles.presetRow} style={{ marginTop: 6 }}>
            {(sim?.presets || []).map((p) => (
              <button
                key={p.key}
                type="button"
                className={`${styles.presetPill} ${activePreset === p.key ? styles.presetPillActive : ""}`}
                onClick={() => applyPreset(p)}
                title={p.subtitle}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.sliderGroup}>
          <div className={styles.sliderLabelRow}>
            <span>Ключевая ставка Банка России</span>
            <span className={styles.sliderVal}>
              {fmtSigned(Number((keyRateBp / 100).toFixed(1)), " п.п.")}
            </span>
          </div>
          <input
            type="range"
            min={-400}
            max={600}
            step={50}
            value={keyRateBp}
            onChange={(e) => {
              setActivePreset("custom");
              setKeyRateBp(Number(e.target.value));
            }}
            className={styles.rangeInput}
          />
        </div>

        <div className={styles.sliderGroup}>
          <div className={styles.sliderLabelRow}>
            <span>Курс валют и стоимость импорта (CNY / USD)</span>
            <span className={styles.sliderVal}>{fmtSigned(fxPct, "%")}</span>
          </div>
          <input
            type="range"
            min={-15}
            max={35}
            step={1}
            value={fxPct}
            onChange={(e) => {
              setActivePreset("custom");
              setFxPct(Number(e.target.value));
            }}
            className={styles.rangeInput}
          />
        </div>

        <div className={styles.sliderGroup}>
          <div className={styles.sliderLabelRow}>
            <span>Тарифы логистики, топлива и сырья</span>
            <span className={styles.sliderVal}>{fmtSigned(logisticsPct, "%")}</span>
          </div>
          <input
            type="range"
            min={-10}
            max={35}
            step={1}
            value={logisticsPct}
            onChange={(e) => {
              setActivePreset("custom");
              setLogisticsPct(Number(e.target.value));
            }}
            className={styles.rangeInput}
          />
        </div>

        <div className={styles.sliderGroup}>
          <div className={styles.sliderLabelRow}>
            <span>Изменение спроса покупателей в отрасли</span>
            <span className={styles.sliderVal}>{fmtSigned(demandPct, "%")}</span>
          </div>
          <input
            type="range"
            min={-20}
            max={20}
            step={1}
            value={demandPct}
            onChange={(e) => {
              setActivePreset("custom");
              setDemandPct(Number(e.target.value));
            }}
            className={styles.rangeInput}
          />
        </div>
      </div>

      {/* ПРАВАЯ ЧАСТЬ: ЖИВЫЕ СТОЛБИКИ ПРИБЫЛИ В РУБЛЯХ */}
      <div className={styles.simResultCard}>
        {sim ? (
          <>
            <div>
              <div className={styles.sectionEyebrow}>
                Квартальный эффект на денежный поток (база притока ~{sim.baseline.quarterly_revenue_fmt}/кв.)
              </div>
              <div
                className={`${styles.bigDelta} ${
                  sim.result.net_quarterly_delta_rub >= 0 ? styles.deltaPos : styles.deltaNeg
                }`}
                style={{ marginTop: 4 }}
              >
                {sim.result.net_quarterly_delta_fmt}{" "}
                <span style={{ fontSize: 15, fontWeight: 600, color: "var(--ink-2)" }}>за квартал</span>
              </div>
              <div style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-2)", marginTop: 4 }}>
                {sim.result.status_label} · Остаток потока: {sim.result.stressed_surplus_fmt}
              </div>
            </div>

            <div className={styles.channelBars}>
              {sim.channels.map((ch) => {
                const pct = Math.max(4, Math.round((Math.abs(ch.delta_rub) / maxAbsChannel) * 100));
                const pos = ch.delta_rub >= 0;
                return (
                  <div key={ch.key} className={styles.channelRow}>
                    <div className={styles.channelTop}>
                      <span>{ch.label}</span>
                      <strong style={{ color: pos ? "var(--green)" : "var(--red)" }}>
                        {ch.delta_rub === 0 ? "0 ₽" : `${pos ? "+" : "−"}${ch.delta_fmt}`}
                      </strong>
                    </div>
                    <div className={styles.channelBarBg}>
                      <div
                        className={styles.channelBarFill}
                        style={{
                          width: `${pct}%`,
                          background: pos ? "var(--green)" : "var(--red)",
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className={styles.protectionBox}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <div className={styles.sectionEyebrow}>Рекомендуемый инструмент защиты</div>
                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)", marginTop: 2 }}>
                  {sim.result.recommended_product}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={styles.moneyBtn}
                  disabled={savingTask}
                  onClick={handleCreateTask}
                >
                  <CheckSquare size={13} style={{ verticalAlign: "middle", marginRight: 4 }} />
                  В Мои действия
                </button>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={() =>
                    openDrawer({
                      kind: "bank_request",
                      title: "Защита денежного потока по стресс-тесту",
                      bankRequest: {
                        companyId,
                        kind: "manager",
                        product: sim.result.recommended_product,
                        eventId: eventId || undefined,
                        defaultMessage: `По итогам стресс-теста денежного потока (${sim.result.net_quarterly_delta_fmt}/кв. при ставке ${fmtSigned(Number((keyRateBp / 100).toFixed(1)), " п.п.")}, валюте ${fmtSigned(fxPct, "%")}) прошу рассчитать условия продукта «${sim.result.recommended_product}».`,
                      },
                    })
                  }
                >
                  <Shield size={14} /> Защитить в Альфа-Банке
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="muted">Расчёт финансовой модели…</div>
        )}
      </div>
    </div>
  );
};
