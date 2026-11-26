import type { InsightReport } from "../../types/api";
import { unent } from "../../utils/format";

export function buildRequestDraft(kind: string, product: string, d: InsightReport): string {
  const lines: string[] = [];
  lines.push(`По событию: «${unent(d.headline)}».`);
  const risk = d.consequences?.risks?.[0];
  if (risk) {
    lines.push(`Главный риск по разбору: ${unent(risk.text).replace(/\.$/, "")}.`);
  }
  if (kind === "application" && product) {
    lines.push(`Хотим обсудить продукт «${product}» в связи с этим.`);
  } else if (product) {
    lines.push(`Хотим обсудить раздел «${product}».`);
  } else {
    lines.push("Хотим обсудить, что из инструментов банка поможет.");
  }
  return lines.join(" ");
}
