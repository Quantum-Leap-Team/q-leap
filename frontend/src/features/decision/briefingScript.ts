import type { EventCard } from "../../types/api";
import { unent } from "../../utils/format";

export interface BriefingEntry {
  title: string;
  context?: string;
  effect?: string | null;
  action?: string | null;
  impact: string;
  event: EventCard;
}

const guidance: Record<string, [string, string]> = {
  labor: ["Могут измениться расходы на персонал и планы найма", "Сверьте бюджет оплаты труда и открытые вакансии"],
  fx_regulation: ["Проверки могут изменить сроки трансграничных платежей", "Уточните в банке требования к документам и проверьте ближайшие платежи"],
  fx_cny: ["Могут измениться стоимость и сроки расчётов в юанях", "Сверьте ближайшие платежи в юанях и уточните условия в банке"],
  fx_rub: ["Может измениться рублёвая стоимость валютных расчётов", "Сверьте суммы и даты ближайших валютных платежей"],
  key_rate: ["Могут измениться условия финансирования и размещения средств", "Сверьте даты пересмотра ставок по кредитам и депозитам"],
  inflation: ["Рост цен может повлиять на закупочный бюджет", "Проверьте, по каким договорам поставщики могут пересмотреть цены"],
  import_costs: ["Могут измениться стоимость и сроки импортных поставок", "Сверьте условия ближайших поставок с поставщиками"],
  logistics: ["Могут измениться сроки или стоимость доставки", "Проверьте маршруты и сроки ближайших поставок"],
};

function phrase(value: string, limit: number) {
  const words = unent(value).replace(/\s+/g, " ").trim().split(" ");
  return words.slice(0, limit).join(" ").replace(/[.!,?;:…]+$/, "");
}

export function briefingScript(scope: string, entries: BriefingEntry[], nextStep?: string) {
  const blocks = entries.slice(0, 3).map(({ title, context, effect, action, impact, event }, index) => {
    const factor = event.verified_notice ? guidance.fx_regulation : event.factors
      ?.map(({ factor }) => factor && guidance[factor]).find(Boolean);
    const potential = factor ? factor[0] : impact === "opportunity"
      ? "Это возможная точка для экономии или роста. Эффект зависит от условий компании"
      : "Влияние зависит от того, затрагивает ли событие действующие договоры или операции";
    const check = factor ? factor[1] : "Проверьте применимость новости к вашим операциям и договорам";
    const headline = phrase(title.split(" // ")[0], 24);
    return [
      `${["Первая новость", "Вторая новость", "Третья новость"][index]}. ${headline}`,
      context && `Кого касается: ${phrase(context, 14)}`,
      `Что это может значить для бизнеса: ${phrase(effect || potential, 24)}`,
      `Что сделать: ${phrase(action || check, 20)}`,
    ].filter(Boolean).join(". ") + ".";
  });
  return [
    `Сводка новостей. ${phrase(scope, 10)}.`,
    ...blocks,
    nextStep && `Ближайший шаг: ${phrase(nextStep, 20)}.`,
  ].filter(Boolean).join(" ");
}
