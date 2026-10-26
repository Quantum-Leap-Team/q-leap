/* Качество и бюджет: метрики, бюджет моделей, происхождение модели. */
// ---------------------------------------------------------------- quality
// Бюджет моделей на сегодня: сколько потрачено из дневного лимита и на сколько разборов хватит остатка
function budgetHtml(llm, m) {
  if (!llm) return "";
  const spent = llm.spent_today_rub || 0, limit = llm.daily_budget_rub || 0, left = Math.max(0, limit - spent);
  const avg = m.ai_components.cost_rub_avg || 0, pctUsed = limit ? Math.min(100, Math.round(spent / limit * 100)) : 0;
  return `<div class="panel budget"><div class="panel__title">Бюджет моделей на сегодня</div>
    <div class="budget__bar"><span style="width:${pctUsed}%"></span></div>
    <div class="budget__row"><span>Потрачено <b>${spent.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} ₽</b> из ${limit} ₽ (${pctUsed}%)</span>
      <span>${avg ? `хватит ещё на ≈${Math.floor(left / avg)} разборов` : "средняя стоимость разбора появится после первых разборов"}</span></div>
    <p class="small muted">${llm.available ? `Модели: ${esc(llm.main_model)} (синтез), ${esc(llm.fast_model)} (план и критика).` : "Ключ LLM не задан: работают правила и сохранённые ответы моделей."} При исчерпании лимита сервис переходит на детерминированный режим и не тратит деньги.</p></div>`;
}

// Продуктовые метрики за 7 дней: формулы, пороги и что делать при просадке — docs/METRICS.md
function productHtml(p, pct) {
  if (!p) return "";
  const rows = [
    ["Активных пользователей", p.active_users, "уникальные логины за 7 дней"],
    ["Вернулись повторно", pct(p.returning_share), "пришли ещё в другой день; цель ≥ 40%"],
    ["Из ленты в разбор", pct(p.feed_to_insight), "визиты в радар, где открыт хотя бы один разбор; цель ≥ 50%"],
    ["Медианная позиция открытого", p.median_open_rank ?? "—", "место события в ленте; цель ≤ 5 — важное наверху"],
    ["Разборы с действием", pct(p.action_rate), "открытые разборы → «В мои действия» или обращение; цель ≥ 15%"],
    ["Обращений в банк", p.bank_requests, "менеджер, звонок, заявка на продукт"],
    ["Действия выполнены", pct(p.tasks_done_share), "доля созданных за период в «Готово»"],
    ["«Не про мой бизнес»", pct(p.hide_rate), "скрытия к открытиям + скрытиям; сигнал ≥ 20%"],
    ["Полезные оценки", pct(p.useful_share), "«Да» среди оценок разбора; цель ≥ 70%"],
    ["Скачано PDF", p.pdf_exports, "разборы, сводки, дайджест, отчёт руководителю"],
  ];
  return `<div class="panel__title">Продуктовые метрики · ${p.days} дней · событий в журнале: ${p.events}</div>
    <div class="kpis kpis--product">${rows.map(([l, v, h]) => `<div class="kpi"><div class="kpi__v">${esc(v)}</div><div class="kpi__l">${esc(l)}</div><div class="kpi__h">${esc(h)}</div></div>`).join("")}</div>
    <p class="small muted" style="margin:-4px 0 20px">Формулы, источники данных, пороги и регулярный процесс мониторинга — <code>docs/METRICS.md</code>. В демо это ваши собственные клики, а не данные клиентов.</p>`;
}

