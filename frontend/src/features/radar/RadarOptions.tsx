import {
  Search,
  Settings2,
  RefreshCw,
  RotateCcw,
  Send,
  SlidersHorizontal,
} from "lucide-react";
import type { Dispatch, SetStateAction, MutableRefObject } from "react";
import type { CompanyDetail } from "../../types/api";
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
  hiddenCount: number;
  resetHidden: (companyId?: string) => void;
  showToast: (
    message: string,
    isError?: boolean,
    action?: { label: string; href?: string; onClick?: () => void }
  ) => void;
  setDemo: (demo: boolean) => void;
  demo: boolean;
  onToggleOwn?: () => void;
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
  hiddenCount,
  resetHidden,
  showToast,
  onToggleOwn,
}: RadarOptionsProps) {
  return (
    <div className="menu" ref={moreMenuRef}>
      <button
        className="act act--more"
        id="menuBtn"
        type="button"
        aria-haspopup="true"
        aria-expanded={moreMenuOpen}
        aria-label="Дополнительные действия"
        title="Дополнительные действия"
        onClick={() => setMoreMenuOpen((v) => !v)}
      >
        <Settings2 size={17} aria-hidden="true" />
        Ещё
      </button>
      {moreMenuOpen && (
        <div className="menu__panel" id="menuPanel" role="menu">
          {onToggleOwn && (
            <button
              className="menu__item"
              id="ownToggle"
              type="button"
              role="menuitem"
              onClick={() => {
                setMoreMenuOpen(false);
                onToggleOwn();
              }}
            >
              <span className="menu__item-main">
                <Search size={15} aria-hidden="true" />
                Проверить свою новость
              </span>
            </button>
          )}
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
        </div>
      )}
    </div>
  );
}
