import type { ScoredEventItem, InsightClaim, EventCard } from "../types/api";

export const IMPACT: Record<string, string> = {
  risk: "Риск",
  opportunity: "Возможность",
  mixed: "Риски и возможности",
  watch: "Под наблюдением",
  uncertain: "Под наблюдением",
};

export const SEV: Record<string, string> = {
  high: "высокая значимость",
  medium: "средняя значимость",
  low: "низкая значимость",
};

export const ORIGIN: Record<string, string> = {
  fact: "Факт",
  bank: "Альфа-Банк",
  ai: "Вывод AI",
};

export const OWNER: Record<string, string> = {
  cfo: "Финдиректор",
  treasurer: "Казначейство",
  ceo: "Гендиректор",
  accountant: "Главбух",
  owner: "Собственник",
};

export const PERIOD_LABEL: Record<string, string> = {
  hour: "Час",
  day: "День",
  week: "Неделя",
  month: "Месяц",
  all: "Всё время",
};

export const PERIOD_GEN: Record<string, string> = {
  hour: "последний час",
  day: "последние сутки",
  week: "последнюю неделю",
  month: "последний месяц",
  all: "всё время",
};

export const BRIEF_LABEL: Record<string, string> = {
  hour: "час",
  day: "сутки",
  week: "неделю",
  month: "месяц",
};

export const WEAK_RELEVANCE = 20;

export const CONF: Record<string, string> = {
  high: "Высокая",
  medium: "Средняя",
  low: "Низкая",
};

export const RISK_LVL: Record<string, [string, string]> = {
  high: ["Высокий риск", "#EF3124"],
  mid: ["Умеренный риск", "#F0A000"],
  low: ["Низкий риск", "#5FA700"],
};

export const CAL_KIND: Record<string, [string, string]> = {
  cbr: ["Заседание ЦБ", "ЦБ: ставка"],
  norm: ["Вступает в силу", "В силу"],
  task: ["Моё действие", "Действие"],
  remind: ["Напоминание", "Напомнить"],
};

export const EV_TYPE_LABELS: Record<string, string> = {
  news: "Новость",
  company: "Данные о компании",
  exposure: "Модель экспозиций",
  counterparty: "Платёжные связи",
  bank_research: "Аналитика Альфа-Банка",
  related_news: "Связанная новость",
};

const ENT: Record<string, string> = {
  laquo: "«",
  raquo: "»",
  quot: '"',
  amp: "&",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  apos: "'",
  lt: "<",
  gt: ">",
};

export function unent(s: string | undefined | null): string {
  if (!s) return "";
  const decode = (str: string) =>
    str.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, d, h, n) =>
      d
        ? String.fromCharCode(+d)
        : h
        ? String.fromCharCode(parseInt(h, 16))
        : ENT[n.toLowerCase()] ?? m
    );
  return decode(decode(String(s)));
}

