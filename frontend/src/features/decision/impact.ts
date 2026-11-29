import type { EventCard } from "../../types/api";

export function impactKind(event: EventCard) {
  const factors = event.factors ?? [];
  if (factors.some(({ factor }) => factor === "key_rate")) return "rate";
  if (factors.some(({ factor }) => factor === "fx_rub" || factor === "fx_cny")) return "fx";
  if (factors.some(({ factor }) => factor === "inflation" || factor === "import_costs")) return "cost";
  return undefined;
}

export function impactAmount(base: string, delta: number) {
  const amount = Number(base);
  if (!base.trim() || !Number.isFinite(amount) || amount < 0) return undefined;
  const result = amount * delta / 100;
  return Number.isFinite(result) ? Math.round(result) : undefined;
}
