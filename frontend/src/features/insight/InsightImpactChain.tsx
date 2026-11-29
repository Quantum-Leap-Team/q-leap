import { useState } from "react";
import { ArrowRight, Building2, Link2, Radio, TrendingDown, TrendingUp, Eye } from "lucide-react";
import type { DrawerState } from "../../store/useAppStore";
import type { InsightReport } from "../../types/api";
import { short, unent } from "../../utils/format";

interface InsightImpactChainProps {
  insight: InsightReport;
  companyName: string;
  openDrawer: (drawer: DrawerState) => void;
}

function compactEffectText(raw?: string | null): string {
  let text = unent(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  // Убираем длинные вводные префиксы детерминированного синтезатора
  text = text.replace(
    /^(?:при неблагоприятном развитии по затронутому контуру|косвенный отраслевой эффект(?:\s*\([^)]*\))?|косвенный эффект через отрасль(?:\s*\([^)]*\))?)\s*:\s*/i,
    ""
  );
  // Убираем вводные скобки, если текст длинный
  if (text.length > 95) {
    text = text.replace(/\s*\([^)]{8,60}\)/g, "");
  }
  text = text.replace(/\s+/g, " ").trim();
  if (!text) return "";
  text = text.charAt(0).toUpperCase() + text.slice(1);
  const firstSent = text.split(/(?<=[.!?])\s+/)[0] || text;
  return short(firstSent, 105);
}

export function InsightImpactChain({
  insight,
  companyName,
  openDrawer,
}: InsightImpactChainProps) {
  const [showAllCp, setShowAllCp] = useState(false);
  const reasons = (insight.relevance?.reasons || []).filter((r) => r.label);
  const cpHits = insight.counterparty_impact || [];
  const risks = insight.consequences?.risks || [];
  const opps = insight.consequences?.opportunities || [];

  // Hide only if we have absolutely no structured signals to chain
  if (!reasons.length && !cpHits.length && !risks.length && !opps.length) {
    return null;
  }

  const primaryReasons = reasons.slice(0, 3);
  const topCpHits = showAllCp ? cpHits : cpHits.slice(0, 3);

  const riskText = compactEffectText(risks[0]?.text);
  const oppText = compactEffectText(opps[0]?.text);
  const isRisk = insight.impact === "risk" || (insight.impact === "mixed" && risks.length > 0);
  const isOpp = insight.impact === "opportunity";

  const effectToneClass = isRisk
    ? "is-risk"
    : isOpp
      ? "is-opportunity"
      : "is-watch";

  const EffectIcon = isRisk ? TrendingDown : isOpp ? TrendingUp : Eye;

  const effectLabel =
    riskText && oppText
      ? "Эффект для баланса"
      : isRisk
        ? "Риск для баланса"
        : isOpp
          ? "Возможность"
          : "Эффект для бизнеса";

  return (
    <div className="ins-chain" aria-label="Цепочка влияния события на бизнес">
      {/* Узел 1: Сигнал события */}
      <div className="ins-chain__node">
        <div className="ins-chain__eyebrow">
          <Radio size={13} aria-hidden="true" />
          <span>1. Сигнал события</span>
        </div>
        <div className="ins-chain__chips">
          {primaryReasons.length > 0 ? (
            primaryReasons.map((r, idx) => (
              <span key={idx} className="ins-chain__pill">
                <b>{r.label}</b>
                {r.event_signal &&
                  r.event_signal !== "направление не определено" &&
                  !/stage\s*1|llm/i.test(r.event_signal) && (
                    <span className="muted"> · {r.event_signal}</span>
                  )}
              </span>
            ))
          ) : (
            <span className="ins-chain__text">
              {short(unent(insight.event?.title || insight.headline), 88)}
            </span>
          )}
        </div>
      </div>

      <div className="ins-chain__arrow" aria-hidden="true">
        <ArrowRight size={16} />
      </div>

      {/* Узел 2: Точка входа (Контрагенты / Дочки / Профиль компании) */}
      <div className={`ins-chain__node ${topCpHits.length > 0 ? "is-linked" : ""}`}>
        <div className="ins-chain__eyebrow">
          {topCpHits.length > 0 ? (
            <>
              <Link2 size={13} aria-hidden="true" />
              <span>2. Затронутый контур ({cpHits.length})</span>
            </>
          ) : (
            <>
              <Building2 size={13} aria-hidden="true" />
              <span>2. Контур компании</span>
            </>
          )}
        </div>

        {topCpHits.length > 0 ? (
          <div className="ins-chain__cp-list">
            {topCpHits.map((cp) => {
              const relLabel = cp.relation
                ? cp.relation.charAt(0).toUpperCase() + cp.relation.slice(1)
                : "Связь";
              const name = cp.section_name || cp.okved || cp.id;
              const shareText =
                typeof cp.share === "number" && cp.share > 0
                  ? ` · ${Math.round(cp.share * 100)}%`
                  : "";
              return (
                <button
                  key={cp.id}
                  type="button"
                  className="ins-chain__cp-btn"
                  title="Открыть карточку уязвимости контрагента"
                  onClick={() =>
                    openDrawer({
                      kind: "counterparty",
                      title: `${relLabel} ${cp.id}`,
                      counterparty: {
                        companyId: insight.company.id,
                        cpId: cp.id,
                        label: relLabel,
                      },
                    })
                  }
                >
                  <span className="ins-chain__cp-rel">{relLabel}</span>
                  <span className="ins-chain__cp-name">
                    {short(name, 34)}
                    {shareText}
                  </span>
                </button>
              );
            })}
            {cpHits.length > 3 && (
              <button
                type="button"
                className="ins-chain__more"
                style={{ background: "none", border: 0, padding: 0, cursor: "pointer", textAlign: "left", font: "inherit" }}
                onClick={() => setShowAllCp((v) => !v)}
              >
                {showAllCp ? "Свернуть" : `+ ещё ${cpHits.length - 3}`}
              </button>
            )}
          </div>
        ) : (
          <div className="ins-chain__text">
            <b>{short(companyName, 44)}</b>
            {primaryReasons[0]?.text ? (
              <div className="ins-chain__sub">
                {short(unent(primaryReasons[0].text), 95)}
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="ins-chain__arrow" aria-hidden="true">
        <ArrowRight size={16} />
      </div>

      {/* Узел 3: Эффект для баланса (красная — риск, зелёная — возможность) */}
      <div className={`ins-chain__node ins-chain__node--effect ${effectToneClass}`}>
        <div className="ins-chain__eyebrow">
          <EffectIcon size={13} aria-hidden="true" />
          <span>3. {effectLabel}</span>
        </div>
        <div className="ins-chain__scens">
          {riskText && (
            <div className="ins-chain__scen ins-chain__scen--risk">
              <div className="ins-chain__scen-head">
                <TrendingDown size={13} aria-hidden="true" />
                <b>Риск</b>
              </div>
              <p>{short(riskText, 140)}</p>
            </div>
          )}
          {oppText && (
            <div className="ins-chain__scen ins-chain__scen--opp">
              <div className="ins-chain__scen-head">
                <TrendingUp size={13} aria-hidden="true" />
                <b>Возможность</b>
              </div>
              <p>{short(oppText, 140)}</p>
            </div>
          )}
          {!riskText && !oppText && (
            <div className="ins-chain__scen">
              <p>{short(unent(insight.why_it_matters?.[0]?.text || "Требуется оценка влияния на показатели компании"), 140)}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
