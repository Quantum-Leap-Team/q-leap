import {
  Eye,
  Info,
  MoreHorizontal,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  SlidersHorizontal,
} from "lucide-react";
import { short } from "../../utils/format";
import type { Dispatch, SetStateAction, MutableRefObject } from "react";
import type { FeedResponse, CompanyDetail, CompanyContextResponse } from "../../types/api";
import type { DrawerState, DeliveryPrefs } from "../../store/useAppStore";

interface RadarOptionsProps {
  moreMenuRef: MutableRefObject<HTMLDivElement | null>;
  moreMenuOpen: boolean;
  setMoreMenuOpen: Dispatch<SetStateAction<boolean>>;
  refreshingNews: boolean;
  handleRefreshNews: () => Promise<void>;
  lastAt: string | null | undefined;
  openDrawer: (drawer: DrawerState) => void;
  companyId: string;
  c: CompanyDetail;
  deliveryPrefs: DeliveryPrefs;
  ctx: CompanyContextResponse;
  feed: FeedResponse;
  hiddenCount: number;
  resetHidden: (companyId?: string) => void;
  showToast: (
    message: string,
    isError?: boolean,
    action?: { label: string; href?: string; onClick?: () => void }
  ) => void;
  setDemo: (demo: boolean) => void;
  demo: boolean;
}

export function RadarOptions({
  moreMenuRef,
  moreMenuOpen,
  setMoreMenuOpen,
  refreshingNews,
  handleRefreshNews,
  lastAt,
  openDrawer,
  companyId,
  c,
  deliveryPrefs,
  ctx,
  feed,
  hiddenCount,
  resetHidden,
  showToast,
  setDemo,
  demo,
}: RadarOptionsProps) {
  return (
    <div className="menu" ref={moreMenuRef}>
      <button
        className="act act--more act--icon"
        id="menuBtn"
        type="button"
        aria-haspopup="true"
        aria-expanded={moreMenuOpen}
        aria-label="Дополнительные действия"
        title="Дополнительные действия"
        onClick={() => setMoreMenuOpen((v) => !v)}
      >
        <MoreHorizontal size={18} aria-hidden="true" />
      </button>
      {moreMenuOpen && (
        <div className="menu__panel" id="menuPanel" role="menu">
          <button
            className="menu__item"
            id="refreshNews"
            type="button"
            role="menuitem"
            disabled={refreshingNews}
            onClick={() => {
              setMoreMenuOpen(false);
              handleRefreshNews();
            }}
          >
            <span className="menu__item-main">
              <RefreshCw size={15} aria-hidden="true" />
              {refreshingNews ? "Обновляю новости…" : "Обновить новости"}
            </span>
            {lastAt && !refreshingNews && (
              <span className="muted small">{String(lastAt).slice(11, 16)}</span>
            )}
          </button>

          <button
            className="menu__item"
            type="button"
            role="menuitem"
            onClick={() => {
              setMoreMenuOpen(false);
              openDrawer({
                kind: "profile_refine",
                title: "Уточнить профиль бизнеса",
                profileCompanyId: companyId,
              });
            }}
          >
            <span className="menu__item-main">
              <SlidersHorizontal size={15} aria-hidden="true" />
              Уточнить профиль бизнеса
            </span>
            {c.has_user_overrides && <span className="muted small">уточнено</span>}
          </button>

          <button
            className="menu__item"
            type="button"
            role="menuitem"
            onClick={() => {
              setMoreMenuOpen(false);
              openDrawer({
                kind: "delivery",
                title: "Telegram и почта",
              });
            }}
          >
            <span className="menu__item-main">
              <Send size={15} aria-hidden="true" />
              Telegram и почта (демо)
            </span>
            {(deliveryPrefs.telegramEnabled || deliveryPrefs.emailEnabled) && (
              <span className="muted small">{deliveryPrefs.briefTime}</span>
            )}
          </button>

          <button
            className="menu__item"
            type="button"
            role="menuitem"
            onClick={() => {
              setMoreMenuOpen(false);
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
              openDrawer({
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
              });
            }}
          >
            <span className="menu__item-main">
              <Info size={15} aria-hidden="true" />О компании и источниках
            </span>
          </button>

          {hiddenCount > 0 && (
            <button
              className="menu__item"
              type="button"
              role="menuitem"
              onClick={() => {
                setMoreMenuOpen(false);
                resetHidden(companyId);
                showToast("Скрытые новости возвращены");
              }}
            >
              <span className="menu__item-main">
                <RotateCcw size={15} aria-hidden="true" />
                Вернуть скрытые новости
              </span>
              <span className="muted small">{hiddenCount}</span>
            </button>
          )}

          <div className="menu__sep" role="separator" />

          <button
            className="menu__item"
            id="scenarioBtn"
            type="button"
            role="menuitem"
            onClick={() => {
              setMoreMenuOpen(false);
              openDrawer({
                kind: "scenario",
                title: "Сценарий для эксперта",
              });
            }}
          >
            <span className="menu__item-main">
              <Play size={15} aria-hidden="true" />
              Сценарий для эксперта
            </span>
          </button>

          <button
            className="menu__item"
            type="button"
            role="menuitem"
            onClick={() => {
              setMoreMenuOpen(false);
              setDemo(!demo);
            }}
          >
            <span className="menu__item-main">
              <Eye size={15} aria-hidden="true" />
              {demo ? "Скрыть демо-события" : "Показать демо-события"}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
