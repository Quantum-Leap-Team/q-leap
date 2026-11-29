import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowUpRight, Award, Sparkles } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import styles from "./ExecutiveHub.module.css";

export interface RadarBlip {
  event_id: string;
  title: string;
  domain: string;
  domain_label: string;
  factor_label: string;
  impact: string;
  relevance: number;
  angle_deg: number;
  radius_pct: number;
  ring: "now" | "soon" | "horizon";
  est_exposure_fmt: string;
}

export interface Radar360Data {
  company_id: string;
  section_name: string;
  peer_count: number;
  sectors: Array<{
    code: string;
    label: string;
    start_deg: number;
    risk_count: number;
    opp_count: number;
    max_rel: number;
  }>;
  blips: RadarBlip[];
  duel: {
    win_percentile: number;
    summary_badge: string;
    axes: Array<{ key: string; label: string; you: number; peers: number }>;
    event_duel: {
      event_id: string;
      event_title: string;
      verdict: "advantage" | "vulnerable" | "parity";
      peer_pain_pct: number;
      headline: string;
      explanation: string;
    } | null;
  };
  money_on_table: Array<{
    kind: string;
    event_id: string | null;
    title: string;
    potential_fmt: string;
    match_pct: number;
    checks: string[];
    cta: string;
  }>;
}

function polarToXY(cx: number, cy: number, r: number, deg: number) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

