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

const FACTOR_INSIGHT_RISK: Record<string, string> = {
  inflation: "Рост издержек на закупки и ФОТ — давление на маржинальность и оборотный капитал",
  key_rate: "Удорожание кредитов и новых траншей — проверьте плавающие ставки и долговую нагрузку",
  fx_rub: "Колебания курса рубля — риск пересчёта валютных контрактов и импортных закупок",
  fx_cny: "Удорожание расчётов в юанях — риск роста себестоимости поставок из Китая",
  import_costs: "Удорожание импорта и пошлин — давление на себестоимость и цепочки поставок",
  export_access: "Ограничения экспортных каналов — риск просадки выручки по внешним контрактам",
  consumer_demand: "Охлаждение спроса — риск замедления выручки и роста складских остатков",
  labor: "Дефицит кадров и рост зарплат — давление на ФОТ и операционные расходы",
  oil_gas: "Изменение цен на энергоносители — влияние на топливную и сырьевую себестоимость",
  metals: "Рост цен на металлы — удорожание сырья, оборудования и строительных подрядчиков",
  agri: "Изменение цен на агросырьё — влияние на закупочные цены и маржу",
  gold: "Волатильность рынка драгметаллов — влияние на стоимость активов и залогов",
  construction: "Изменения в стройке и ипотеке — влияние на спрос, подрядчиков и сроки объектов",
  budget: "Пересмотр госрасходов и госзаказа — проверьте контракты и субсидии",
  tax_burden: "Рост налоговой нагрузки — пересчитайте финмодель, НДС и календарь платежей",
  sanctions: "Усиление санкционных рисков — проверьте цепочки расчётов и ключевых контрагентов",
  bond_market: "Рост доходностей облигаций — удорожание рыночного фондирования и рефинансирования",
  fin_regulation: "Ужесточение финансового регулирования — новые требования банков и комплаенса",
  logistics: "Удорожание перевозок и сроков доставки — риск сбоев в цепочке поставок",
  economic_growth: "Замедление деловой активности — пересмотрите прогноз выручки и капекса",
  pharma_regulation: "Ужесточение регулирования фармы — влияние на цены, закупки и регистрацию",
  tariffs: "Рост тарифов естественных монополий (РЖД, энергия, ЖКХ) — рост постоянных издержек",
  energy_fuel: "Удорожание топлива и электроэнергии — прямой рост операционной себестоимости",
  localization: "Усиление требований локализации — проверьте долю импортных комплектующих",
  fx_regulation: "Ужесточение валютного контроля — риск задержек и проверок по ВЭД-платежам",
  competition: "Усиление конкурентного и антимонопольного давления — риск снижения маржи",
  digital: "Изменения в ИТ-требованиях и импортозамещении ПО — проверьте ИТ-бюджет",
  cyber_risk: "Рост киберугроз и оборотных штрафов за утечки — проверьте защиту контура",
  compliance_legal: "Усиление проверок, маркировки и 115-ФЗ — риск штрафов и блокировок операций",
};

const FACTOR_INSIGHT_OPP: Record<string, string> = {
  inflation: "Замедление инфляции — снижение давления на закупочные цены и издержки",
  key_rate: "Смягчение ставок или рост доходности по депозитам и свободным остаткам",
  fx_rub: "Благоприятная курсовая динамика для выручки или импортных закупок компании",
  fx_cny: "Упрощение расчётов в юанях — возможность снизить издержки по ВЭД с Китаем",
  import_costs: "Снижение импортных барьеров — возможность удешевить закупки и комплектующие",
  export_access: "Расширение экспортных каналов — возможность нарастить внешние продажи",
  consumer_demand: "Рост спроса на рынке — окно возможностей для увеличения выручки и доли",
  labor: "Смягчение рынка труда — проще закрывать вакансии и удерживать ФОТ",
  construction: "Поддержка стройки и ипотеки — рост спроса на проекты и подрядные работы",
  budget: "Дополнительные госрасходы и субсидии — проверьте доступные меры поддержки",
  tax_burden: "Налоговые льготы и послабления — возможность снизить фискальную нагрузку",
  logistics: "Улучшение логистических маршрутов — возможность ускорить и удешевить доставку",
  economic_growth: "Ускорение экономики — благоприятный фон для расширения бизнеса и инвестпроектов",
  localization: "Стимулы и субсидии локализации — возможность получить поддержку государства",
  digital: "ИТ-льготы и гранты на цифровизацию — возможность оптимизировать расходы на ИТ",
};

const CHANNEL_SUFFIX: Record<string, string> = {
  counterparty: "задеты ваши контрагенты",
  group: "касается компаний вашего холдинга",
  subsector: "прямой ОКВЭД компании",
  region: "ваш регион работы",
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

export function businessInsightLine(item: Partial<ScoredEventItem>): string {
  // 1. Персональный LLM-заголовок бизнес-инсайта (из backend/src/agent/headline.py)
  if (item.ai_headline && item.ai_headline.trim()) {
    return unent(item.ai_headline.trim());
  }
  // 2. Доказательный детерминированный бизнес-сигнал (из backend/src/core/business_signals.py)
  if (item.business_signal?.headline && item.business_signal.headline.trim()) {
    return unent(item.business_signal.headline.trim());
  }

  // 3. Резерв: перевод фактора + канала в понятное последствие для бизнеса
  const rs = item.reasons || [];
  const f = rs.find((r) => r.type === "factor" && r.factor);
  const impact = item.impact || "watch";

  let base = "";
  if (f && f.factor) {
    if (impact === "opportunity") {
      base = FACTOR_INSIGHT_OPP[f.factor] || FACTOR_INSIGHT_RISK[f.factor] || "";
    } else {
      base = FACTOR_INSIGHT_RISK[f.factor] || "";
    }
  }

  const channelReason = rs.find((r) => CHANNEL_SUFFIX[r.type]);
  const suffix = channelReason ? CHANNEL_SUFFIX[channelReason.type] : "";

  if (base) {
    return suffix ? `${base} · ${suffix}` : base;
  }
  return whyLine(item);
}

export function whyLine(item: Partial<ScoredEventItem>): string {
  const rs = item.reasons || [];
  const f = rs.find((r) => r.type === "factor");
  const parts: string[] = [];
  if (f) {
    const sig =
      f.event_signal && f.event_signal !== "направление не определено"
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
