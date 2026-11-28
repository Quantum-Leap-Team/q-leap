import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../../../api/client";
import type { CompanyContextResponse, ProfileOverrides } from "../../../types/api";
import { useAppStore } from "../../../store/useAppStore";

const KEY_COST_OPTIONS: Array<[string, string]> = [
  ["logistics", "Логистика и перевозки"],
  ["metals", "Сырьё и металлы"],
  ["energy_fuel", "Топливо и энергия"],
  ["labor", "Зарплаты и кадры"],
  ["tax_burden", "Налоги и сборы"],
  ["import_costs", "Оборудование"],
  ["compliance_legal", "Маркировка и комплаенс"],
  ["cyber_risk", "Кибербезопасность и ИТ"],
];

const TRADE_MODE_OPTIONS: Array<["domestic" | "import" | "export" | "both", string]> = [
  ["domestic", "Только РФ"],
  ["import", "Импорт"],
  ["export", "Экспорт"],
  ["both", "Импорт и экспорт"],
];

const CURRENCY_OPTIONS: Array<[string, string]> = [
  ["usd_eur", "USD / EUR"],
  ["cny", "Юань (CNY)"],
  ["other_fx", "Другие (AED, KZT, TRY…)"],
];

const COUNTRY_PRESETS: string[] = [
  "Китай",
  "Турция",
  "Казахстан",
  "Беларусь",
  "ОАЭ",
  "Индия",
  "Европа",
];

