import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import type { CompanyDetail, ForecastsResponse, ScoredEventItem, TaskRecord } from "../../types/api";
import { useAppStore } from "../../store/useAppStore";
import { fmtDay, OWNER, plusDays, safeUrl, short, unent } from "../../utils/format";
import { ImpactTag } from "./Badges";

type Revision = NonNullable<ForecastsResponse["changed"]>[number];

interface TaskDraft {
  eventId: string;
  text: string;
  owner: string;
  due: string;
}

const roleStep: Record<string, string> = {
  cfo: "Проверить влияние на денежный поток и бюджет",
  treasurer: "Проверить ближайшие платежи и открытую позицию",
  accountant: "Проверить применимость и сроки",
  ceo: "Оценить влияние на операционный план",
  owner: "Оценить влияние на компанию и группу",
};

export const BusinessBrief: React.FC<{
  company: CompanyDetail;
  role: string;
  roleLabel: string;
  items: ScoredEventItem[];
  revisions: Revision[];
  newsAsOf?: string | null;
  period: "hour" | "day" | "week" | "month";
  onPeriodChange: (period: "hour" | "day" | "week" | "month") => void;
}> = ({ company, role, roleLabel, items, revisions, newsAsOf, period, onPeriodChange }) => {
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);
  const openDrawer = useAppStore((s) => s.openDrawer);
  const [draft, setDraft] = useState<TaskDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const companyName = company.demo_label || company.okved || company.id;
  const step = roleStep[role] || "Проверить влияние на компанию";
  const payment = company.user_overrides?.next_fx_payment;

  async function saveTask(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || saving) return;
    setSaving(true);
    try {
      const { task, duplicate } = await api<{ task: TaskRecord; duplicate: boolean }>("/api/v2/tasks", {
        method: "POST",
        body: {
          company_id: company.id,
          text: draft.text.trim(),
          owner: draft.owner.trim(),
          due: draft.due,
          event_id: draft.eventId,
        },
      });
      setDraft(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tasks-requests"] }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]);
      showToast(duplicate ? "Задача уже существует" : `Задача создана, срок — ${fmtDay(task.due)}`,
        false, { label: "Мои действия", href: "#/actions" });
    } catch (error) {
      showToast((error as Error).message, true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel business-brief" aria-labelledby="business-brief-title">
      <div className="business-brief__head">
        <div>
          <div className="eyebrow">{companyName} · {roleLabel}</div>
          <h1 id="business-brief-title">Что важно для бизнеса</h1>
        </div>
        <div className="business-brief__links">
          <label>Период{" "}
            <select className="alfa-input" value={period}
              onChange={(e) => onPeriodChange(e.target.value as typeof period)}>
              <option value="hour">Час</option><option value="day">День</option>
              <option value="week">Неделя</option><option value="month">Месяц</option>
            </select>
          </label>
          <a className="btn btn--ghost btn--small" href="#/radar">Вся лента</a>
        </div>
      </div>
      {newsAsOf && <p className="small muted">Последние данные: {fmtDay(newsAsOf)}. Период отсчитывается от этой даты.</p>}
      {items.length ? (
        <ol className="business-brief__list">
          {items.map((item, index) => {
            const { event } = item;
            const effective = event.effective_dates?.find((date) => date >= plusDays(0));
            const source = safeUrl(event.link);
            return (
              <li key={event.id} className="business-brief__item">
                <div className="business-brief__meta">
                  <ImpactTag impact={item.impact} />
                  {event.is_synthetic && <span className="demo-tag">Демо</span>}
                  {effective && <span>Вступает в силу {fmtDay(effective)}</span>}
                </div>
                <h2><a href={`#/event/${encodeURIComponent(event.id)}?rank=${index + 1}`}>
                  {unent(event.title)}
                </a></h2>
                <p>{unent(item.why || item.priority_justification || "Проверьте, как событие влияет на компанию.")}</p>
                <p><strong>Следующий шаг</strong> · {step}</p>
                <div className="business-brief__links">
                  {source !== "#" && <a href={source} target="_blank" rel="noreferrer">Источник{event.source_tag ? ` · ${event.source_tag}` : ""}</a>}
                  <button type="button" className="btn btn--ghost btn--small" onClick={() => setDraft({
                    eventId: event.id,
                    text: `${step}: ${short(unent(event.title), 360)}`,
                    owner: OWNER[role] || roleLabel,
                    due: effective || plusDays(2),
                  })}>Создать задачу</button>
                </div>
                {draft?.eventId === event.id && (
                  <form className="business-brief__task" onSubmit={saveTask}>
                    <label>Задача<input className="alfa-input" required minLength={3} maxLength={500}
                      value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} /></label>
                    <label>Ответственный<input className="alfa-input" required maxLength={60}
                      value={draft.owner} onChange={(e) => setDraft({ ...draft, owner: e.target.value })} /></label>
                    <label>Срок<input className="alfa-input" type="date" required min={plusDays(0)}
                      value={draft.due} onChange={(e) => setDraft({ ...draft, due: e.target.value })} /></label>
                    <div className="actions">
                      <button className="btn btn--small" type="submit" disabled={saving || !draft.owner.trim() || draft.text.trim().length < 3}>Сохранить задачу</button>
                      <button className="btn btn--ghost btn--small" type="button" disabled={saving} onClick={() => setDraft(null)}>Отмена</button>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="muted">За выбранный период существенных сигналов по этой компании нет.</p>
      )}
      {revisions.length > 0 && (
        <section className="business-brief__research">
          <h2>Пересмотры прогнозов ЦМИ</h2>
          <ul>
            {revisions.slice(0, 2).map((revision) => (
              <li key={revision.title}><strong>{revision.topic}</strong> · {unent(revision.title)} · выпуск {fmtDay(revision.date)}</li>
            ))}
          </ul>
          <a href="#/forecasts">Открыть аналитику банка</a>
        </section>
      )}
      {(role === "treasurer" || role === "cfo") && (
        <section className="business-brief__research">
          <h2>Ближайший валютный платёж</h2>
          {payment && payment.due >= plusDays(0) ? (
            <PaymentSensitivity payment={payment} />
          ) : <p className="muted">Укажите сумму, валюту, дату и базовый курс для оценки влияния изменения курса.</p>}
          <button type="button" className="btn btn--ghost btn--small" onClick={() => openDrawer({
            kind: "profile_refine", title: "Уточнить профиль бизнеса", profileCompanyId: company.id,
          })}>{payment ? "Изменить данные" : "Указать платёж"}</button>
        </section>
      )}
    </section>
  );
};

const PaymentSensitivity: React.FC<{ payment: NonNullable<CompanyDetail["user_overrides"]>["next_fx_payment"] }> = ({ payment }) => {
  const [change, setChange] = useState("5");
  if (!payment) return null;
  const currency = new Intl.NumberFormat("ru-RU", { style: "currency", currency: payment.currency });
  const rubles = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 });
  const base = payment.amount * payment.base_rate;
  const pct = change === "" ? null : Number(change);
  const valid = pct !== null && Number.isFinite(pct) && pct >= -50 && pct <= 50;
  return (
    <div>
      <p>{currency.format(payment.amount)} до {fmtDay(payment.due)} · по вашему курсу {payment.base_rate.toLocaleString("ru-RU")} ₽</p>
      <label>Изменение курса, % <input className="alfa-input" type="number" min={-50} max={50}
        step="any" value={change} onChange={(e) => setChange(e.target.value)} /></label>
      <p aria-live="polite">
        {valid ? `При таком изменении платёж составит ${rubles.format(base * (1 + pct / 100))}. Изменение к базовой оценке: ${rubles.format(base * pct / 100)}.`
          : "Укажите изменение курса от −50% до +50%."}
      </p>
      <p className="small muted">Расчёт по введённому курсу без комиссий и хеджирования. Это сценарий, а не прогноз.</p>
    </div>
  );
};
