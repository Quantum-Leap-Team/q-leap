import type { CompanyContextResponse, FeedResponse } from "../../types/api";
import type { DrawerState } from "../../store/useAppStore";
import { short } from "../../utils/format";

export function companyInfoDrawerState(ctx: CompanyContextResponse, feed: FeedResponse, lastAt?: string | null): DrawerState {
  const c = ctx.company;
  const fmtNode = (n: { id: string; okved?: string; okved_code?: string; section_name?: string; share?: number | null }) => {
    const desc = n.okved_code
      ? `${n.okved_code} ${short(n.okved || n.section_name || "", 42)}`
      : short(n.okved || n.section_name || "", 42);
    const sh = n.share ? `, ${Math.round(n.share * 100)}%` : "";
    return desc ? `${n.id} (${desc}${sh})` : n.id;
  };
  const suppliers = ctx.counterparties?.suppliers || [];
  const customers = ctx.counterparties?.customers || [];
  const members = c.group?.members || [];
  const groupSectors = Array.from(
    new Set(members.map((m) => m.sector || m.okved).filter(Boolean))
  ).slice(0, 4);
  const clTypeRu =
    c.cl_type === "CLIENT"
      ? "Действующий клиент"
      : c.cl_type === "PROSPECT"
        ? "Потенциальный клиент"
        : c.cl_type || "";
  const profileBits = [
    clTypeRu,
    c.workers ? `штат: ${c.workers}` : "",
    c.stage || "",
  ].filter(Boolean);
  const pay = ctx.payments;
  const payLine =
    pay && (pay.unique_payers > 0 || pay.unique_beneficiaries > 0)
      ? `входящие ${pay.incoming_fmt} (${pay.unique_payers} плательщ.), исходящие ${pay.outgoing_fmt} (${pay.unique_beneficiaries} получ.)`
      : "";
  const topExposures = (ctx.exposures || [])
    .slice(0, 6)
    .map((e) => e.short || e.label)
    .filter(Boolean);

  const facts: Array<[string, string]> = [
    ["Отрасль", `${c.okved_code} ${c.okved}`],
    ["Регион", c.city ? `${c.region}, ${c.city}` : c.region],
    [
      "Выручка",
      `${c.revenue_fmt}${
        c.group?.size > 1 ? `, группа ${c.group.revenue_fmt} (${c.group.size} юрлиц)` : ""
      }`,
    ],
    ...(profileBits.length ? [["Профиль", profileBits.join(" · ")] as [string, string]] : []),
    [
      "ВЭД",
      c.fts_countries?.length ? c.fts_countries.join(", ") : "нет данных ФТС",
    ],
    ["Продукты банка", c.products?.join(", ") || "нет"],
    [
      "Собственник",
      (ctx.features || []).some((f) => f.key === "key_owner")
        ? "банк располагает достоверными данными"
        : "данные отсутствуют",
    ],
    [
      "Поставщики (граф)",
      suppliers.length
        ? suppliers.slice(0, 4).map(fmtNode).join("; ")
        : "нет данных в графе платежей",
    ],
    [
      "Покупатели (граф)",
      customers.length
        ? customers.slice(0, 4).map(fmtNode).join("; ")
        : "нет данных в графе платежей",
    ],
    ...(payLine ? [["Платежи", payLine] as [string, string]] : []),
    ...(c.group?.size > 1
      ? [[
          "Отрасли холдинга",
          groupSectors.length ? groupSectors.join("; ") : `${c.group.size} компаний в группе`,
        ] as [string, string]]
      : []),
    ...(topExposures.length
      ? [["Факторы радара", topExposures.join(", ")] as [string, string]]
      : []),
  ];
  return {
    kind: "company_info",
    title: `${c.id}, ${short(c.okved, 80)}`,
    companyInfo: {
      companyId: c.id,
      okved: c.okved,
      facts,
      dataQuality: ctx.data_quality || [],
      sources: feed.sources || [],
      mergedDuplicates: feed.summary?.merged_duplicates,
      lastAt,
    },
  };
}
