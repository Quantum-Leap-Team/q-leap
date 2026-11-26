import { Send, SlidersHorizontal } from "lucide-react";
import type { CompanyDetail } from "../../types/api";
import type { DrawerState, DeliveryPrefs } from "../../store/useAppStore";

interface RadarSetupProps {
  openDrawer: (drawer: DrawerState) => void;
  companyId: string;
  c: CompanyDetail;
  deliveryPrefs: DeliveryPrefs;
}

export function RadarSetup({ openDrawer, companyId, c, deliveryPrefs }: RadarSetupProps) {
  return (
    <section className="w radar-setup">
      <div className="w__head">
        <h3>Настройка радара</h3>
      </div>
      <div className="radar-setup__list">
        <button
          type="button"
          className="radar-setup__row"
          onClick={() =>
            openDrawer({
              kind: "profile_refine",
              title: "Уточнить профиль бизнеса",
              profileCompanyId: companyId,
            })
          }
        >
          <span className="radar-setup__ico">
            <SlidersHorizontal size={16} aria-hidden="true" />
          </span>
          <span className="radar-setup__txt">
            <b>Уточнить профиль бизнеса</b>
            <small>
              {c.has_user_overrides
                ? "Уточнено вами — скоринг пересчитан"
                : "География, валюты, финансирование, затраты"}
            </small>
          </span>
          <span className={`radar-setup__pill ${c.has_user_overrides ? "is-on" : ""}`}>
            {c.has_user_overrides ? "Уточнено" : "Настроить"}
          </span>
        </button>

        <button
          type="button"
          className="radar-setup__row"
          onClick={() =>
            openDrawer({
              kind: "delivery",
              title: "Telegram и почта",
            })
          }
        >
          <span className="radar-setup__ico radar-setup__ico--tg">
            <Send size={15} aria-hidden="true" />
          </span>
          <span className="radar-setup__txt">
            <b>Telegram и почта</b>
            <small>
              {deliveryPrefs.telegramEnabled || deliveryPrefs.emailEnabled
                ? `Утренняя сводка в ${deliveryPrefs.briefTime} (демо)`
                : "Утренняя сводка и срочные риски"}
            </small>
          </span>
          <span
            className={`radar-setup__pill ${
              deliveryPrefs.telegramEnabled || deliveryPrefs.emailEnabled ? "is-on" : ""
            }`}
          >
            {deliveryPrefs.telegramEnabled || deliveryPrefs.emailEnabled ? "Вкл" : "Демо"}
          </span>
        </button>
      </div>
    </section>
  );
}