async function renderQuality(view) {
  view.innerHTML = skeleton(2, "skeleton-row--l");
  const [m, tools, audit, reports, prov] = await Promise.all([api("/api/v2/metrics"), api("/api/v2/agent/tools"), api("/api/v2/agent/audit?limit=25"), api("/api/v2/research/reports"), api("/api/v2/model/provenance").catch(() => null)]);
  const pct = (v) => (v == null ? "—" : Math.round(v * 100) + "%");
  const k = (v, l, h) => `<div class="kpi"><div class="kpi__v">${v}</div><div class="kpi__l">${l}</div>${h ? `<div class="kpi__h">${h}</div>` : ""}</div>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Качество и бюджет</h1><p>Бюджет моделей, метрики контента, персонализации и AI-компонентов, обратная связь пользователей, инструменты агента и журнал обращений.</p></div></div>
    ${budgetHtml(S.status && S.status.llm, m)}
    ${productHtml(m.product, pct)}
    <div class="panel__title">Качество AI</div>
    <div class="kpis">
      ${k(m.insights, "Сформировано разборов", `${m.personalization.distinct_companies} компаний`)}
      ${k(pct(m.content_quality.grounding_ratio_avg), "Утверждений с подтверждением", "Цифры сверены с источниками")}
      ${k(pct(m.content_quality.bank_view_coverage), "Разборов с позицией банка")}
      ${k(pct(m.content_quality.self_correction_rate), "Самокоррекций агента", "Повторный поиск или переписывание")}
      ${k(m.ai_components.latency_sec_avg ?? "—", "Среднее время, с")}
      ${k((m.ai_components.cost_rub_avg ?? 0) + " ₽", "Средняя стоимость разбора", `Всего ${m.ai_components.cost_rub_total} ₽`)}
      ${k(pct(m.feedback.positive_share), "Полезных оценок", `${m.feedback.total} отзывов`)}
      ${k(pct(m.ai_components.llm_share), "Доля разборов через LLM")}
    </div>
    ${prov ? provenanceHtml(prov) : ""}
    ${m.offline_eval ? `<div class="panel" style="margin-top:16px"><div class="panel__title">Офлайн-оценка в CI (базовая линия)</div>
      <p class="small muted">Пересчитывается на каждый коммит в GitHub Actions; ухудшение больше 0,05 останавливает слияние (scripts/quality_gate.py).</p>
      <div class="kpis">${k(pct(m.offline_eval["hit@3"]), "Нужная новость в топ-3", "golden-кейсы")}${k(pct(m.offline_eval.completeness), "Разборы с полной структурой")}${k(pct(m.offline_eval.grounding), "Утверждений со ссылкой")}${k(pct(m.offline_eval.bank_view_coverage), "С позицией банка")}${k(pct(m.offline_eval.top5_overlap), "Совпадение топ-5 у разных компаний", "меньше — лучше")}</div></div>` : ""}
    <div class="panel" style="margin-top:16px"><div class="panel__title">Независимые LLM-судьи</div>
      ${m.judges ? `<p class="small muted">${m.judges.insights} разборов · ${esc(m.judges.generated_at)} · ${m.judges.cost_rub} ₽. Оценки 1–5.</p>
        <table class="t"><tr><th>Ось</th>${Object.keys(m.judges.summary).map((j) => `<th>${esc(j.split("/").pop())}</th>`).join("")}</tr>
        ${Object.entries(m.judges.axes).map(([ax, t]) => `<tr><td>${esc(t.split(":")[0])}</td>${Object.values(m.judges.summary).map((sm) => `<td>${sm[ax]}</td>`).join("")}</tr>`).join("")}</table>
        ${m.judges.issues.length ? `<details class="fold"><summary>Замечания судей</summary><ul class="small">${m.judges.issues.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></details>` : ""}`
        : `<p class="small muted">Две разрешённые модели (GLM-5.3-Flash и Kimi-K2.6), не участвующие в конвейере, оценивают разборы по пяти осям: персонализация, обоснованность, позиция банка, действия, ясность. Запуск: <code>python scripts/llm_judge.py</code> (нужен ключ LLM).</p>`}
    </div>
    <div class="panel" style="margin-top:16px"><div class="panel__title">Замечания критика</div>
      ${Object.keys(m.content_quality.critic_issues).length ? `<table class="t"><tr><th>Код</th><th>Количество</th></tr>${Object.entries(m.content_quality.critic_issues).map(([c, n]) => `<tr><td>${esc(c)}</td><td>${n}</td></tr>`).join("")}</table>` : `<p class="muted small">Замечаний нет.</p>`}
    </div>
    <div class="panel"><div class="panel__title">Аналитика Альфа-Банка в базе знаний</div>
      <p class="small muted">Режим поиска: ${esc(reports.mode)}</p>
      <table class="t"><tr><th>Отчёт</th><th>Дата</th><th>Фрагментов</th><th>С позицией банка</th></tr>
      ${reports.items.map((r) => `<tr><td>${esc(r.title)}${r.stale ? ` <span class="bad">устарел</span>` : ""}</td><td>${esc(r.date)}</td><td>${r.chunks}</td><td>${r.views}</td></tr>`).join("")}</table>
    </div>
    <div class="panel"><div class="panel__title">Инструменты агента</div>
      <p class="small muted">${esc(tools.policy)}</p>
      <table class="t"><tr><th>Инструмент</th><th>Назначение</th><th>Доступ</th></tr>
      ${tools.tools.map((t) => `<tr><td>${esc(t.name)}</td><td>${esc(t.description)}</td><td>${t.read_only ? "только чтение" : "запись"}</td></tr>`).join("")}</table>
    </div>
    <div class="panel"><div class="panel__title">Журнал обращений к инструментам</div>
      <table class="t"><tr><th>Время</th><th>Сессия</th><th>Инструмент</th><th>Роль</th><th>Статус</th><th>мс</th></tr>
      ${audit.items.map((a) => `<tr><td>${esc(a.ts)}</td><td>${esc(a.session)}</td><td>${esc(a.tool)}</td><td>${esc(a.role || "")}</td><td class="${a.status === "ok" ? "ok" : "bad"}">${esc(a.status)}</td><td>${a.ms}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">Пока нет вызовов</td></tr>`}</table>
    </div>`;
}

function provenanceHtml(p) {
  const BASIS = { cmi: "обсуждается в отчётах ЦМИ", cmi_partial: "мало позиций банка", team: "только модель команды" };
  const b = p.factors.by_basis || {};
  return `<div class="panel" style="margin-top:16px"><div class="panel__title">Откуда модель и как она проверена</div>
    <table class="t">
      <tr><th>Что</th><th>Происхождение</th><th>Проверка</th></tr>
      <tr><td>${p.factors.total} факторов влияния</td><td>Список команды, сверен с отчётами ЦМИ</td><td>${Object.entries(b).map(([k, v]) => `${v} — ${BASIS[k] || k}`).join("; ") || "сверка не запускалась"}</td></tr>
      <tr><td>Отраслевые веса</td><td>${esc(p.sensitivity)}</td><td>Разметка разрешённой LLM в нескольких прогонах и ручное утверждение расхождений</td></tr>
      <tr><td>Отбор событий</td><td>${esc(p.relevance.method)}</td><td>Качество ранжирования — золотые пары в <code>scripts/eval_quality.py</code></td></tr>
    </table></div>`;
}