export const ProfileRefineDrawerContent: React.FC<{ companyId: string }> = ({
  companyId,
}) => {
  const queryClient = useQueryClient();
  const closeDrawer = useAppStore((s) => s.closeDrawer);
  const showToast = useAppStore((s) => s.showToast);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [ctx, setCtx] = useState<CompanyContextResponse | null>(null);
  const [customCountry, setCustomCountry] = useState("");
  const [form, setForm] = useState<ProfileOverrides>({
    has_credit: false,
    floating_rate: false,
    has_deposits: false,
    trade_mode: "domestic",
    currencies: [],
    trade_countries: [],
    import_share_pct: 25,
    key_costs: [],
    note: "",
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    api<CompanyContextResponse>(
      `/api/v2/companies/${encodeURIComponent(companyId)}/context`
    )
      .then((c) => {
        if (!active) return;
        setCtx(c);
        const flags = (c.company.profile_flags || {}) as Record<string, unknown>;
        const ovr = c.company.user_overrides || {};
        const initHasFts = ovr.has_fts ?? Boolean(flags.has_fts);
        const initRole = flags.fts_role_assumed;
        const initMode: "domestic" | "import" | "export" | "both" =
          ovr.trade_mode ||
          (initHasFts ? (initRole === "exporter" ? "export" : "import") : "domestic");
        const initCountries =
          ovr.trade_countries && ovr.trade_countries.length
            ? ovr.trade_countries
            : c.company.fts_countries || [];
        const initCurrencies =
          ovr.currencies && ovr.currencies.length
            ? ovr.currencies
            : initHasFts
              ? [...(Boolean(flags.has_china_fts) ? ["cny"] : []), "usd_eur"]
              : [];
        setForm({
          has_credit: ovr.has_credit ?? Boolean(flags.has_credit),
          floating_rate: ovr.floating_rate ?? Boolean(flags.floating_rate),
          has_deposits: ovr.has_deposits ?? Boolean(flags.has_deposits),
          trade_mode: initMode,
          currencies: initCurrencies,
          trade_countries: initCountries,
          import_share_pct: ovr.import_share_pct ?? 25,
          fx_revenue_share_pct: ovr.fx_revenue_share_pct ?? 30,
          key_costs: ovr.key_costs ?? [],
          note: ovr.note ?? "",
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [companyId]);

  const toggleItem = (
    field: "key_costs" | "currencies" | "trade_countries",
    val: string
  ) => {
    setForm((prev) => {
      const cur = prev[field] || [];
      const next = cur.includes(val) ? cur.filter((x) => x !== val) : [...cur, val];
      return { ...prev, [field]: next };
    });
  };

  const addCustomCountry = () => {
    const v = customCountry.trim();
    if (!v) return;
    setForm((prev) => {
      const cur = prev.trade_countries || [];
      if (cur.some((x) => x.toLowerCase() === v.toLowerCase())) return prev;
      return { ...prev, trade_countries: [...cur, v] };
    });
    setCustomCountry("");
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const isDomestic = form.trade_mode === "domestic";
      const hasImport = form.trade_mode === "import" || form.trade_mode === "both";
      const hasExport = form.trade_mode === "export" || form.trade_mode === "both";
      const payload: ProfileOverrides = {
        has_credit: form.has_credit,
        floating_rate: form.floating_rate,
        has_deposits: form.has_deposits,
        trade_mode: form.trade_mode,
        currencies: isDomestic ? [] : form.currencies || [],
        trade_countries: isDomestic ? [] : form.trade_countries || [],
        import_share_pct: hasImport ? form.import_share_pct : undefined,
        fx_revenue_share_pct: hasExport ? form.fx_revenue_share_pct : undefined,
        key_costs: form.key_costs || [],
        note: form.note || "",
      };
      await api(`/api/v2/companies/${encodeURIComponent(companyId)}/profile-overrides`, {
        method: "PUT",
        body: payload,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["feed"] }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
        queryClient.invalidateQueries({ queryKey: ["company-context"] }),
        queryClient.invalidateQueries({ queryKey: ["portfolio"] }),
        queryClient.invalidateQueries({ queryKey: ["portfolio-strip"] }),
      ]);
      closeDrawer();
      showToast("Профиль бизнеса уточнён — лента и риски пересчитаны");
    } catch (e) {
      showToast((e as Error).message, true);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      await api(`/api/v2/companies/${encodeURIComponent(companyId)}/profile-overrides`, {
        method: "PUT",
        body: {},
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["feed"] }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
        queryClient.invalidateQueries({ queryKey: ["company-context"] }),
        queryClient.invalidateQueries({ queryKey: ["portfolio"] }),
        queryClient.invalidateQueries({ queryKey: ["portfolio-strip"] }),
      ]);
      closeDrawer();
      showToast("Уточнения сброшены к данным банка");
    } catch (e) {
      showToast((e as Error).message, true);
    } finally {
      setSaving(false);
    }
  };

  const allCountryOptions = Array.from(
    new Set([...COUNTRY_PRESETS, ...(form.trade_countries || [])])
  );

  return (
    <div className="pref">
      <div className="small muted">Персонализация радара</div>
      <h2 id="drawerTitle">Уточнить профиль бизнеса</h2>
      <p className="small muted">
        Укажите то, чего банк может не видеть: кредиты в других банках, географию поставок,
        валюты расчётов и ключевые статьи затрат. Лента и рекомендации сразу перестроятся
        под эти данные.
      </p>

      {loading ? (
        <div className="skeleton-row" style={{ marginTop: 12 }} />
      ) : (
        <>
          {ctx && (
            <div className="pref__known">
              <b>{ctx.company.id}</b>
              <div className="small muted">
                ОКВЭД {ctx.company.okved_code || "н/д"} — {ctx.company.okved}
              </div>
              <div className="small muted">
                Продукты в банке:{" "}
                {ctx.company.products?.length
                  ? ctx.company.products.join(", ")
                  : "не зафиксированы"}
              </div>
            </div>
          )}

          <div className="pref__group">
            <div className="panel__title">География и валюты работы</div>
            <div className="pref__modes" role="radiogroup" aria-label="Направление работы">
              {TRADE_MODE_OPTIONS.map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  role="radio"
                  aria-checked={form.trade_mode === val}
                  className={`pref__chip ${form.trade_mode === val ? "is-on" : ""}`}
                  onClick={() => setForm((p) => ({ ...p, trade_mode: val }))}
                >
                  {label}
                </button>
              ))}
            </div>

            {form.trade_mode !== "domestic" && (
              <>
                <div className="pref__sublbl">Валюты расчётов</div>
                <div className="pref__chips">
                  {CURRENCY_OPTIONS.map(([code, label]) => {
                    const on = (form.currencies || []).includes(code);
                    return (
                      <button
                        key={code}
                        type="button"
                        className={`pref__chip ${on ? "is-on" : ""}`}
                        onClick={() => toggleItem("currencies", code)}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                <div className="pref__sublbl">Страны-партнёры</div>
                <div className="pref__chips">
                  {allCountryOptions.map((country) => {
                    const on = (form.trade_countries || []).includes(country);
                    return (
                      <button
                        key={country}
                        type="button"
                        className={`pref__chip ${on ? "is-on" : ""}`}
                        onClick={() => toggleItem("trade_countries", country)}
                      >
                        {country}
                      </button>
                    );
                  })}
                </div>

                <div className="pref__add-row">
                  <input
                    className="alfa-input"
                    placeholder="Другая страна (например, Узбекистан)…"
                    value={customCountry}
                    onChange={(e) => setCustomCountry(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addCustomCountry();
                      }
                    }}
                  />
                  <button
                    className="btn btn--ghost btn--small"
                    type="button"
                    onClick={addCustomCountry}
                  >
                    Добавить
                  </button>
                </div>

                {(form.trade_mode === "import" || form.trade_mode === "both") && (
                  <div className="pref__slider">
                    <div className="pref__slider-head">
                      <span className="small">Примерная доля импорта в закупках</span>
                      <b>{form.import_share_pct ?? 25}%</b>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={100}
                      step={5}
                      value={form.import_share_pct ?? 25}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          import_share_pct: Number(e.target.value),
                        }))
                      }
                    />
                  </div>
                )}

                {(form.trade_mode === "export" || form.trade_mode === "both") && (
                  <div className="pref__slider">
                    <div className="pref__slider-head">
                      <span className="small">Примерная доля валютной выручки</span>
                      <b>{form.fx_revenue_share_pct ?? 30}%</b>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={100}
                      step={5}
                      value={form.fx_revenue_share_pct ?? 30}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          fx_revenue_share_pct: Number(e.target.value),
                        }))
                      }
                    />
                  </div>
                )}
              </>
            )}
          </div>

          <div className="pref__group">
            <div className="panel__title">Финансирование</div>
            <label className="pref__check">
              <input
                type="checkbox"
                checked={Boolean(form.has_credit)}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    has_credit: e.target.checked,
                    floating_rate: e.target.checked ? p.floating_rate : false,
                  }))
                }
              />
              <span>
                <b>Есть кредиты или лизинг</b>
                <small>Включая финансирование в других банках</small>
              </span>
            </label>
            <label className="pref__check">
              <input
                type="checkbox"
                checked={Boolean(form.floating_rate)}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    floating_rate: e.target.checked,
                    has_credit: e.target.checked ? true : p.has_credit,
                  }))
                }
              />
              <span>
                <b>Есть кредиты с плавающей ставкой</b>
                <small>Усиливает приоритет новостей по ключевой ставке ЦБ</small>
              </span>
            </label>
            <label className="pref__check">
              <input
                type="checkbox"
                checked={Boolean(form.has_deposits)}
                onChange={(e) => setForm((p) => ({ ...p, has_deposits: e.target.checked }))}
              />
              <span>
                <b>Размещаем свободные остатки (депозиты / овернайт)</b>
                <small>Подсвечивает возможности размещения при высоких ставках</small>
              </span>
            </label>
          </div>

          <div className="pref__group">
            <div className="panel__title">Что сильнее всего влияет на бизнес</div>
            <div className="pref__chips">
              {KEY_COST_OPTIONS.map(([code, label]) => {
                const on = (form.key_costs || []).includes(code);
                return (
                  <button
                    key={code}
                    type="button"
                    className={`pref__chip ${on ? "is-on" : ""}`}
                    onClick={() => toggleItem("key_costs", code)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pref__group">
            <label className="panel__title" htmlFor="prefNote">
              Короткий комментарий (опционально)
            </label>
            <input
              id="prefNote"
              className="alfa-input"
              maxLength={300}
              placeholder="Например: пик закупок в Q4, важна маркировка Честный ЗНАК"
              value={form.note || ""}
              onChange={(e) => setForm((p) => ({ ...p, note: e.target.value }))}
            />
          </div>

          <div className="req-btns">
            {ctx?.company.has_user_overrides && (
              <button
                className="btn btn--ghost"
                type="button"
                disabled={saving}
                onClick={handleReset}
              >
                Сбросить
              </button>
            )}
            <button className="btn" type="button" disabled={saving} onClick={handleSave}>
              {saving ? "Пересчитываю…" : "Сохранить и пересчитать"}
            </button>
          </div>
        </>
      )}
    </div>
  );
};
