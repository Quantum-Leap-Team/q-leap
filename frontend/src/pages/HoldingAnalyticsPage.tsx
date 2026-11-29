import React, { useMemo, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { Button } from "../components/ui/Button";
import { useAppStore } from "../store/useAppStore";
import { usePortfolio, usePortfolioMatrix } from "../features/portfolio/usePortfolio";
import { IMPACT, plural, short, unent } from "../utils/format";
import styles from "./HoldingAnalyticsPage.module.css";

// Фирменная палитра Альфа-Бизнеса: градации красного и строгий графит (без радужных цветов)
const CHART_PALETTE = [
  "#EF3124", // Alfa Red
  "#B42318", // Deep Crimson
  "#F06A5D", // Warm Coral
  "#3F3F46", // Alfa Graphite
  "#F6A39B", // Soft Rose Red
  "#71717A", // Cool Slate
];

const COMPACT_RUB = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  notation: "compact",
  maximumFractionDigits: 1,
});

export const HoldingAnalyticsPage: React.FC = () => {
  const navigate = useNavigate();
  const me = useAppStore((s) => s.me);
  const role = useAppStore((s) => s.role);
  const storedPeriod = useAppStore((s) => s.period);
  const setPeriod = useAppStore((s) => s.setPeriod);
  const selectCompany = useAppStore((s) => s.selectCompany);

  const period = storedPeriod === "hour" ? "day" : storedPeriod;
  const companies = me?.companies ?? [];

  const [matrixMode, setMatrixMode] = useState<"factors" | "events">("factors");
  const [selectedCell, setSelectedCell] = useState<{ companyId: string; colId: string } | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const portfolioQuery = usePortfolio(period);
  const matrixQuery = usePortfolioMatrix(period, true);

  const pf = portfolioQuery.data;
  const matrix = matrixQuery.data;

  const assetStats = useMemo(() => {
    const statMap = new Map((pf?.companies ?? []).map((c) => [c.id, c]));
    const matMap = new Map((matrix?.companies ?? []).map((c) => [c.id, c]));

    const raw = companies.map((c, idx) => {
      const st = statMap.get(c.id);
      const mc = matMap.get(c.id);
      const rev = typeof c.revenue === "number" && c.revenue > 0 ? c.revenue : 0;
      return {
        id: c.id,
        label: c.demo_label || c.okved || c.id,
        rev,
        revFmt: rev > 0 ? COMPACT_RUB.format(rev) : mc?.revenue_fmt || "н/д",
        riskIndex: st?.risk.index ?? mc?.risk_index ?? 15,
        riskLevel: st?.risk.level ?? mc?.risk_level ?? "low",
        risksCount: st?.risks ?? mc?.risks_count ?? 0,
        atRiskRubM: mc?.total_at_risk_rub_m ?? 0,
        color: CHART_PALETTE[idx % CHART_PALETTE.length],
      };
    });

    raw.sort((a, b) => b.rev - a.rev || b.riskIndex - a.riskIndex);
    const totalRev = raw.reduce((acc, x) => acc + x.rev, 0);
    return {
      totalRev,
      items: raw.map((x) => ({
        ...x,
        sharePct: totalRev > 0 ? Math.round((x.rev / totalRev) * 1000) / 10 : Math.round(100 / Math.max(raw.length, 1)),
      })),
    };
  }, [companies, pf?.companies, matrix?.companies]);

  if (me && (role !== "owner" || companies.length <= 1)) {
    return <Navigate to="/radar" replace />;
  }

  const totalAtRiskM = useMemo(
    () => Math.round((matrix?.companies ?? []).reduce((s, c) => s + (c.total_at_risk_rub_m || 0), 0)),
    [matrix?.companies]
  );

  const hottestAsset = useMemo(() => {
    if (!assetStats.items.length) return null;
    return [...assetStats.items].sort((a, b) => b.riskIndex - a.riskIndex)[0];
  }, [assetStats.items]);

  const oppCount = useMemo(
    () => (pf?.items ?? []).filter((i) => i.impact === "opportunity").length,
    [pf?.items]
  );

  const goToCompany = (cid: string) => {
    selectCompany(cid);
    navigate("/radar");
  };

  const openInsight = (cid: string, eid: string) => {
    selectCompany(cid);
    navigate(`/event/${encodeURIComponent(eid)}`);
  };

  // Кольцевая диаграмма (SVG Donut)
  const R = 58;
  const CIRC = 2 * Math.PI * R;
  let cumulativePct = 0;

  // Столбцы матрицы
  const columns =
    matrixMode === "factors"
      ? (matrix?.factors ?? []).slice(0, 7).map((f) => ({ id: f.factor, short: f.short, title: f.label }))
      : (matrix?.events ?? []).slice(0, 6).map((e) => ({
          id: e.id,
          short: short(unent(e.title), 30),
          title: unent(e.title),
        }));

  const resolveCell = (cid: string, colId: string) => {
    if (!matrix) return null;
    if (matrixMode === "factors") {
      const cell = matrix.factor_cells?.[cid]?.[colId];
      if (!cell || !cell.total_events) return null;
      return {
        impact: cell.impact,
        rubM: cell.est_rub_m,
        why: cell.why,
        eventId: cell.top_event_id || null,
        eventTitle: cell.top_event_title || "",
      };
    }
    const cell = matrix.event_cells?.[cid]?.[colId];
    if (!cell) return null;
    const ev = matrix.events.find((e) => e.id === colId);
    return {
      impact: cell.impact,
      rubM: cell.est_rub_m,
      why: cell.why,
      eventId: colId,
      eventTitle: ev?.title || "",
    };
  };

  const activeDetail =
    selectedCell && resolveCell(selectedCell.companyId, selectedCell.colId)
      ? {
          company: assetStats.items.find((x) => x.id === selectedCell.companyId),
          col: columns.find((c) => c.id === selectedCell.colId),
          cell: resolveCell(selectedCell.companyId, selectedCell.colId)!,
        }
      : null;

  const topFactorsChart = useMemo(() => {
    return [...(matrix?.factors ?? [])]
      .sort((a, b) => b.total_at_risk_rub_m - a.total_at_risk_rub_m || b.events_count - a.events_count)
      .slice(0, 6);
  }, [matrix?.factors]);

  const maxFactorRub = Math.max(1, ...topFactorsChart.map((f) => f.total_at_risk_rub_m || 0));

  return (
    <div className={styles.page}>
      <div className={styles.topNav}>
        <Link to="/radar" className={styles.backLink}>
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Назад к Бизнес-радару холдинга</span>
        </Link>

        <div className="seg" role="group" aria-label="Период анализа">
          {(
            [
              ["day", "За сутки"],
              ["week", "За неделю"],
              ["month", "За месяц"],
            ] as const
          ).map(([p, lbl]) => (
            <button
              key={p}
              type="button"
              className={`seg__btn ${period === p ? "is-on" : ""}`}
              aria-pressed={period === p}
              onClick={() => setPeriod(p)}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      <header className={styles.heroHeader}>
        <div>
          <h1 className={styles.title}>Аналитика и матрица рисков холдинга</h1>
          <p className={styles.subtitle}>
            Распределение выручки, концентрация рисков по активам и сквозное давление внешних факторов на группу из{" "}
            {companies.length} {plural(companies.length, "компании", "компаний", "компаний")}.
          </p>
        </div>
      </header>

      {/* 1. ВЕРХНИЕ KPI СОБСТВЕННИКА */}
      <section className={styles.kpiGrid} aria-label="Ключевые показатели холдинга">
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Суммарная выручка юрлиц</span>
          <strong className={styles.kpiValue}>
            {assetStats.totalRev > 0 ? COMPACT_RUB.format(assetStats.totalRev) : "—"}
          </strong>
          <span className={styles.kpiSub}>
            {companies.length} {plural(companies.length, "актив", "актива", "активов")} в контуре управления
          </span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Чувствительность к факторам риска</span>
          <strong className={styles.kpiValue} style={{ color: totalAtRiskM > 0 ? "var(--red)" : undefined }}>
            {totalAtRiskM > 0 ? `до ${totalAtRiskM.toLocaleString("ru-RU")} млн ₽` : "Низкая"}
          </strong>
          <span className={styles.kpiSub}>Годовая расчётная экспозиция по профилям группы</span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Наиболее нагруженный актив</span>
          <strong className={styles.kpiValue}>
            {hottestAsset ? short(hottestAsset.label, 20) : "—"}
          </strong>
          <span className={styles.kpiSub}>
            {hottestAsset ? `Индекс риска ${hottestAsset.riskIndex} из 100` : "Нет активных угроз"}
          </span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Картина сигналов за период</span>
          <strong className={styles.kpiValue}>
            {pf?.risk_count ?? 0} {plural(pf?.risk_count ?? 0, "риск", "риска", "рисков")}, {oppCount}{" "}
            {plural(oppCount, "выгода", "выгоды", "выгод")}
          </strong>
          <span className={styles.kpiSub}>
            Сквозных событий на 2+ компании: {pf?.multi ?? 0}
          </span>
        </div>
      </section>

      {/* 2. ДВА КРУПНЫХ ГРАФИКА ДЛЯ СОБСТВЕННИКА */}
      <section className={styles.chartsGrid}>
        {/* ГРАФИК А: СТРУКТУРА ВЫРУЧКИ ХОЛДИНГА (DONUT + BARS) */}
        <div className={styles.chartPanel}>
          <div className={styles.panelHead}>
            <div>
              <h2 className={styles.panelTitle}>Структура выручки и нагрузка по активам</h2>
              <p className={styles.panelSub}>
                Вклад каждого юрлица в оборот группы и текущая температура риска (клик — переход в радар компании)
              </p>
            </div>
          </div>

          <div className={styles.donutLayout}>
            <svg width="156" height="156" viewBox="0 0 156 156" role="img" aria-label="Доли выручки холдинга">
              <circle cx="78" cy="78" r={R} fill="none" stroke="var(--fill)" strokeWidth="18" />
              {assetStats.items.map((item) => {
                const frac = Math.max(0.015, item.sharePct / 100);
                const dash = frac * CIRC;
                const offset = -cumulativePct * CIRC;
                cumulativePct += frac;
                const isHov = hoveredId === item.id;
                return (
                  <circle
                    key={item.id}
                    cx="78"
                    cy="78"
                    r={R}
                    fill="none"
                    stroke={item.color}
                    strokeWidth={isHov ? 21 : 18}
                    strokeDasharray={`${dash} ${CIRC - dash}`}
                    strokeDashoffset={offset}
                    transform="rotate(-90 78 78)"
                    style={{ transition: "stroke-width 0.15s ease", cursor: "pointer" }}
                    onMouseEnter={() => setHoveredId(item.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    onClick={() => goToCompany(item.id)}
                  />
                );
              })}
              <text x="78" y="73" textAnchor="middle" fontSize="10.5" fill="var(--ink-3)" fontWeight={600}>
                Группа
              </text>
              <text x="78" y="90" textAnchor="middle" fontSize="13.5" fill="var(--ink)" fontWeight={800}>
                {assetStats.totalRev > 0 ? COMPACT_RUB.format(assetStats.totalRev) : `${companies.length} юрлиц`}
              </text>
            </svg>

            <div className={styles.assetBars}>
              {assetStats.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={styles.assetRow}
                  onMouseEnter={() => setHoveredId(item.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => goToCompany(item.id)}
                >
                  <div className={styles.assetRowTop}>
                    <span className={styles.assetName}>
                      <i className={styles.colorSwatch} style={{ background: item.color }} />
                      <span>{item.label}</span>
                    </span>
                    <span className={styles.assetMeta}>
                      <strong>{item.revFmt}</strong> ({item.sharePct}%, риск {item.riskIndex})
                    </span>
                  </div>
                  <div className={styles.barTrack}>
                    <div
                      className={styles.barFill}
                      style={{ width: `${Math.max(4, item.sharePct)}%`, background: item.color }}
                    />
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ГРАФИК Б: КВАДРАНТ «МАСШТАБ АКТИВА × ИНДЕКС РИСКА» */}
        <div className={styles.chartPanel}>
          <div className={styles.panelHead}>
            <div>
              <h2 className={styles.panelTitle}>Карта контроля капитала: Масштаб × Риск</h2>
              <p className={styles.panelSub}>
                Правый верхний сектор — крупные активы с повышенным внешним давлением, требующие внимания в первую очередь
              </p>
            </div>
          </div>

          {(() => {
            const xLeft = 58;
            const xRight = 442;
            const yTop = 36;
            const yBot = 210;
            const plotW = xRight - xLeft;
            const plotH = yBot - yTop;

            const maxRiskRaw = Math.max(20, ...assetStats.items.map((a) => a.riskIndex));
            const xDomainMax = maxRiskRaw <= 45 ? 60 : 100;
            const midRisk = Math.round(xDomainMax * 0.55);
            const midX = xLeft + (midRisk / xDomainMax) * plotW;
            const midY = yTop + plotH * 0.5;
            const maxShare = Math.max(25, ...assetStats.items.map((a) => a.sharePct));

            // Исходные координаты кругов
            const plotted = assetStats.items
              .map((item) => {
                const r = Math.max(6, Math.min(12.5, 5.5 + item.sharePct * 0.16));
                const rawX = xLeft + 16 + (Math.min(xDomainMax, Math.max(2, item.riskIndex)) / xDomainMax) * (plotW - 32);
                const rawY = yBot - 16 - (item.sharePct / maxShare) * (plotH - 38);
                return { item, r, x: rawX, y: rawY, labelY: rawY };
              })
              .sort((a, b) => a.y - b.y);

            // Разводим близкие по вертикали точки и подписи, чтобы никогда не налезали друг на друга
            const minGap = 23;
            for (let pass = 0; pass < 4; pass++) {
              for (let i = 1; i < plotted.length; i++) {
                const prev = plotted[i - 1];
                const curr = plotted[i];
                if (Math.abs(curr.x - prev.x) < 135 && curr.y - prev.y < minGap) {
                  const push = (minGap - (curr.y - prev.y)) / 2;
                  prev.y = Math.max(yTop + prev.r + 8, prev.y - push);
                  curr.y = Math.min(yBot - curr.r - 6, curr.y + push);
                }
              }
            }

            return (
              <svg viewBox="0 0 464 244" className={styles.scatterSvg} role="img" aria-label="Квадрант Масштаб и Риск">
                {/* Правый верхний квадрант приоритетного контроля */}
                <rect
                  x={midX}
                  y={yTop}
                  width={xRight - midX}
                  height={midY - yTop}
                  rx="8"
                  fill="rgba(239, 49, 36, 0.045)"
                  stroke="rgba(239, 49, 36, 0.14)"
                  strokeWidth="1"
                />
                <text x={xRight} y={yTop - 10} textAnchor="end" fontSize="9" fontWeight={600} fill="#B42318">
                  Зона приоритетного внимания
                </text>

                {/* Сетка и оси */}
                <line x1={xLeft} y1={yTop} x2={xLeft} y2={yBot} stroke="var(--line-strong)" strokeWidth="1" />
                <line x1={xLeft} y1={yBot} x2={xRight} y2={yBot} stroke="var(--line-strong)" strokeWidth="1" />
                <line x1={midX} y1={yTop} x2={midX} y2={yBot} stroke="var(--line)" strokeDasharray="4 4" />
                <line x1={xLeft} y1={midY} x2={xRight} y2={midY} stroke="var(--line)" strokeDasharray="4 4" />

                {/* Шкала X */}
                <text x={xLeft} y={yBot + 18} fontSize="10" fill="var(--ink-3)">
                  Риск 0 (низкий)
                </text>
                <text x={midX} y={yBot + 18} textAnchor="middle" fontSize="10" fill="var(--ink-3)">
                  {midRisk}
                </text>
                <text x={xRight} y={yBot + 18} textAnchor="end" fontSize="10" fill="var(--ink-3)">
                  Индекс риска {xDomainMax} →
                </text>
                <text
                  x="16"
                  y={(yTop + yBot) / 2}
                  fontSize="10"
                  fill="var(--ink-3)"
                  transform={`rotate(-90 16 ${(yTop + yBot) / 2})`}
                  textAnchor="middle"
                >
                  Доля в выручке группы ↑
                </text>

                {/* Точки активов с подписями сбоку (без пересечения оси Y и друг друга) */}
                {plotted.map(({ item, r, x, y }) => {
                  const placeLeft = x > xRight - 130;
                  const textX = placeLeft ? x - r - 7 : x + r + 7;
                  return (
                    <g
                      key={item.id}
                      style={{ cursor: "pointer" }}
                      onClick={() => goToCompany(item.id)}
                      onMouseEnter={() => setHoveredId(item.id)}
                      onMouseLeave={() => setHoveredId(null)}
                    >
                      <circle
                        cx={x}
                        cy={y}
                        r={r}
                        fill={item.color}
                        fillOpacity={hoveredId === item.id ? 0.96 : 0.85}
                        stroke="var(--surface)"
                        strokeWidth="2"
                      />
                      <text
                        x={textX}
                        y={y + 3}
                        textAnchor={placeLeft ? "end" : "start"}
                        fontSize="9.5"
                        fontWeight={600}
                        fill="var(--ink-2)"
                        style={{
                          paintOrder: "stroke",
                          stroke: "var(--surface)",
                          strokeWidth: 3.5,
                          strokeLinejoin: "round",
                        }}
                      >
                        {short(item.label, 19)} ({Math.round(item.sharePct)}%)
                      </text>
                    </g>
                  );
                })}
              </svg>
            );
          })()}
        </div>
      </section>

      {/* 3. РЕЙТИНГ ДАВЛЕНИЯ ВНЕШНИХ ФАКТОРОВ НА ХОЛДИНГ */}
      {topFactorsChart.length > 0 && (
        <section className={styles.chartPanel} aria-label="Рейтинг факторов давления">
          <div className={styles.panelHead}>
            <div>
              <h2 className={styles.panelTitle}>Какие макрофакторы сильнее всего давят на деньги группы</h2>
              <p className={styles.panelSub}>
                Ранжирование внешних драйверов по суммарной чувствительности всех компаний холдинга
              </p>
            </div>
          </div>

          <div className={styles.factorList}>
            {topFactorsChart.map((f) => {
              const widthPct =
                f.total_at_risk_rub_m > 0
                  ? Math.max(8, Math.round((f.total_at_risk_rub_m / maxFactorRub) * 100))
                  : Math.min(60, f.events_count * 15);
              return (
                <div key={f.factor} className={styles.factorItem}>
                  <div className={styles.factorTop}>
                    <span className={styles.factorName}>{f.label}</span>
                    <span className={styles.factorVal}>
                      {f.total_at_risk_rub_m > 0
                        ? `до ${f.total_at_risk_rub_m.toLocaleString("ru-RU")} млн ₽/год`
                        : `${f.events_count} ${plural(f.events_count, "сигнал", "сигнала", "сигналов")}`}
                    </span>
                  </div>
                  <div className={styles.barTrack}>
                    <div
                      className={styles.barFill}
                      style={{
                        width: `${widthPct}%`,
                        background: f.total_at_risk_rub_m > 0 ? "var(--red)" : "var(--ink-3)",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. ТЕПЛОВАЯ МАТРИЦА ПЕРЕСЕЧЕНИЯ УГРОЗ И ВОЗМОЖНОСТЕЙ ХОЛДИНГА */}
      <section className={styles.chartPanel} aria-label="Матрица рисков холдинга">
        <div className={styles.panelHead}>
          <div>
            <h2 className={styles.panelTitle}>Матрица пересечения: Активы холдинга × Факторы и события</h2>
            <p className={styles.panelSub}>
              Нажмите на любую ячейку, чтобы увидеть причину влияния на конкретное юрлицо и перейти к полному разбору
            </p>
          </div>

          <div className="seg" role="group" aria-label="Режим матрицы">
            {(
              [
                ["factors", "По макрофакторам"],
                ["events", "По главным событиям"],
              ] as const
            ).map(([m, lbl]) => (
              <button
                key={m}
                type="button"
                className={`seg__btn ${matrixMode === m ? "is-on" : ""}`}
                aria-pressed={matrixMode === m}
                onClick={() => {
                  setMatrixMode(m);
                  setSelectedCell(null);
                }}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {columns.length > 0 ? (
          <div className={styles.matrixScroll}>
            <table className={styles.matrixTable}>
              <thead>
                <tr>
                  <th scope="col">Актив группы</th>
                  {columns.map((col) => (
                    <th key={col.id} scope="col" title={col.title}>
                      {col.short}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {assetStats.items.map((comp) => (
                  <tr key={comp.id}>
                    <th scope="row">
                      <button
                        type="button"
                        className={styles.compCellBtn}
                        onClick={() => goToCompany(comp.id)}
                      >
                        <strong>{comp.label}</strong>
                        <span className={styles.compCellSub}>
                          {comp.revFmt}, индекс риска {comp.riskIndex}
                        </span>
                      </button>
                    </th>
                    {columns.map((col) => {
                      const cell = resolveCell(comp.id, col.id);
                      const isSel =
                        selectedCell?.companyId === comp.id && selectedCell?.colId === col.id;
                      if (!cell) {
                        return (
                          <td key={col.id}>
                            <span className={styles.heatEmpty}>—</span>
                          </td>
                        );
                      }
                      const toneCls =
                        cell.impact === "risk"
                          ? styles.heatRisk
                          : cell.impact === "opportunity"
                          ? styles.heatOpp
                          : cell.impact === "mixed"
                          ? styles.heatMixed
                          : styles.heatWatch;
                      const statusLabel =
                        cell.impact === "mixed"
                          ? "Смешанно"
                          : IMPACT[cell.impact] || "Наблюдение";

                      return (
                        <td key={col.id}>
                          <button
                            type="button"
                            className={`${styles.heatCell} ${toneCls} ${
                              isSel ? styles.heatCellActive : ""
                            }`}
                            onClick={() =>
                              setSelectedCell(
                                isSel ? null : { companyId: comp.id, colId: col.id }
                              )
                            }
                          >
                            <span>{statusLabel}</span>
                            {cell.rubM > 0 && (
                              <span style={{ fontSize: 10.5, opacity: 0.88 }}>
                                до {cell.rubM.toLocaleString("ru-RU")} млн ₽
                              </span>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="muted">Загружаю матрицу сигналов по группе…</div>
        )}

        {activeDetail && (
          <div className={styles.detailDrawer}>
            <div style={{ flex: 1, minWidth: 240 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: "var(--ink)" }}>
                {activeDetail.company?.label}: {activeDetail.col?.title}
              </div>
              <div style={{ fontSize: 13, color: "var(--ink-2)", marginTop: 4, lineHeight: 1.45 }}>
                {activeDetail.cell.why
                  ? unent(activeDetail.cell.why)
                  : "Влияние определено по отраслевому и продуктовому профилю компании."}
              </div>
            </div>
            {activeDetail.cell.eventId && (
              <Button
                compact
                type="button"
                onClick={() =>
                  openInsight(activeDetail.company!.id, activeDetail.cell.eventId!)
                }
              >
                <span>Открыть разбор</span>
                <ArrowUpRight size={14} aria-hidden="true" />
              </Button>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
