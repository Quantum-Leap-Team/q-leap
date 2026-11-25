import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Mail, Send, SlidersHorizontal, X } from "lucide-react";
import { api, track } from "../../api/client";
import type {
  BankRequestRecord,
  CompanyContextResponse,
  CounterpartyDetailResponse,
  FxPayment,
  FeedResponse,
  ProfileOverrides,
  ScenarioSession,
  TaskRecord,
} from "../../types/api";
import {
  bestSentence,
  daysTo,
  EV_TYPE_LABELS,
  fmtDate,
  fmtDateTime,
  plural,
  safeUrl,
  short,
  unent,
} from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";

const REQ_KIND_LABELS: Record<string, string> = {
  manager: "Обсудить с менеджером",
  callback: "Заказать обратный звонок",
  application: "Оставить заявку",
};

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

const TRADE_MODE_OPTIONS: Array<
  ["domestic" | "import" | "export" | "both", string]
> = [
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

const ProfileRefineDrawerContent: React.FC<{ companyId: string }> = ({
  companyId,
}) => {
  const queryClient = useQueryClient();
  const closeDrawer = useAppStore((s) => s.closeDrawer);
  const showToast = useAppStore((s) => s.showToast);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [ctx, setCtx] = useState<CompanyContextResponse | null>(null);
  const [customCountry, setCustomCountry] = useState("");
  const [payment, setPayment] = useState({ amount: "", currency: "CNY" as FxPayment["currency"], due: "", baseRate: "", alertPct: "" });
  const [form, setForm] = useState<ProfileOverrides>({
    has_credit: false,
    floating_rate: false,
    has_deposits: false,
    trade_mode: "domestic",
    currencies: [],
    trade_countries: [],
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
          (initHasFts
            ? initRole === "exporter"
              ? "export"
              : "import"
            : "domestic");
        const initCountries =
          ovr.trade_countries && ovr.trade_countries.length
            ? ovr.trade_countries
            : c.company.fts_countries || [];
        const initCurrencies =
          ovr.currencies && ovr.currencies.length
            ? ovr.currencies
            : initHasFts
            ? [
                ...(Boolean(flags.has_china_fts) ? ["cny"] : []),
                "usd_eur",
              ]
            : [];
        setPayment({
          amount: ovr.next_fx_payment?.amount.toString() ?? "",
          currency: ovr.next_fx_payment?.currency ?? "CNY",
          due: ovr.next_fx_payment?.due ?? "",
          baseRate: ovr.next_fx_payment?.base_rate.toString() ?? "",
          alertPct: ovr.next_fx_payment?.alert_pct?.toString() ?? "",
        });
        setForm({
          has_credit: ovr.has_credit ?? Boolean(flags.has_credit),
          floating_rate: ovr.floating_rate ?? Boolean(flags.floating_rate),
          has_deposits: ovr.has_deposits ?? Boolean(flags.has_deposits),
          trade_mode: initMode,
          currencies: initCurrencies,
          trade_countries: initCountries,
          import_share_pct: ovr.import_share_pct,
          fx_revenue_share_pct: ovr.fx_revenue_share_pct,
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
      const next = cur.includes(val)
        ? cur.filter((x) => x !== val)
        : [...cur, val];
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
      const hasImport =
        form.trade_mode === "import" || form.trade_mode === "both";
      const hasExport =
        form.trade_mode === "export" || form.trade_mode === "both";
      const hasPayment = Boolean(payment.amount || payment.baseRate || payment.due || payment.alertPct);
      const amount = Number(payment.amount);
      const baseRate = Number(payment.baseRate);
      const alertPct = payment.alertPct === "" ? undefined : Number(payment.alertPct);
      if (alertPct !== undefined && !(alertPct >= 1.5 && alertPct <= 50)) {
        showToast("Порог уведомления должен быть от 1,5% до 50%", true);
        return;
      }
      if (hasPayment && (!(amount > 0) || !(baseRate > 0) || !payment.due)) {
        showToast("Укажите сумму, дату и базовый курс валютного платежа", true);
        return;
      }
      const payload: ProfileOverrides = {
        has_credit: form.has_credit,
        floating_rate: form.floating_rate,
        has_deposits: form.has_deposits,
        trade_mode: form.trade_mode,
        currencies: isDomestic ? [] : form.currencies || [],
        trade_countries: isDomestic ? [] : form.trade_countries || [],
        import_share_pct: hasImport ? form.import_share_pct : undefined,
        fx_revenue_share_pct: hasExport ? form.fx_revenue_share_pct : undefined,
        next_fx_payment: hasPayment ? {
          amount, currency: payment.currency, due: payment.due, base_rate: baseRate, alert_pct: alertPct,
        } : undefined,
        key_costs: form.key_costs || [],
        note: form.note || "",
      };
      await api(
        `/api/v2/companies/${encodeURIComponent(companyId)}/profile-overrides`,
        {
          method: "PUT",
          body: payload,
        }
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["feed"] }),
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
      await api(
        `/api/v2/companies/${encodeURIComponent(companyId)}/profile-overrides`,
        {
          method: "PUT",
          body: {},
        }
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["feed"] }),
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
        Укажите то, чего банк может не видеть: кредиты в других банках,
        географию поставок, валюты расчётов и ключевые статьи затрат. Лента и
        рекомендации сразу перестроятся под эти данные.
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
                  <label>Доля импорта в закупках, %
                    <input className="alfa-input" type="number" min={0} max={100} step={1} placeholder="Не указана"
                      value={form.import_share_pct ?? ""} onChange={(e) => {
                        const value = e.target.value === "" ? undefined : e.target.valueAsNumber;
                        setForm((p) => ({ ...p, import_share_pct: value }));
                      }} />
                  </label>
                )}
                {(form.trade_mode === "export" || form.trade_mode === "both") && (
                  <label>Доля валютной выручки, %
                    <input className="alfa-input" type="number" min={0} max={100} step={1} placeholder="Не указана"
                      value={form.fx_revenue_share_pct ?? ""} onChange={(e) => {
                        const value = e.target.value === "" ? undefined : e.target.valueAsNumber;
                        setForm((p) => ({ ...p, fx_revenue_share_pct: value }));
                      }} />
                  </label>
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
                onChange={(e) =>
                  setForm((p) => ({ ...p, has_deposits: e.target.checked }))
                }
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

          <fieldset className="pref__group business-brief__task">
            <legend>Ближайший валютный платёж</legend>
            <p className="small muted">Можно оставить пустым. Данные используются для сценарного расчёта в брифе.</p>
            <label>Сумма<input className="alfa-input" type="number" min="0.01" step="any" value={payment.amount}
              onChange={(e) => setPayment({ ...payment, amount: e.target.value })} /></label>
            <label>Валюта<select className="alfa-input" value={payment.currency}
              onChange={(e) => setPayment({ ...payment, currency: e.target.value as FxPayment["currency"] })}>
              <option value="CNY">CNY</option><option value="USD">USD</option><option value="EUR">EUR</option>
            </select></label>
            <label>Дата платежа<input className="alfa-input" type="date" value={payment.due}
              onChange={(e) => setPayment({ ...payment, due: e.target.value })} /></label>
            <label>Базовый курс, ₽ за единицу валюты<input className="alfa-input" type="number" min="0.0001" step="any"
              value={payment.baseRate} onChange={(e) => setPayment({ ...payment, baseRate: e.target.value })} /></label>
            <label>Порог изменения курса ЦБ за неделю, % (необязательно)
              <input className="alfa-input" type="number" min={1.5} max={50} step="any" placeholder="Уведомления выключены"
                value={payment.alertPct} onChange={(e) => setPayment({ ...payment, alertPct: e.target.value })} />
            </label>
            <p className="small muted">Сигнал появится в колокольчике при обновлении радара.</p>
            {Boolean(payment.amount || payment.due || payment.baseRate || payment.alertPct) && (
              <button className="btn btn--ghost btn--small" type="button"
                onClick={() => setPayment({ amount: "", currency: "CNY", due: "", baseRate: "", alertPct: "" })}>Очистить платёж</button>
            )}
          </fieldset>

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
              onChange={(e) =>
                setForm((p) => ({ ...p, note: e.target.value }))
              }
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
            <button
              className="btn"
              type="button"
              disabled={saving}
              onClick={handleSave}
            >
              {saving ? "Пересчитываю…" : "Сохранить и пересчитать"}
            </button>
          </div>
        </>
      )}
    </div>
  );
};