export function fmtDate(s?: string | null): string {
  if (!s) return "";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return String(s);
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

export function fmtDateTime(s?: string | null): string {
  if (!s) return "";
  const d = new Date(s.endsWith("Z") || s.includes("+") ? s : s + "Z");
  if (Number.isNaN(d.getTime())) return fmtDate(s);
  return d.toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function fmtDay(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso.slice(0, 10) + "T00:00:00");
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

const MONTHS = [
  "янв",
  "фев",
  "мар",
  "апр",
  "май",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
];

export function monthYear(d?: string | null): string {
  const m = String(d || "").match(/^(\d{4})-(\d{2})/);
  return m ? `${MONTHS[+m[2] - 1]} ${m[1]}` : "";
}

export function short(s?: string | null, n = 90): string {
  const clean = unent(s).trim();
  return clean.length > n ? clean.slice(0, n - 1).trimEnd() + "…" : clean;
}

export function plural(n: number, a: string, b: string, c: string): string {
  const abs = Math.abs(n);
  const m = abs % 100;
  const k = abs % 10;
  return m > 10 && m < 20 ? c : k === 1 ? a : k >= 2 && k <= 4 ? b : c;
}

export function isoNow(): string {
  return new Date().toISOString().slice(0, 19);
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export function plusDays(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export function daysTo(iso?: string | null): number {
  if (!iso) return 0;
  const target = new Date(iso.slice(0, 10) + "T00:00:00").getTime();
  const today = new Date(todayIso() + "T00:00:00").getTime();
  return Math.round((target - today) / 864e5);
}

export function safeUrl(u?: string | null): string {
  const s = String(u || "").trim();
  return /^https?:\/\//i.test(s) ? s : "#";
}

const OFFICIAL_RE =
  /ЦБ|Банк России|Правительств|Минфин|Минэк|Росстат|ФНС|Кремл|Госдум|Совет Федерации|Минпромторг|ФАС|Росреестр|Таможн/i;
const AGENCY_RE = /ТАСС|Интерфакс|РИА|Прайм|Reuters|Bloomberg/i;

export function getTrustLevel(
  ev: Partial<EventCard>
): { cls: "off" | "agency" | "media"; label: string } | null {
  if (ev.is_synthetic || ev.kind === "user") return null;
  const t = ev.source_tag || "";
  const trust =
    ev.trust ||
    (OFFICIAL_RE.test(t) || ev.kind === "market"
      ? "official"
      : AGENCY_RE.test(t)
      ? "agency"
      : "media");
  if (trust === "official") return { cls: "off", label: "Госорган" };
  if (trust === "agency") return { cls: "agency", label: "Агентство" };
  return { cls: "media", label: "СМИ" };
}

export function getUpcomingEffectiveDate(
  ev: Partial<EventCard>
): { date: string; days: number } | null {
  const d = (ev.effective_dates || []).find((x) => daysTo(x) >= 0);
  if (!d) return null;
  return { date: d, days: daysTo(d) };
}

const REASON_TEXT: Record<string, string> = {
  subsector: "Касается именно вашего вида деятельности",
  sector: "Затрагивает вашу отрасль",
  counterparty: "Затрагивает отрасли ваших ключевых контрагентов",
  group: "Касается отраслей компаний вашей группы",
  region: "Упоминается ваш регион",
  semantic: "Тема близка профилю вашего бизнеса",
};

export function morningVerdict(
  items: ScoredEventItem[],
  period: string
): { tone: "risk" | "warn" | "calm"; text: string } {
  const periodText = PERIOD_GEN[period] || "период";
  const highRisks = items.filter(
    (x) =>
      (x.impact === "risk" || x.impact === "mixed") &&
      (x.priority_level === "high" || x.relevance >= 55)
  );
  const allRisks = items.filter((x) => x.impact === "risk" || x.impact === "mixed");
  const opps = items.filter((x) => x.impact === "opportunity");

  const topTopics = Array.from(
    new Set(
      (highRisks.length ? highRisks : allRisks)
        .flatMap((x) => [
          ...(x.reasons || []).filter((r) => r.type === "factor" && r.label).map((r) => r.label!),
          ...(x.event?.factors || []).map((f) => f.label),
        ])
        .filter(Boolean)
    )
  ).slice(0, 2);
  const topicNote = topTopics.length ? ` (${topTopics.join(", ")})` : "";
  const oppNote = opps.length
    ? `, ${opps.length} ${plural(opps.length, "возможность", "возможности", "возможностей")}`
    : "";

  if (highRisks.length > 0) {
    return {
      tone: "risk",
      text: `За ${periodText}: ${highRisks.length} ${plural(
        highRisks.length,
        "критичный риск",
        "критичных риска",
        "критичных рисков"
      )}${topicNote}${oppNote}`,
    };
  }
  if (allRisks.length > 0) {
    return {
      tone: "warn",
      text: `За ${periodText}: ${allRisks.length} ${plural(
        allRisks.length,
        "умеренный риск",
        "умеренных риска",
        "умеренных рисков"
      )}${topicNote}${oppNote}`,
    };
  }
  return {
    tone: "calm",
    text: `За ${periodText} критичных рисков нет — ситуация под контролем${oppNote}`,
  };
}

const FACTOR_IMPACT_RISK: Record<string, string> = {
  inflation: "давление на маржу и закупочные цены",
  key_rate: "риск удорожания кредитов и новых траншей",
  fx_rub: "риск пересчёта валютных контрактов и импорта",
  fx_cny: "рост стоимости расчётов в юанях",
  import_costs: "удорожание импорта и себестоимости",
  export_access: "риск просадки экспортной выручки",
  consumer_demand: "риск замедления спроса и продаж",
  labor: "давление на ФОТ и найм персонала",
  oil_gas: "влияние на топливную и сырьевую себестоимость",
  metals: "удорожание сырья и оборудования",
  agri: "влияние на закупочные цены сырья",
  gold: "волатильность стоимости активов и залогов",
  construction: "влияние на подрядчиков и сроки объектов",
  budget: "пересмотр госзаказа и мер поддержки",
  tax_burden: "рост налоговой нагрузки на компанию",
  sanctions: "риск для расчётов и контрагентов",
  bond_market: "удорожание рыночного фондирования",
  fin_regulation: "новые требования банков и комплаенса",
  logistics: "риск удорожания и задержек доставки",
  economic_growth: "влияние на деловую активность и выручку",
  pharma_regulation: "новые требования к закупкам и ценам",
  tariffs: "рост постоянных издержек на тарифы",
  energy_fuel: "рост расходов на топливо и энергию",
  localization: "риск для импортных комплектующих",
  fx_regulation: "риск задержек по валютным платежам",
  competition: "усиление давления на маржу",
  digital: "влияние на ИТ-бюджет и контур",
  cyber_risk: "риск штрафов и защиты ИТ-контура",
  compliance_legal: "риск проверок и новых требований к операциям",
};

const FACTOR_IMPACT_OPP: Record<string, string> = {
  inflation: "снижение давления на закупочные издержки",
  key_rate: "возможность удешевить фондирование или разместить остатки",
  fx_rub: "благоприятный курс для выручки или импорта",
  fx_cny: "возможность снизить издержки расчётов в юанях",
  import_costs: "возможность удешевить импортные закупки",
  export_access: "окно для расширения экспортных продаж",
  consumer_demand: "окно возможностей для роста выручки",
  labor: "проще закрывать вакансии и удерживать ФОТ",
  construction: "рост спроса на проекты и подряды",
  budget: "доступ к субсидиям и госпрограммам",
  tax_burden: "возможность снизить налоговую нагрузку",
  logistics: "возможность ускорить и удешевить доставку",
  economic_growth: "благоприятный фон для расширения бизнеса",
  localization: "возможность получить господдержку локализации",
  digital: "возможность оптимизировать ИТ-расходы",
};

export function newsHeadline(item: ScoredEventItem): string {
  const signalHeadline = unent(item.business_signal?.headline).trim();
  if (signalHeadline) return signalHeadline;

  const title = short(unent(item.ai_headline || item.event.title).trim(), 96);
  const factorReason =
    item.reasons?.find(
      (r) => r.type === "factor" && r.factor && (r.impact === item.impact || r.impact === "risk" || r.impact === "opportunity")
    ) || item.reasons?.find((r) => r.type === "factor" && r.factor);

  const factor = factorReason?.factor;
  if (factor) {
    const impactPhrase =
      item.impact === "opportunity"
        ? FACTOR_IMPACT_OPP[factor]
        : FACTOR_IMPACT_RISK[factor];
    if (impactPhrase && !title.toLowerCase().includes(impactPhrase.slice(0, 18).toLowerCase())) {
      return `${title} — ${impactPhrase}`;
    }
  }

  const profileReason = item.reasons?.find(
    (r) => r.type === "factor" && r.channel_kind === "user_profile" &&
      (r.impact === "risk" || r.impact === "opportunity") && r.text?.trim()
  );
  const basis = unent(profileReason?.text).replace(/^[^:]+:\s*/, "").trim();
  return basis ? `${title} — ${basis}` : title;
}

export function whyLine(item: Partial<ScoredEventItem>): string {
  const rs = item.reasons || [];
  const f = rs.find((r) => r.type === "factor");
  const parts: string[] = [];
  if (f) {
    const sig =
      f.event_signal &&
      f.event_signal !== "направление не определено" &&
      !/stage\s*1|llm/i.test(f.event_signal)
        ? ` — ${f.event_signal}`
        : "";
    const more = rs
      .filter((r) => r.type === "factor" && r !== f)
      .slice(0, 1)
      .map((r) => r.label);
    parts.push(
      `Влияет на «${f.label}»${sig}${more.length ? `, также «${more[0]}»` : ""}`
    );
  }
  const other = rs.find((r) => REASON_TEXT[r.type]);
  if (other && (!f || (other.value ?? 0) >= 0.5)) {
    parts.push(REASON_TEXT[other.type]);
  }
  return (
    parts.join(". ") ||
    short(item.why || "", 140) ||
    "Связь с профилем компании слабая"
  );
}

const _words = (t?: string | null) =>
  (String(t || "").toLowerCase().match(/[а-яёa-z0-9]{4,}/g) || []).map((w) =>
    w.slice(0, 6)
  );

export function bestSentence(text?: string | null, claim?: string | null): string {
  const sents = String(text || "")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((x) => x.trim())
    .filter((x) => x.length > 20);
  if (!sents.length) return String(text || "").slice(0, 220);
  const cw = new Set(_words(claim));
  let best = sents[0];
  let bs = -1;
  for (const x of sents) {
    const sc = _words(x).filter((w) => cw.has(w)).length;
    if (sc > bs) {
      bs = sc;
      best = x;
    }
  }
  return best;
}

export function dedupeFacts(
  facts: InsightClaim[] | undefined,
  seenTexts: Array<string | undefined | null>
): InsightClaim[] {
  const words = (t?: string | null) =>
    new Set(_words(t));
  const seen = seenTexts.filter(Boolean).map((t) => words(t));
  const out: InsightClaim[] = [];
  for (const f of facts || []) {
    const w = words(f.text);
    if (
      !w.size ||
      seen.some((s) => [...w].filter((x) => s.has(x)).length / w.size >= 0.7)
    ) {
      continue;
    }
    out.push(f);
    seen.push(w);
  }
  return out;
}

export const MODEL_LEVEL: Record<string, string> = {
  high: "высокая",
  medium: "средняя",
  low: "низкая",
};
