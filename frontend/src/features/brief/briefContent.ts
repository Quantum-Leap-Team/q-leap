import type { BriefAction, BriefClaim, BriefSignal, PeriodBriefResponse } from "../../types/api";
import { unent } from "../../utils/format";

export const BRIEF_HIGHLIGHT_LIMIT = 3;

function normalize(text?: string) {
  return unent(text).normalize("NFC").trim().replace(/\s+/g, " ").replace(/\.+$/, "").toLocaleLowerCase("ru-RU");
}

export function sameBriefText(left?: string, right?: string) {
  const text = normalize(left);
  return Boolean(text) && text === normalize(right);
}

function mergeClaims<T extends BriefClaim>(claims: T[] = [], extraKey?: (claim: T) => unknown[]) {
  const merged = new Map<string, T>();
  for (const claim of claims) {
    const key = JSON.stringify([
      normalize(claim.title), normalize(claim.text), claim.impact, claim.severity, ...(extraKey?.(claim) || []),
    ]);
    const previous = merged.get(key);
    merged.set(key, previous ? {
      ...previous,
      events: [...new Set([...(previous.events || []), ...(claim.events || [])])],
      bank: [...new Set([...(previous.bank || []), ...(claim.bank || [])])],
    } : claim);
  }
  return [...merged.values()];
}

function subset(refs: string[] | undefined, available: string[]) {
  return (refs || []).every((ref) => available.includes(ref));
}

function coveredByHighlight(claim: BriefClaim, signal: BriefSignal, defaultImpact?: string) {
  const impact = claim.impact || defaultImpact;
  // A different assessment or an additional source is information in its own right.
  if (claim.severity || (impact && impact !== signal.impact) ||
      (claim.title && !sameBriefText(claim.title, signal.headline)) ||
      !subset(claim.events, signal.events) || !subset(claim.bank, signal.bank)) return false;
  const withEvidence = [
    signal.explanation,
    ...(signal.evidence || []).map((fact) => fact.replace(/\.+$/, "") + "."),
  ].join(" ");
  return sameBriefText(claim.text, signal.explanation) || sameBriefText(claim.text, withEvidence);
}

export function briefContent(brief: PeriodBriefResponse) {
  const highlights = (brief.executive?.signals || []).slice(0, BRIEF_HIGHLIGHT_LIMIT);
  const additional = (claims: BriefClaim[] | undefined, impact?: string) => mergeClaims(claims)
    .filter((claim) => !highlights.some((signal) => coveredByHighlight(claim, signal, impact)));
  const risks = additional(brief.risks, "risk");
  const opportunities = additional(brief.opportunities, "opportunity");

  return {
    actions: mergeClaims<BriefAction>(brief.actions, (action) => [
      action.owner_role, action.priority, action.effective_date,
    ]),
    bankView: mergeClaims(brief.bank_view),
    risks,
    opportunities,
    topics: additional(brief.themes).filter((topic) => ![...risks, ...opportunities].some((claim) =>
      topic.impact === claim.impact && !topic.severity &&
      (!topic.title || sameBriefText(topic.title, claim.title)) && sameBriefText(topic.text, claim.text) &&
      subset(topic.events, claim.events || []) && subset(topic.bank, claim.bank || []),
    )),
  };
}

export function bankQuoteAlreadyShown(brief: PeriodBriefResponse, ref: string) {
  const quote = brief.bank?.[ref]?.quote;
  if (brief.bank_view?.length) {
    return brief.bank_view.some((claim) => claim.bank?.includes(ref) && sameBriefText(claim.text, quote));
  }
  return (brief.executive?.signals || []).slice(0, BRIEF_HIGHLIGHT_LIMIT).some((signal) => signal.prominent_bank === ref);
}