const DeliveryDrawerContent: React.FC = () => {
  const companyId = useAppStore((s) => s.companyId);
  const role = useAppStore((s) => s.role);
  const period = useAppStore((s) => s.period);
  const demo = useAppStore((s) => s.demo);
  const me = useAppStore((s) => s.me);
  const deliveryPrefs = useAppStore((s) => s.deliveryPrefs);
  const setDeliveryPrefs = useAppStore((s) => s.setDeliveryPrefs);
  const addNote = useAppStore((s) => s.addNote);
  const closeDrawer = useAppStore((s) => s.closeDrawer);
  const showToast = useAppStore((s) => s.showToast);

  const [draft, setDraft] = useState(deliveryPrefs);
  const [topItems, setTopItems] = useState<FeedResponse["items"]>([]);
  const [riskIdx, setRiskIdx] = useState<number | null>(null);

  const comp = me?.companies?.find((c) => c.id === companyId);
  const compName = comp?.demo_label || comp?.okved || companyId;

  useEffect(() => {
    setDraft(deliveryPrefs);
  }, [deliveryPrefs]);

  useEffect(() => {
    if (!companyId) return;
    let active = true;
    api<FeedResponse>(
      `/api/v2/feed?company_id=${encodeURIComponent(
        companyId
      )}&role=${role}&limit=5&demo=${demo}&period=${period}`
    )
      .then((f) => {
        if (!active) return;
        setTopItems(f.items.slice(0, 3));
        setRiskIdx(f.risk?.index ?? null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [companyId, role, demo, period]);

  const handleSave = () => {
    setDeliveryPrefs(draft);
    closeDrawer();
    const channels = [
      draft.telegramEnabled && `Telegram (${draft.telegramHandle || "@user"})`,
      draft.emailEnabled && `почту (${draft.emailAddress || "email"})`,
    ].filter(Boolean);
    showToast(
      channels.length
        ? `Доставка настроена: ${channels.join(" и ")} (демо)`
        : "Доставка отключена"
    );
  };

  const handleTestSend = () => {
    setDeliveryPrefs(draft);
    const ch = draft.telegramEnabled
      ? `Telegram ${draft.telegramHandle || "@user"}`
      : draft.emailEnabled
      ? draft.emailAddress || "почту"
      : "выбранный канал";
    addNote(
      `Демо-брифинг отправлен в ${ch}: ${topItems.length || 3} главных события для ${short(compName, 40)}`,
      "#/radar"
    );
    showToast(`Тестовый утренний брифинг отправлен в ${ch} (демо)`);
  };

  return (
    <div className="pref">
      <div className="deliv__head-badge">Демо-режим доставки</div>
      <h2 id="drawerTitle">Telegram и почта</h2>
      <p className="small muted">
        Утренняя сводка в 3 пункта и мгновенные сигналы по критичным рискам —
        чтобы не заходить в интернет-банк каждый день. В прототипе работает как
        интерактивный макет с живыми событиями вашей компании.
      </p>

      <div className="pref__group">
        <div className="panel__title">Каналы доставки</div>
        <div className="deliv__channel">
          <label className="pref__check">
            <input
              type="checkbox"
              checked={draft.telegramEnabled}
              onChange={(e) =>
                setDraft((p) => ({ ...p, telegramEnabled: e.target.checked }))
              }
            />
            <span>
              <b>Telegram-бот @AlfaBusinessRadarBot</b>
              <small>Утренняя сводка и срочные риски с переходом сразу в разбор</small>
            </span>
          </label>
          {draft.telegramEnabled && (
            <input
              className="alfa-input deliv__input"
              placeholder="@username в Telegram"
              value={draft.telegramHandle}
              onChange={(e) =>
                setDraft((p) => ({ ...p, telegramHandle: e.target.value }))
              }
            />
          )}
        </div>

        <div className="deliv__channel">
          <label className="pref__check">
            <input
              type="checkbox"
              checked={draft.emailEnabled}
              onChange={(e) =>
                setDraft((p) => ({ ...p, emailEnabled: e.target.checked }))
              }
            />
            <span>
              <b>Электронная почта</b>
              <small>Краткий PDF-дайджест и список срочных действий</small>
            </span>
          </label>
          {draft.emailEnabled && (
            <input
              className="alfa-input deliv__input"
              type="email"
              placeholder="cfo@company.ru"
              value={draft.emailAddress}
              onChange={(e) =>
                setDraft((p) => ({ ...p, emailAddress: e.target.value }))
              }
            />
          )}
        </div>
      </div>

      <div className="pref__group">
        <div className="panel__title">Расписание утренней сводки</div>
        <div className="deliv__row">
          <select
            className="alfa-input"
            value={draft.briefSchedule}
            onChange={(e) =>
              setDraft((p) => ({
                ...p,
                briefSchedule: e.target.value as "weekdays" | "monday",
              }))
            }
          >
            <option value="weekdays">Каждый будний день</option>
            <option value="monday">По понедельникам</option>
          </select>
          <select
            className="alfa-input"
            value={draft.briefTime}
            onChange={(e) =>
              setDraft((p) => ({
                ...p,
                briefTime: e.target.value as "08:00" | "08:30" | "09:00",
              }))
            }
          >
            <option value="08:00">в 08:00 МСК</option>
            <option value="08:30">в 08:30 МСК</option>
            <option value="09:00">в 09:00 МСК</option>
          </select>
        </div>
      </div>

      <div className="pref__group">
        <div className="panel__title">Срочные алерты в течение дня</div>
        <label className="pref__check">
          <input
            type="checkbox"
            checked={draft.urgentRisks}
            onChange={(e) =>
              setDraft((p) => ({ ...p, urgentRisks: e.target.checked }))
            }
          />
          <span>
            <b>Критичные риски (значимость ≥ 70)</b>
            <small>Сразу после обнаружения в новостном потоке</small>
          </span>
        </label>
        <label className="pref__check">
          <input
            type="checkbox"
            checked={draft.counterpartyAlerts}
            onChange={(e) =>
              setDraft((p) => ({ ...p, counterpartyAlerts: e.target.checked }))
            }
          />
          <span>
            <b>События по ключевым поставщикам и покупателям</b>
            <small>Косвенные риски через платёжный граф компании</small>
          </span>
        </label>
        <label className="pref__check">
          <input
            type="checkbox"
            checked={draft.macroShockAlerts}
            onChange={(e) =>
              setDraft((p) => ({ ...p, macroShockAlerts: e.target.checked }))
            }
          />
          <span>
            <b>Резкое движение ставки ЦБ или курса (&gt; 2%)</b>
            <small>Автоматическая оценка эффекта в млн ₽</small>
          </span>
        </label>
      </div>

      <div className="deliv__preview">
        <div className="deliv__preview-top">
          <span className="deliv__bot-ava" aria-hidden="true">
            A
          </span>
          <div>
            <b>Альфа-Бизнес Радар</b>
            <div className="small muted">
              Превью утреннего сообщения в {draft.briefTime}
            </div>
          </div>
        </div>
        <div className="deliv__msg">
          <div className="deliv__msg-title">
            ☀️ Утренний радар для «{short(compName, 38)}»
          </div>
          {riskIdx !== null && (
            <div className="small muted" style={{ marginBottom: 6 }}>
              Индекс риска за период: <b>{riskIdx}/100</b>
            </div>
          )}
          <ol className="deliv__msg-list">
            {topItems.length ? (
              topItems.map((it) => (
                <li key={it.event.id}>
                  <b>
                    {it.impact === "risk"
                      ? "🔴"
                      : it.impact === "opportunity"
                      ? "🟢"
                      : "⚪"}{" "}
                    {short(unent(it.event.title), 78)}
                  </b>
                  <span className="muted"> ({it.relevance}/100)</span>
                </li>
              ))
            ) : (
              <li>Критичных событий за последние сутки не зафиксировано.</li>
            )}
          </ol>
          <div className="deliv__msg-cta">Открыть полный разбор в Альфа-Бизнесе →</div>
        </div>
      </div>

      <div className="req-btns">
        <button
          className="btn btn--ghost"
          type="button"
          disabled={!draft.telegramEnabled && !draft.emailEnabled}
          onClick={handleTestSend}
        >
          <Send size={14} aria-hidden="true" />
          <span>Отправить тест (демо)</span>
        </button>
        <button className="btn" type="button" onClick={handleSave}>
          Сохранить
        </button>
      </div>
    </div>
  );
};

const SCENARIO_STATUS: Record<string, [string, string]> = {
  waiting: ["Ожидает", "muted"],
  processing: ["Обрабатывается", "watch"],
  ready: ["Разбор готов", "opportunity"],
  merged: ["Повтор — склеен", "muted"],
  noise: ["Не про бизнес", "muted"],
  error: ["Ошибка", "risk"],
};

const ScenarioDrawerContent: React.FC = () => {
  const queryClient = useQueryClient();
  const role = useAppStore((s) => s.role);
  const setDemo = useAppStore((s) => s.setDemo);
  const closeDrawer = useAppStore((s) => s.closeDrawer);
  const [session, setSession] = useState<ScenarioSession | null>(null);
  const [seenArrived, setSeenArrived] = useState(-1);

  useEffect(() => {
    let active = true;
    api<{ session: ScenarioSession | null }>("/api/v2/scenario")
      .then((r) => {
        if (active) setSession(r.session);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!session?.running) return;
    const timer = setTimeout(async () => {
      try {
        const r = await api<{ session: ScenarioSession | null }>(
          "/api/v2/scenario"
        );
        setSession(r.session);
        if (r.session && r.session.arrived !== seenArrived) {
          setSeenArrived(r.session.arrived);
          queryClient.invalidateQueries({ queryKey: ["feed"] });
        }
      } catch {
        // ignore
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [session, seenArrived, queryClient]);

  const handleStart = async () => {
    setDemo(true);
    setSeenArrived(-1);
    const s = await api<ScenarioSession>("/api/v2/scenario/start", {
      method: "POST",
      body: { role },
    });
    setSession(s);
    queryClient.invalidateQueries({ queryKey: ["feed"] });
  };

  const handleStop = async () => {
    await api("/api/v2/scenario/stop", { method: "POST", body: {} });
    setSession(null);
    queryClient.invalidateQueries({ queryKey: ["feed"] });
  };

  return (
    <div>
      <h2 id="drawerTitle">Сценарий для эксперта</h2>
      <p className="small">
        За ~30 секунд в систему поступят тестовые новости, составленные под темы
        ваших компаний, новость не про бизнес и повтор первой новости из другого
        источника. Каждая проходит тот же путь, что новость из RSS: классификация
        → склейка повторов → значимость для каждой компании → разбор. Важность и
        выводы не заданы заранее — их считает система; журнал шагов показан
        ниже, лента обновляется сама.
      </p>
      <p className="small muted">
        Новости помечены «Тестовый источник» и видны, пока включены
        демо-события.
      </p>
      <div className="actions" style={{ marginTop: 12 }}>
        <button className="btn" type="button" onClick={handleStart}>
          {session ? "Повторить сценарий" : "Запустить сценарий"}
        </button>
        {session && (
          <button className="act" type="button" onClick={handleStop}>
            Завершить
          </button>
        )}
      </div>

      {session && (
        <div id="scBox" aria-live="polite" style={{ marginTop: 14 }}>
          <p className="small">
            <b>
              {session.arrived} из {session.total}
            </b>{" "}
            новостей поступило
            {session.running ? ", идёт обработка…" : ", сценарий завершён"}
          </p>
          <ol className="sc-list">
            {session.items.map((it, i) => {
              const [label, cls] = SCENARIO_STATUS[it.status] || [
                it.status,
                "muted",
              ];
              return (
                <li key={i} className={`sc-item sc-item--${it.status}`}>
                  <div className="sc-item__head">
                    <span className={`impact impact--${cls}`}>{label}</span>
                    <b>{unent(it.title)}</b>
                  </div>
                  {it.steps?.length ? (
                    <ul className="sc-steps">
                      {it.steps.map((st, j) => (
                        <li key={j} className={st.ok ? "" : "risk"}>
                          <span className="muted">{st.t}</span> {unent(st.text)}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="small muted">
                      поступит через{" "}
                      {Math.max(0, Math.round(it.due_sec - session.elapsed_sec))}{" "}
                      с
                    </div>
                  )}
                  {it.insight_id && (
                    <a
                      href={`#/insight/${it.insight_id}`}
                      onClick={closeDrawer}
                    >
                      Открыть разбор
                    </a>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
};

const CounterpartyDrawerContent: React.FC<{
  companyId: string;
  cpId: string;
}> = ({ companyId, cpId }) => {
  const closeDrawer = useAppStore((s) => s.closeDrawer);
  const period = useAppStore((s) => s.period);
  const demo = useAppStore((s) => s.demo);
  const [data, setData] = useState<CounterpartyDetailResponse | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErr("");
    api<CounterpartyDetailResponse>(
      `/api/v2/companies/${encodeURIComponent(
        companyId
      )}/counterparty/${encodeURIComponent(cpId)}?period=${
        period === "hour" ? "day" : period
      }&demo=${demo}`
    )
      .then((res) => {
        if (active) setData(res);
      })
      .catch((e) => {
        if (active) setErr((e as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [companyId, cpId, period, demo]);

  if (loading) {
    return (
      <div>
        <div className="small muted">Карточка контрагента</div>
        <h2 id="drawerTitle">{cpId}</h2>
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    );
  }

  if (err || !data) {
    return (
      <div>
        <h2 id="drawerTitle">{cpId}</h2>
        <div className="note note--warn">
          {err || "Данные по контрагенту недоступны."}
        </div>
      </div>
    );
  }

  const concBadge =
    data.concentration === "high"
      ? ["Высокая концентрация", "risk"]
      : data.concentration === "medium"
      ? ["Средняя концентрация", "watch"]
      : ["Диверсифицировано", "opportunity"];

  return (
    <div className="cp-drawer">
      <div className="small muted">
        Связь с {data.company_id}, {data.relation}
      </div>
      <h2 id="drawerTitle">{data.id}</h2>
      <div className="cp-meta">
        <span className={`tag tag--${concBadge[1]}`}>{concBadge[0]}</span>
        {data.share_pct != null && (
          <span className="chip">Доля в расчётах: {data.share_pct}%</span>
        )}
      </div>
      <p className="small muted" style={{ margin: "8px 0 12px" }}>
        {data.concentration_note}
      </p>
      <ul className="facts-list facts-list--one">
        <li>
          <span className="k">Отрасль</span>
          <span>
            {data.okved_code ? `${data.okved_code} ` : ""}
            {data.okved}
          </span>
        </li>
        <li>
          <span className="k">Сектор</span>
          <span>{data.section_name}</span>
        </li>
      </ul>

      {data.exposed_factors.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div className="panel__title">Уязвимые макрофакторы</div>
          <div className="chips">
            {data.exposed_factors.map((f) => (
              <span key={f.factor} className="chip" title={f.label}>
                {f.short}, {Math.round(f.weight * 100)}%
              </span>
            ))}
          </div>
        </div>
      )}

      <div style={{ marginTop: 16 }}>
        <div className="panel__title">
          Связанные события ({data.recent_events.length})
        </div>
        {data.recent_events.length > 0 ? (
          <ul className="cp-events">
            {data.recent_events.map((ev) => (
              <li key={ev.id}>
                <a href={`#/event/${ev.id}`} onClick={closeDrawer}>
                  {unent(ev.title)}
                </a>
                <div className="small muted">
                  {ev.source_tag || "Источник"}
                  {ev.published ? `, ${fmtDate(ev.published)}` : ""}
                  {ev.common_factors.length > 0
                    ? `, ${ev.common_factors.join(", ")}`
                    : ""}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">
            За выбранный период прямых рисковых событий по этому контрагенту не
            найдено.
          </p>
        )}
      </div>
    </div>
  );
};

export const GlobalDrawer: React.FC = () => {
  const queryClient = useQueryClient();
  const drawer = useAppStore((s) => s.drawer);
  const openDrawer = useAppStore((s) => s.openDrawer);
  const closeDrawer = useAppStore((s) => s.closeDrawer);
  const deliveryPrefs = useAppStore((s) => s.deliveryPrefs);
  const openChat = useAppStore((s) => s.openChat);
  const me = useAppStore((s) => s.me);
  const role = useAppStore((s) => s.role);
  const roles = useAppStore((s) => s.roles);
  const logout = useAppStore((s) => s.logout);
  const notes = useAppStore((s) => s.notes);
  const readAllNotes = useAppStore((s) => s.readAllNotes);
  const clearNotes = useAppStore((s) => s.clearNotes);
  const tasks = useAppStore((s) => s.tasks);
  const pendingInsights = useAppStore((s) => s.pendingInsights);
  const showToast = useAppStore((s) => s.showToast);
  const setTasksAndRequests = useAppStore((s) => s.setTasksAndRequests);

  const [reqMessage, setReqMessage] = useState("");
  const [reqSubmitting, setReqSubmitting] = useState(false);

  useEffect(() => {
    if (drawer?.kind === "bank_request" && drawer.bankRequest) {
      setReqMessage(drawer.bankRequest.defaultMessage);
    }
    if (drawer?.kind === "notifications") {
      readAllNotes();
    }
  }, [drawer, readAllNotes]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && drawer) closeDrawer();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer, closeDrawer]);

  if (!drawer) return null;

  const renderEvidence = () => {
    const v = drawer.evidence;
    if (!v) return null;
    const rawText = unent(v.text || "");
    const best = drawer.claimText
      ? bestSentence(rawText, drawer.claimText)
      : "";
    const idx = best ? rawText.indexOf(best) : -1;

    return (
      <div>
        <div className="small muted">
          {drawer.evidenceId}, {EV_TYPE_LABELS[v.type] || v.type}
          {v.date ? `, ${v.date}` : ""}
        </div>
        <h2 id="drawerTitle">{unent(v.title)}</h2>
        {v.stale && (
          <div className="note note--warn">
            Отчёт опубликован давно — используйте вывод с осторожностью.
          </div>
        )}
        {v.synthetic && (
          <div className="note">
            Синтетическое демо-событие, не реальная новость.
          </div>
        )}
        {v.type === "bank_research" && (v.view_quotes || []).length > 0 && (
          <>
            <p>
              <b>Позиция банка в фрагменте:</b>
            </p>
            {v.view_quotes?.map((q, i) => (
              <div key={i} className="bank-quote">
                {unent(q)}
              </div>
            ))}
          </>
        )}
        <div className="drawer__text">
          {idx < 0 ? (
            rawText
          ) : (
            <>
              {rawText.slice(0, idx)}
              <mark>{best}</mark>
              {rawText.slice(idx + best.length)}
            </>
          )}
        </div>
        {v.type === "bank_research" && (
          <p className="small muted">
            Фрагмент отчёта Центра макроэкономического анализа Альфа-Банка (OCR).
          </p>
        )}
        {(v.field || v.fields) && (
          <p className="small muted">
            Поля данных: {v.field || (v.fields || []).join(", ")}
          </p>
        )}
        {v.link && (
          <p>
            <a
              className="btn btn--ghost"
              href={safeUrl(v.link)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Открыть первоисточник
            </a>
          </p>
        )}
        {v.event_id && (
          <p>
            <a
              className="btn btn--ghost"
              href={`#/event/${v.event_id}`}
              onClick={closeDrawer}
            >
              Разобрать это событие
            </a>
          </p>
        )}
      </div>
    );
  };

  const renderStory = () => {
    const s = drawer.story;
    if (!s) return null;
    return (
      <div>
        <div className="small muted">{drawer.eyebrow}</div>
        <h2 id="drawerTitle">{s.title}</h2>
        <div className="drawer__text">{s.text}</div>
        <p style={{ marginTop: 16 }}>
          <button
            className="btn"
            type="button"
            onClick={() => {
              closeDrawer();
              openChat(
                `Что означает позиция банка «${s.title}» для нашей компании и что нам стоит сделать?`,
                true
              );
            }}
          >
            Что это значит для моей компании
          </button>
        </p>
      </div>
    );
  };

  const renderUser = () => (
    <div>
      <div className="small muted">Пользователь интернет-банка</div>
      <h2 id="drawerTitle">{me?.user?.name}</h2>
      <p>
        Роль: <b>{roles[role] || me?.role_label}</b>, компаний:{" "}
        {me?.companies?.length || 0}
      </p>
      <p className="small muted">{me?.auth}</p>
      <p style={{ marginTop: 16 }}>
        <button
          className="btn"
          type="button"
          onClick={() => {
            closeDrawer();
            logout();
          }}
        >
          Сменить пользователя
        </button>
      </p>
    </div>
  );

  const renderCompanyInfo = () => {
    const ci = drawer.companyInfo;
    if (!ci) return null;
    return (
      <div>
        <div className="small muted">Бизнес-радар</div>
        <h2 id="drawerTitle">
          {ci.companyId}, {short(ci.okved, 80)}
        </h2>
        <ul className="facts-list facts-list--one">
          {ci.facts.map(([k, v]) => (
            <li key={k}>
              <span className="k">{k}</span>
              <span>{v || "—"}</span>
            </li>
          ))}
        </ul>
        {ci.dataQuality.length > 0 && (
          <div className="note">
            {ci.dataQuality.map((q, i) => (
              <div key={i}>{q}</div>
            ))}
          </div>
        )}
        <p>
          <b>Источники за период</b>
        </p>
        <p className="small muted">
          {ci.sources.length
            ? ci.sources.map((x) => `${x.name} ${x.count}`).join(", ")
            : "нет данных"}
        </p>
        <p className="small muted">
          {ci.mergedDuplicates
            ? `Повторов одного сюжета объединено: ${ci.mergedDuplicates}. `
            : ""}
          {ci.lastAt
            ? `Лента обновлена ${fmtDate(ci.lastAt)} ${String(ci.lastAt).slice(
                11,
                16
              )}.`
            : ""}
        </p>
        <div style={{ marginTop: 14 }}>
          <button
            className="btn btn--small"
            type="button"
            onClick={() =>
              openDrawer({
                kind: "profile_refine",
                title: "Уточнить профиль бизнеса",
                profileCompanyId: ci.companyId,
              })
            }
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>Уточнить профиль бизнеса</span>
          </button>
        </div>
      </div>
    );
  };

  const renderNotifications = () => {
    const pendingList = Object.values(pendingInsights);
    const perm =
      "Notification" in window ? Notification.permission : "unsupported";
    const due = tasks
      .filter((x) => x.status !== "done" && x.due && daysTo(x.due) <= 3)
      .slice(0, 5);
    const delivActive =
      deliveryPrefs.telegramEnabled || deliveryPrefs.emailEnabled;

    return (
      <div>
        <div className="small muted">Альфа-Бизнес</div>
        <h2 id="drawerTitle">Уведомления</h2>
        <div className="deliv__banner">
          <div>
            <b>Telegram и почта (демо)</b>
            <div className="small muted">
              {delivActive
                ? `Утренняя сводка в ${deliveryPrefs.briefTime}${
                    deliveryPrefs.telegramEnabled
                      ? `, Telegram ${deliveryPrefs.telegramHandle}`
                      : ""
                  }`
                : "Настройте утренний брифинг и срочные риски"}
            </div>
          </div>
          <button
            className="btn btn--ghost btn--small"
            type="button"
            onClick={() =>
              openDrawer({
                kind: "delivery",
                title: "Telegram и почта",
              })
            }
          >
            <Mail size={14} aria-hidden="true" />
            <span>Настроить</span>
          </button>
        </div>
        {perm === "default" && (
          <p>
            <button
              className="btn btn--ghost btn--small"
              type="button"
              onClick={async () => {
                const r = await Notification.requestPermission();
                if (r === "granted") track("notify_on");
                showToast(
                  r === "granted"
                    ? "Уведомления в браузере включены"
                    : "Браузер не разрешил уведомления"
                );
              }}
            >
              🔔 Включить уведомления в браузере
            </button>{" "}
            <span className="small muted">
              о готовых отчётах и новых сильных рисках
            </span>
          </p>
        )}
        {perm === "granted" && (
          <p className="small muted">
            Уведомления в браузере включены: придут, когда вкладка в фоне.{" "}
            <button
              className="btn btn--text small"
              type="button"
              onClick={() => {
                try {
                  new Notification("Бизнес-радар", {
                    body: "Тестовое уведомление: всё работает",
                  });
                } catch {
                  showToast("Браузер не показал уведомление", true);
                }
              }}
            >
              Отправить тестовое
            </button>
          </p>
        )}

        {pendingList.length > 0 && (
          <div className="banner">
            <span className="spinner" />
            <div>
              AI готовит{" "}
              {pendingList.length > 1
                ? `отчёты: ${pendingList.length}`
                : "разбор"}
              . Можно продолжать работу: сообщим, когда будет готово.
            </div>
          </div>
        )}

        {due.length > 0 && (
          <>
            <div className="panel__title">Сроки по моим действиям</div>
            <ul className="notes">
              {due.map((x) => {
                const n = daysTo(x.due);
                const isLate = n < 0;
                return (
                  <li key={x.id} className={isLate ? "is-new" : ""}>
                    <span className="notes__dot" />
                    <div>
                      <div className="notes__t">
                        <a href="#/actions" onClick={closeDrawer}>
                          {short(x.text, 100)}
                        </a>
                      </div>
                      <div className={`small ${isLate ? "bad" : "muted"}`}>
                        {n < 0
                          ? `срок прошёл ${-n} ${plural(
                              -n,
                              "день",
                              "дня",
                              "дней"
                            )} назад`
                          : n === 0
                          ? "срок сегодня"
                          : `через ${n} ${plural(n, "день", "дня", "дней")}`}
                        {x.owner ? `, ${x.owner}` : ""}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="panel__title">Уведомления</div>
          </>
        )}

        {notes.length > 0 ? (
          <>
            <p className="notes-clear">
              <button
                className="btn btn--text small"
                type="button"
                onClick={() => {
                  clearNotes();
                  showToast("Уведомления очищены");
                }}
              >
                Очистить уведомления
              </button>
            </p>
            <ul className="notes">
              {notes.map((x, i) => (
                <li key={i} className={x.unread ? "is-new" : ""}>
                  <span className="notes__dot" />
                  <div>
                    <div className="notes__t">
                      <a href={x.href} onClick={closeDrawer}>
                        {x.title}
                      </a>
                    </div>
                    <div className="small muted">{fmtDateTime(x.t)}</div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted">
            Пока ничего нет. Когда AI закончит разбор или сводку в фоне,
            уведомление появится здесь.
          </p>
        )}
      </div>
    );
  };

  const renderBankRequest = () => {
    const br = drawer.bankRequest;
    if (!br) return null;
    const comp = me?.companies?.find((c) => c.id === br.companyId);

    const handleSend = async () => {
      setReqSubmitting(true);
      try {
        const r = await api<{ request: BankRequestRecord }>(
          "/api/v2/requests",
          {
            method: "POST",
            body: {
              company_id: br.companyId,
              kind: br.kind,
              product: br.product || "",
              comment: reqMessage.trim(),
              event_id: br.eventId || null,
            },
          }
        );
        const [tRes, rRes] = await Promise.all([
          api<{ tasks: TaskRecord[] }>("/api/v2/tasks"),
          api<{ items: BankRequestRecord[] }>("/api/v2/requests"),
        ]);
        setTasksAndRequests(tRes.tasks, rRes.items);
        queryClient.invalidateQueries({ queryKey: ["tasks-requests"] });
        closeDrawer();
        showToast(
          `Демо-обращение ${r.request.ticket} сохранено`,
          false,
          { label: "Статус", href: "#/actions" }
        );
      } catch (e) {
        showToast(`Не удалось отправить: ${(e as Error).message}`, true);
      } finally {
        setReqSubmitting(false);
      }
    };

    return (
      <div>
        <div className="small muted">Демо-обращение</div>
        <h2 id="drawerTitle">
          {REQ_KIND_LABELS[br.kind] || br.kind}
          {br.product ? `: ${br.product}` : ""}
        </h2>
        <label className="small muted req-label" htmlFor="reqText">
          Сообщение менеджеру — заполнено по разбору, поправьте как удобно
        </label>
        <textarea
          id="reqText"
          className="alfa-input req-text"
          rows={5}
          maxLength={1000}
          placeholder="Удобное время, вопрос, сумма…"
          value={reqMessage}
          onChange={(e) => setReqMessage(e.target.value)}
        />
        <div className="req-prev">
          <div className="panel__title">Предпросмотр обращения</div>
          <dl>
            <dt>Компания</dt>
            <dd>
              {br.companyId}
              {comp?.demo_label ? `, ${comp.demo_label}` : ""},{" "}
              {roles[role] || ""}
            </dd>
            <dt>Обращение</dt>
            <dd>
              {REQ_KIND_LABELS[br.kind] || br.kind}
              {br.product ? `, ${br.product}` : ""}
            </dd>
            {br.headline && (
              <>
                <dt>Событие</dt>
                <dd>{br.headline}</dd>
              </>
            )}
            <dt>Сообщение</dt>
            <dd>{reqMessage.trim() || "без комментария"}</dd>
          </dl>
        </div>
        <p className="small muted">
          Обращение сохранится в «Моих действиях». Отправка менеджеру в этой версии не подключена.
        </p>
        <div className="req-btns">
          <button
            className="btn btn--ghost"
            type="button"
            onClick={closeDrawer}
          >
            Отмена
          </button>
          <button
            className="btn"
            type="button"
            disabled={reqSubmitting}
            onClick={handleSend}
          >
            {reqSubmitting ? "Отправка…" : "Отправить"}
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside
      id="drawer"
      className="drawer is-open"
      aria-hidden="false"
      onClick={(e) => {
        if ((e.target as HTMLElement).id === "drawer") closeDrawer();
      }}
    >
      <div
        className="drawer__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawerTitle"
      >
        <button
          className="drawer__close"
          id="drawerClose"
          type="button"
          aria-label="Закрыть"
          onClick={closeDrawer}
        >
          <X size={18} aria-hidden="true" />
        </button>
        <div id="drawerBody">
          {drawer.kind === "evidence" && renderEvidence()}
          {drawer.kind === "story" && renderStory()}
          {drawer.kind === "user" && renderUser()}
          {drawer.kind === "company_info" && renderCompanyInfo()}
          {drawer.kind === "notifications" && renderNotifications()}
          {drawer.kind === "bank_request" && renderBankRequest()}
          {drawer.kind === "scenario" && <ScenarioDrawerContent />}
          {drawer.kind === "profile_refine" && (
            <ProfileRefineDrawerContent
              companyId={drawer.profileCompanyId || useAppStore.getState().companyId}
            />
          )}
          {drawer.kind === "delivery" && <DeliveryDrawerContent />}
          {drawer.kind === "counterparty" && drawer.counterparty && (
            <CounterpartyDrawerContent
              companyId={drawer.counterparty.companyId}
              cpId={drawer.counterparty.cpId}
            />
          )}
        </div>
      </div>
    </aside>
  );
};