export const Radar360AndDuel: React.FC<{ data: Radar360Data }> = ({ data }) => {
  const navigate = useNavigate();
  const openDrawer = useAppStore((s) => s.openDrawer);
  const [selectedBlip, setSelectedBlip] = useState<RadarBlip | null>(data.blips[0] || null);

  const activeBlip = selectedBlip && data.blips.some((b) => b.event_id === selectedBlip.event_id)
    ? selectedBlip
    : data.blips[0] || null;

  const cx = 165;
  const cy = 165;
  const maxR = 122;

  const evDuel = data.duel.event_duel;

  return (
    <div className={styles.radarGrid}>
      {/* ЛЕВАЯ КОЛОНКА: НАСТОЯЩИЙ КРУГОВОЙ РАДАР 360° */}
      <div className={styles.radarCard}>
        <div className={styles.radarTitleRow}>
          <span className={styles.sectionEyebrow}>Локатор сигналов 360°</span>
          <div className={styles.radarLegend}>
            <span>
              <i className={styles.legendDot} style={{ background: "var(--red)" }} />
              Риск
            </span>
            <span>
              <i className={styles.legendDot} style={{ background: "var(--green)" }} />
              Выгода
            </span>
          </div>
        </div>

        <svg viewBox="0 0 330 330" className={styles.radarSvg} role="img" aria-label="Круговой бизнес-радар">
          {/* Концентрические кольца горизонта */}
          <circle cx={cx} cy={cy} r={maxR} fill="var(--surface)" stroke="var(--line)" strokeWidth="1.2" />
          <circle cx={cx} cy={cy} r={maxR * 0.68} fill="none" stroke="var(--line)" strokeDasharray="3 3" />
          <circle cx={cx} cy={cy} r={maxR * 0.38} fill="rgba(239,49,36,0.04)" stroke="var(--line-strong)" />

          {/* Подписи колец */}
          <text x={cx + 4} y={cy - maxR * 0.38 + 11} fontSize="8.5" fill="var(--ink-3)" fontWeight={600}>
            сейчас
          </text>
          <text x={cx + 4} y={cy - maxR * 0.68 + 11} fontSize="8.5" fill="var(--ink-3)">
            недели
          </text>

          {/* 5 лучей секторов и подписи по периметру */}
          {data.sectors.map((sec) => {
            const edge = polarToXY(cx, cy, maxR, sec.start_deg);
            const labelPos = polarToXY(cx, cy, maxR + 22, sec.start_deg + 36);
            return (
              <g key={sec.code}>
                <line x1={cx} y1={cy} x2={edge.x} y2={edge.y} stroke="var(--line)" strokeWidth="1" />
                <text
                  x={labelPos.x}
                  y={labelPos.y}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize="9.5"
                  fontWeight={700}
                  fill="var(--ink-2)"
                >
                  {sec.label}
                </text>
              </g>
            );
          })}

          {/* Центр = Ваша компания */}
          <circle cx={cx} cy={cy} r={8} fill="var(--ink)" />
          <circle cx={cx} cy={cy} r={3.5} fill="#fff" />

          {/* Живые точки событий */}
          {data.blips.map((b) => {
            const r = (b.radius_pct / 100) * maxR;
            const pt = polarToXY(cx, cy, r, b.angle_deg);
            const isRisk = b.impact === "risk" || b.impact === "mixed";
            const isOpp = b.impact === "opportunity";
            const color = isRisk ? "var(--red)" : isOpp ? "var(--green)" : "var(--amber)";
            const isSelected = activeBlip?.event_id === b.event_id;
            return (
              <g
                key={b.event_id}
                className={styles.blipGroup}
                onMouseEnter={() => setSelectedBlip(b)}
                onClick={() => navigate(`/event/${b.event_id}`)}
              >
                {(isRisk || isOpp) && b.relevance >= 55 && (
                  <circle cx={pt.x} cy={pt.y} r={8} fill={color} className={styles.blipPulse} />
                )}
                {isSelected && (
                  <circle cx={pt.x} cy={pt.y} r={9.5} fill="none" stroke="var(--ink)" strokeWidth="1.8" />
                )}
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={b.relevance >= 65 ? 6 : 4.8}
                  fill={color}
                  stroke="#fff"
                  strokeWidth="1.5"
                />
              </g>
            );
          })}
        </svg>

        {activeBlip ? (
          <div className={styles.blipPreview}>
            <div className={styles.blipPreviewText}>
              <div className={styles.blipPreviewTitle}>{activeBlip.title}</div>
              <div className={styles.blipPreviewMeta}>
                {activeBlip.domain_label} · Значимость {activeBlip.relevance}% · Масштаб ~{activeBlip.est_exposure_fmt}
              </div>
            </div>
            <button
              type="button"
              className={styles.moneyBtn}
              onClick={() => navigate(`/event/${activeBlip.event_id}`)}
            >
              Разбор <ArrowUpRight size={13} style={{ verticalAlign: "middle" }} />
            </button>
          </div>
        ) : (
          <div className="muted small">Наведите на точку на локаторе для быстрого просмотра</div>
        )}
      </div>

      {/* ПРАВАЯ КОЛОНКА: ДУЭЛЬ С КОНКУРЕНТАМИ + ДЕНЬГИ НА СТОЛЕ */}
      <div className={styles.duelCol}>
        <div className={styles.duelHeader}>
          <div>
            <div className={styles.sectionEyebrow}>
              Бенчмарк Альфа-Бизнеса · {data.peer_count.toLocaleString("ru-RU")} компаний «{data.section_name}»
            </div>
            <h3 className={styles.duelTitle}>Вы против конкурентов вашей отрасли</h3>
          </div>
          <span className={styles.winBadge}>
            <Award size={15} />
            {data.duel.summary_badge}
          </span>
        </div>

        {evDuel && (
          <div
            className={`${styles.eventVerdict} ${
              evDuel.verdict === "advantage"
                ? styles.verdictAdv
                : evDuel.verdict === "vulnerable"
                ? styles.verdictVuln
                : styles.verdictParity
            }`}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className={styles.verdictHead}>
                {evDuel.verdict === "advantage" ? "🟢 " : evDuel.verdict === "vulnerable" ? "🔴 " : "⚖️ "}
                {evDuel.headline}
              </div>
              <div className={styles.verdictSub}>{evDuel.explanation}</div>
            </div>
            <button
              type="button"
              className={styles.moneyBtn}
              onClick={() => navigate(`/event/${evDuel.event_id}`)}
            >
              К событию
            </button>
          </div>
        )}

        <div className={styles.axesList}>
          {data.duel.axes.map((ax) => {
            const ahead = ax.you >= ax.peers;
            return (
              <div key={ax.key} className={styles.axisItem}>
                <div className={styles.axisTop}>
                  <span style={{ fontWeight: 600 }}>{ax.label}</span>
                  <span>
                    <strong style={{ color: ahead ? "var(--green)" : "var(--amber)" }}>Вы {ax.you}</strong>
                    <span style={{ opacity: 0.65 }}> / рынок {ax.peers}</span>
                  </span>
                </div>
                <div className={styles.axisTrack} title={`Средний показатель по отрасли: ${ax.peers} из 100`}>
                  <div
                    className={styles.axisFillYou}
                    style={{
                      width: `${ax.you}%`,
                      background: ahead ? "var(--green)" : "var(--amber)",
                    }}
                  />
                  <div className={styles.axisPeerMark} style={{ left: `${ax.peers}%` }} />
                </div>
              </div>
            );
          })}
        </div>

        {data.money_on_table.length > 0 && (
          <div className={styles.moneyStrip}>
            <div className={styles.sectionEyebrow} style={{ color: "var(--green)", display: "flex", alignItems: "center", gap: 5 }}>
              <Sparkles size={13} /> Деньги на столе: доступные возможности под ваш профиль
            </div>
            <div className={styles.moneyGrid}>
              {data.money_on_table.map((m, idx) => (
                <div key={idx} className={styles.moneyCard}>
                  <div>
                    <div className={styles.moneyCardTop}>
                      <span className={styles.moneyAmount}>{m.potential_fmt}</span>
                      <span className={styles.moneyMatch}>Подходит на {m.match_pct}%</span>
                    </div>
                    <div className={styles.moneyTitle} style={{ marginTop: 6 }}>
                      {m.title}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={styles.moneyBtn}
                    onClick={() => {
                      if (m.event_id) {
                        navigate(`/event/${m.event_id}`);
                      } else {
                        openDrawer({
                          kind: "bank_request",
                          title: "Забрать финансовую возможность",
                          bankRequest: {
                            companyId: data.company_id,
                            kind: "manager",
                            product: m.title,
                            defaultMessage: `Прошу подключить / рассчитать условия для компании ${data.company_id}: «${m.title}» (оценка эффекта ${m.potential_fmt}).`,
                          },
                        });
                      }
                    }}
                  >
                    {m.cta} →
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
