import { ArrowRight, Building2, Link2, Radio, TrendingDown, TrendingUp, Eye } from "lucide-react";
import type { DrawerState } from "../../store/useAppStore";
import type { InsightReport } from "../../types/api";
import { short, unent } from "../../utils/format";

interface InsightImpactChainProps {
  insight: InsightReport;
  companyName: string;
  openDrawer: (drawer: DrawerState) => void;
}

export function InsightImpactChain({
  insight,
  companyName,
  openDrawer,
}: InsightImpactChainProps) {
  const reasons = (insight.relevance?.reasons || []).filter((r) => r.label);
  const cpHits = insight.counterparty_impact || [];
  const risks = insight.consequences?.risks || [];
  const opps = insight.consequences?.opportunities || [];

  // Hide only if we have absolutely no structured signals to chain
  if (!reasons.length && !cpHits.length && !risks.length && !opps.length) {
    return null;
  }

  const primaryReasons = reasons.slice(0, 3);
  const topCpHits = cpHits.slice(0, 3);

  const primaryEffect =
    risks[0]?.mechanism ||
    risks[0]?.text ||
    opps[0]?.mechanism ||
    opps[0]?.text ||
    insight.why_it_matters?.[0]?.text ||
    "Требуется оценка влияния на показатели компании";

  const isRisk = insight.impact === "risk" || (insight.impact === "mixed" && risks.length > 0);
  const isOpp = insight.impact === "opportunity";

  const effectToneClass = isRisk
    ? "is-risk"
    : isOpp
      ? "is-opportunity"
      : "is-watch";

  const EffectIcon = isRisk ? TrendingDown : isOpp ? TrendingUp : Eye;

  const effectLabel = isRisk
    ? "Риск для бизнеса"
    : isOpp
      ? "Возможность"
      : insight.impact === "mixed"
        ? "Смешанный эффект"
        : "Под наблюдением";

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
                  r.event_signal !== "направление не определено" && (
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
              <span className="ins-chain__more">
                + ещё {cpHits.length - 3} в блоке «Контрагенты и группа»
              </span>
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

      {/* Узел 3: Итоговый эффект */}
      <div className={`ins-chain__node ins-chain__node--effect ${effectToneClass}`}>
        <div className="ins-chain__eyebrow">
          <EffectIcon size={13} aria-hidden="true" />
          <span>3. {effectLabel}</span>
        </div>
        <div className="ins-chain__text">{short(unent(primaryEffect), 115)}</div>
        {insight.horizon && (
          <div className="ins-chain__sub">
            Горизонт: {String(insight.horizon).replace(/\s*\(.*\)\s*$/, "")}
          </div>
        )}
      </div>
    </div>
  );
}
