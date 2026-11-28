import type { InsightActionItem, InsightClaim, InsightReport } from "../../types/api";
import { IMPACT, unent } from "../../utils/format";

const actionPriority: Record<string, number> = { high: 3, medium: 2, low: 1 };
const companyEvidence = new Set(["company", "exposure"]);
const unknownImpact = "Данных пока недостаточно для оценки влияния на компанию.";

export function insightDisplayTitle(headline: string, impact?: string): string {
  const title = unent(headline);
  const label = impact && IMPACT[impact];
  const separator = title.indexOf("·");
  if (!label || separator < 0 || title.slice(0, separator).trim() !== label) return title;
  return title.slice(separator + 1).trimStart() || title;
}

export function actionApplicability(action: InsightActionItem) {
  return action.applicability?.status || action.applicability_status;
}

export function selectInsightAction(actions: InsightActionItem[], role: string) {
  return actions
    .filter((action) => !action.product && action.text.trim() && actionApplicability(action) !== "inapplicable")
    .sort((a, b) =>
      (actionPriority[b.priority || ""] || 0) - (actionPriority[a.priority || ""] || 0)
      || Number(b.owner_role === role) - Number(a.owner_role === role)
    )[0];
}

export function insightImpactText(insight: InsightReport): string {
  const signal = insight.business_signal;
  // Older saved reports carry the same impact sentence in the composed headline.
  const separator = signal?.headline.lastIndexOf(" — ") ?? -1;
  const legacyEffect = separator >= 0 && signal ? unent(signal.headline.slice(separator + 3)) : "";
  const signalEffect = unent(signal?.effect)
    || legacyEffect.charAt(0).toUpperCase() + legacyEffect.slice(1);
  if (signal?.applicability === "conditional") {
    return signalEffect || "Влияние зависит от условий. Подробности в обосновании.";
  }

  if (insight.event.verified_notice) {
    return signalEffect || unknownImpact;
  }

  const risks = insight.consequences?.risks || [];
  const opportunities = insight.consequences?.opportunities || [];
  const consequences = signal?.impact === "opportunity" || insight.impact === "opportunity"
    ? opportunities
    : risks;
  const hasCompanyEvidence = (claim: InsightClaim) => {
    const types = (claim.evidence || []).map((id) => insight.evidence?.[id]?.type || "");
    return claim.text?.trim() && !types.includes("counterparty")
      && types.some((type) => companyEvidence.has(type));
  };
  const consequence = consequences.find(hasCompanyEvidence);
  const rationale = insight.why_it_matters?.find(hasCompanyEvidence);

  return unent(consequence?.text) || signalEffect || unent(rationale?.text)
    || unknownImpact;
}

export function insightEffectiveDates(insight: InsightReport): string[] {
  const dates = insight.confirmed_effective_dates
    ?? (insight.business_signal?.effective_date ? [insight.business_signal.effective_date] : []);
  return [...new Set(dates)].filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)).sort();
}
