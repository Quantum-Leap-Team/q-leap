import React, { useEffect, useState } from "react";
import { Send } from "lucide-react";
import { api } from "../../../api/client";
import type { FeedResponse } from "../../../types/api";
import { RISK_LVL, short, unent } from "../../../utils/format";
import { useAppStore } from "../../../store/useAppStore";

export const DeliveryDrawerContent: React.FC = () => {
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
  const [riskLevel, setRiskLevel] = useState<string | null>(null);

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
        setRiskLevel(f.risk?.level ?? null);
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
        Утренняя сводка в 3 пункта и мгновенные сигналы по критичным рискам — чтобы не
        заходить в интернет-банк каждый день. В прототипе работает как интерактивный макет с
        живыми событиями вашей компании.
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
              onChange={(e) => setDraft((p) => ({ ...p, telegramHandle: e.target.value }))}
            />
          )}
        </div>

        <div className="deliv__channel">
          <label className="pref__check">
            <input
              type="checkbox"
              checked={draft.emailEnabled}
              onChange={(e) => setDraft((p) => ({ ...p, emailEnabled: e.target.checked }))}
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
              onChange={(e) => setDraft((p) => ({ ...p, emailAddress: e.target.value }))}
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
            onChange={(e) => setDraft((p) => ({ ...p, urgentRisks: e.target.checked }))}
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
          {riskLevel && RISK_LVL[riskLevel] && (
            <div className="small muted" style={{ marginBottom: 6 }}>
              Оценка фона за период: <b>{RISK_LVL[riskLevel][0]}</b>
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
