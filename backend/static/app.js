/* Альфа-Бизнес · Бизнес-радар — SPA без сборки (vanilla JS). */
"use strict";

function store_get(k) { try { return localStorage.getItem(k); } catch { return null; } }

const S = {
  companyId: null,
  role: "cfo",
  roles: {},
  status: null,
  ctxCache: {},
  feed: null,
  filter: "all",
  demo: true,
  period: store_get("qleap.period") || "week",
  brief: null,
  histAll: false,
  quick: {},
};

const IMPACT = { risk: "Риск", opportunity: "Возможность", mixed: "Риски и возможности", watch: "Под наблюдением", uncertain: "Под наблюдением" };
const SEV = { high: "высокая значимость", medium: "средняя значимость", low: "низкая значимость" };
const ORIGIN = { fact: "Факт", bank: "Альфа-Банк", ai: "Вывод AI" };
const OWNER = { cfo: "Финдиректор", treasurer: "Казначейство", ceo: "Гендиректор", accountant: "Главбух", owner: "Собственник" };
const PERIOD_LABEL = { hour: "Час", day: "День", week: "Неделя", month: "Месяц", all: "Всё время" };
const PERIOD_GEN = { hour: "последний час", day: "последние сутки", week: "последнюю неделю", month: "последний месяц", all: "всё время" };
const WEAK_RELEVANCE = 20;
const CONF = { high: "Высокая", medium: "Средняя", low: "Низкая" };

// ---------------------------------------------------------------- utils
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* приватный режим */ } },
};

async function api(path, opts = {}) {
  const r = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!r.ok) {
    let msg = `Ошибка ${r.status}`;
    try { const j = await r.json(); msg = j.detail || msg; } catch { /* пусто */ }
    throw new Error(msg);
  }
  return r.json();
}

function toast(msg, err = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "toast is-on" + (err ? " toast--err" : "");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.className = "toast"), 3200);
}

function fmtDate(s) {
  if (!s) return "";
  const d = new Date(s);
  if (isNaN(d)) return s;
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

function short(s, n = 90) {
  s = String(s || "");
  return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s;
}

function scoreRing(v) {
  const color = v >= 70 ? "var(--red)" : v >= 45 ? "#F08C00" : "var(--ink-3)";
  return `<div class="score" style="background: conic-gradient(${color} ${v * 3.6}deg, var(--bg) 0)" title="Релевантность для компании: ${v} из 100">
    <div style="position:absolute;inset:5px;border-radius:50%;background:var(--surface)"></div><span>${v}</span></div>`;
}

const impactTag = (i) => `<span class="impact impact--${esc(i)}">${IMPACT[i] || "Под наблюдением"}</span>`;
const originTag = (o) => `<span class="origin origin--${esc(o)}">${ORIGIN[o] || o}</span>`;

function refs(ids) {
  if (!ids || !ids.length) return "";
  return `<span class="refs">${ids.map((id) => {
    const cls = id.startsWith("B") || id.startsWith("Q") ? "ref ref--bank" : id.startsWith("N") || id.startsWith("R") ? "ref ref--news" : "ref";
    return `<button class="${cls}" data-ev="${esc(id)}" title="Открыть источник">${esc(id)}</button>`;
  }).join("")}</span>`;
}

// цепочка «событие → фактор → признак компании → последствие»
function chainHtml(nodes) {
  return `<div class="chain">${nodes.filter(Boolean).map((n, i) =>
    (i ? `<span class="chain__arrow" aria-hidden="true">→</span>` : "") +
    `<span class="chain__node ${n.cls || ""}">${n.html}</span>`).join("")}</div>`;
}

function feedChain(item) {
  const r = (item.reasons || []).find((x) => x.type === "factor") || (item.reasons || [])[0];
  if (!r) return "";
  const [label, ...rest] = String(r.text).split(": ");
  const nodes = [];
  if (r.event_signal && r.event_signal !== "направление не определено") nodes.push({ html: esc(r.event_signal) });
  nodes.push({ html: `<b>${esc(r.label || label)}</b>` });
  nodes.push({ html: esc(short(rest.join(": ") || label, 110)), cls: "chain__node--company" });
  if (item.impact === "risk" || item.impact === "opportunity") nodes.push({ html: IMPACT[item.impact], cls: `chain__node--out-${item.impact}` });
  return chainHtml(nodes);
}

// ---------------------------------------------------------------- init
async function init() {
  $("#drawerClose").onclick = closeDrawer;
  $("#drawer").addEventListener("click", (e) => { if (e.target.id === "drawer") closeDrawer(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ev]");
    if (b && S.insight) { e.preventDefault(); openEvidence(b.dataset.ev); }
  });

  try {
    S.status = await api("/api/v2/status");
  } catch (e) {
    $("#view").innerHTML = `<div class="panel">Сервис недоступен: ${esc(e.message)}. Проверьте, что backend запущен.</div>`;
    return;
  }
  S.roles = S.status.roles;
  const llm = S.status.llm;
  const badge = $("#llmBadge");
  badge.textContent = llm.available ? `AI: ${llm.main_model.split("/").pop()}` : "AI: аналитик на правилах";
  badge.className = "llm-badge" + (llm.available ? " llm-badge--on" : "");
  badge.title = llm.available
    ? `Основная модель ${llm.main_model}, быстрая ${llm.fast_model}. Потрачено сегодня ${llm.spent_today_rub} ₽ из ${llm.daily_budget_rub} ₽`
    : "Ключ LLM не задан: интерпретации строит детерминированный аналитик на правилах";

  S.role = "cfo"; // роль фиксирована: демо-пользователь — CFO

  const demo = await api("/api/v2/companies/demo");
  const saved = store.get("qleap.company");
  S.companyId = saved || (demo.items[0] || {}).id || "U_182712";
  initCompanyPicker(demo.items);

  window.addEventListener("hashchange", route);
  route();
}

let companyUi = null;

function initCompanyPicker(demoItems) {
  const panel = $("#companyPanel"), cur = $("#companyCur"), list = $("#companyList");
  const search = $("#companySearch"), size = $("#companySize");
  const desktop = window.matchMedia("(min-width: 1201px)");
  const sizeLabel = { large: "крупный", medium: "средний", small: "малый" };
  const meta = (x) => `${esc(short(x.demo_label || x.okved || "?", 60))} · ${esc(sizeLabel[x.size_band] || x.size_band || "")} · ${esc(x.region || "")}`;
  const known = {};
  demoItems.forEach((x) => (known[x.id] = x));
  const label = (id) => (known[id] || {}).demo_label || (known[id] || {}).okved || "";
  const paint = () => {
    cur.textContent = `${S.companyId}${label(S.companyId) ? " · " + short(label(S.companyId), 26) : ""}`;
    list.querySelectorAll(".company-item").forEach((el) => el.classList.toggle("company-item--active", el.dataset.uid === S.companyId));
  };
  const toggle = $("#companyToggle");
  const setOpen = (v) => { panel.classList.toggle("is-open", v); toggle.setAttribute("aria-expanded", String(v)); };
  const sync = () => setOpen(desktop.matches);  // на широком экране панель всегда раскрыта, на узком — сворачивается
  sync(); desktop.addEventListener("change", sync);
  toggle.onclick = () => { if (!desktop.matches) setOpen(!panel.classList.contains("is-open")); };
  if (!known[S.companyId]) api(`/api/v2/companies?q=${encodeURIComponent(S.companyId)}&limit=1`).then((r) => { if (r.items[0]) { known[S.companyId] = r.items[0]; paint(); } }).catch(() => {});

  const pick = (id) => {
    S.companyId = id; store.set("qleap.company", id); S.feed = null;
    paint();
    if (!desktop.matches) setOpen(false);
    route();
  };
  const render = (items) => {
    list.innerHTML = items.map((x) => `<div class="company-item" role="option" tabindex="0" data-uid="${esc(x.id)}">
      <div class="company-item__id">${esc(x.id)}${x.demo_label ? ` <span class="demo-tag">Демо</span>` : ""}</div>
      <div class="company-item__meta">${meta(x)}</div></div>`).join("") || `<div class="company-item__meta">Ничего не найдено</div>`;
    list.querySelectorAll(".company-item").forEach((el) => {
      el.onclick = () => pick(el.dataset.uid);
      el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(el.dataset.uid); } };
    });
    paint();
  };
  let seq = 0;
  const load = async () => {
    const my = ++seq, q = search.value.trim();
    list.innerHTML = `<div class="company-item__meta">Загрузка...</div>`;
    try {
      const r = await api(`/api/v2/companies?limit=60&q=${encodeURIComponent(q)}${size.value ? `&size_band=${size.value}` : "&segment=all"}`);
      if (my !== seq) return;
      r.items.forEach((x) => (known[x.id] = known[x.id] || x));
      const ql = q.toLowerCase();
      const demos = demoItems.filter((x) => (!size.value || x.size_band === size.value) &&
        (!ql || `${x.id} ${x.okved} ${x.demo_label} ${x.region}`.toLowerCase().includes(ql)));
      const ids = new Set(demos.map((x) => x.id));
      render([...demos, ...r.items.filter((x) => !ids.has(x.id))]);
    } catch (e) { if (my === seq) list.innerHTML = `<div class="company-item__meta">Ошибка: ${esc(e.message)}</div>`; }
  };
  let t; search.oninput = () => { clearTimeout(t); t = setTimeout(load, 250); };
  size.onchange = load;
  companyUi = { set(id) { S.companyId = id; store.set("qleap.company", id); paint(); } };
  paint();
  load();
}

function setActive(name) {
  document.querySelectorAll(".alfa-nav [data-route]").forEach((a) => a.classList.toggle("alfa-nav__item--active", a.dataset.route === name));
}

async function route() {
  const h = location.hash.replace(/^#\/?/, "") || "home";
  const [page, arg] = h.split("/");
  const view = $("#view");
  S.insight = null;
  try {
    if (page === "radar") { setActive("radar"); await renderRadar(view); }
    else if (page === "event") { setActive("radar"); await runInsight(view, arg); }
    else if (page === "insight") { setActive("radar"); await renderInsight(view, await api(`/api/v2/insights/${encodeURIComponent(arg)}`)); }
    else if (page === "history") { setActive("history"); await renderHistory(view); }
    else if (page === "brief") { setActive("radar"); await renderBriefPage(view, arg); }
    else if (page === "quality") { setActive("quality"); await renderQuality(view); }
    else { setActive("home"); await renderHome(view); }
  } catch (e) {
    view.innerHTML = `<div class="panel"><div class="panel__title">Не удалось загрузить раздел</div><p>${esc(e.message)}</p><a class="btn btn--ghost" href="#/home">На главную</a></div>`;
  }
  view.focus({ preventScroll: true });
}

async function loadFeed() {
  const key = S.companyId + S.role + S.demo + S.period;
  if (!S.feed || S.feed._key !== key) {
    S.feed = await api(`/api/v2/feed?company_id=${encodeURIComponent(S.companyId)}&role=${S.role}&limit=80&demo=${S.demo}&period=${S.period}`);
    S.feed._key = key;
    const n = S.feed.items.filter((x) => x.relevance >= 60).length;
    $("#radarCount").textContent = n || "";
  }
  return S.feed;
}

async function getCtx(uid) {
  const key = uid + S.role;
  if (!S.ctxCache[key]) S.ctxCache[key] = await api(`/api/v2/companies/${encodeURIComponent(uid)}/context?role=${S.role}`);
  return S.ctxCache[key];
}

// ---------------------------------------------------------------- home
async function renderHome(view) {
  view.innerHTML = `<div class="skeleton">Загрузка…</div>`;
  const [feed, ctx] = await Promise.all([loadFeed(), getCtx(S.companyId)]);
  const c = ctx.company, p = ctx.payments;
  const top = feed.items.slice(0, 3);
  view.innerHTML = `
    <div class="page-head"><div>
      <h1>Добрый день</h1>
      <p>${esc(c.okved)} · ${esc(c.region || "")}. ${esc(S.roles[S.role])}.</p>
    </div></div>
    <div class="home-grid">
      <section>
        <div class="accounts">
          <div class="acc"><div class="acc__label">Поступления от контрагентов</div><div class="acc__value">${esc(p.incoming_fmt)}</div><div class="acc__note">${p.unique_payers} плательщиков, по данным платежей</div></div>
          <div class="acc"><div class="acc__label">Платежи контрагентам</div><div class="acc__value">${esc(p.outgoing_fmt)}</div><div class="acc__note">${p.unique_beneficiaries} получателей</div></div>
          <div class="acc"><div class="acc__label">Выручка компании</div><div class="acc__value">${esc(c.revenue_fmt)}</div><div class="acc__note">Группа: ${c.group.size} юрлиц, ${esc(c.group.revenue_fmt)}</div></div>
          <div class="acc"><div class="acc__label">Продукты Альфа-Банка</div><div class="acc__value" style="font-size:17px;line-height:1.35">${esc(c.products.join(", ") || "Пока нет")}</div><div class="acc__note">${c.cl_type === "PROSPECT" ? "Потенциальный клиент" : "Действующий клиент"}</div></div>
        </div>
        <div class="quick"><span>Новый платёж</span><span>Выписка</span><span>Зарплатный реестр</span><span>Валютный контроль</span></div>
      </section>
      <aside class="radar-widget" aria-label="Бизнес-радар">
        <h2>Бизнес-радар</h2>
        <div class="radar-widget__sub">Что важно для вашего бизнеса сегодня. Проанализировано событий: ${feed.summary.total_events}, все оценены по связи с вашей компанией.</div>
        ${top.map((x) => `
          <a class="radar-widget__item" href="#/event/${esc(x.event.id)}">
            <div class="radar-widget__row">${impactTag(x.impact)}<span class="small muted">${x.relevance}/100</span></div>
            <div class="radar-widget__title">${esc(x.event.title)}</div>
            <div class="radar-widget__why">${esc(short(x.why, 120))}</div>
          </a>`).join("")}
        <a class="btn" href="#/radar">Открыть всю ленту</a>
      </aside>
    </div>`;
}

// ---------------------------------------------------------------- period brief
async function runBrief(refresh) {
  const box = $("#briefBox"), btn = $("#briefBtn");
  if (!box || S.period === "all") return;
  btn.disabled = true;
  box.innerHTML = `<div class="panel brief brief--loading"><span class="spinner"></span> AI собирает сводку за ${esc(PERIOD_GEN[S.period])}: отбирает события, ищет позицию банка, проверяет ссылки…</div>`;
  try {
    const data = await api("/api/v2/period-brief", { method: "POST", body: { company_id: S.companyId, role: S.role, period: S.period, demo: S.demo, refresh } });
    S.brief = { key: S.companyId + S.period + S.demo, data };
    renderBrief(data);
  } catch (e) { box.innerHTML = `<div class="panel brief">${esc(e.message)}</div>`; }
  btn.disabled = false;
}

function briefRefs(d, ev, bk) {
  const chips = [
    ...(ev || []).map((id) => d.events[id] && `<a class="ref ref--event" href="#/event/${esc(d.events[id].id)}" title="${esc(d.events[id].title)}">${esc(id)}</a>`),
    ...(bk || []).map((id) => d.bank[id] && `<span class="ref ref--bank" title="${esc(d.bank[id].title + ", " + d.bank[id].date)}">${esc(id)}</span>`),
  ].filter(Boolean);
  return chips.length ? `<span class="refs">${chips.join("")}</span>` : "";
}

function renderBrief(d) {
  const box = $("#briefBox");
  if (!box) return;
  if (d.empty) { box.innerHTML = `<div class="panel brief"><div class="muted">${esc(d.message)}</div></div>`; return; }
  const w = (iso) => fmtDate(iso) + " " + String(iso).slice(11, 16);
  const list = (title, xs, origin) => xs.length ? `<div class="brief__col"><h3>${title}</h3>${xs.map((x) => `<div class="claim">${originTag(origin)} ${esc(x.text)}${briefRefs(d, x.events, x.bank)}${x.severity ? ` <span class="small muted">${esc(SEV[x.severity] || "")}</span>` : ""}</div>`).join("")}</div>` : "";
  box.innerHTML = `
    <div class="panel brief">
      <div class="brief__head">
        <div><div class="brief__kicker">Сводка за ${esc(PERIOD_GEN[d.period])} · ${esc(w(d.window.from))} — ${esc(w(d.window.to))}</div>
        <h2>${esc(d.headline)}</h2></div>
        <span class="brief__mode ${d.mode === "llm" ? "is-llm" : ""}" title="${esc(d.usage.error || `Модель ${d.usage.model}, ${d.usage.elapsed_sec} с, ${d.usage.cost_rub} ₽${d.usage.cached ? " (из кеша)" : ""}`)}">${d.mode === "llm" ? "AI-синтез" : "Правила, без LLM"}</span>
      </div>
      <p class="brief__overview">${originTag("ai")} ${esc(d.overview)}</p>
      <div class="brief__themes">${d.themes.map((t) => `
        <div class="theme">
          <div class="theme__row">${impactTag(t.impact)}<strong>${esc(t.title)}</strong></div>
          <p>${esc(t.text)}${briefRefs(d, t.events, t.bank)}</p>
        </div>`).join("")}</div>
      <div class="brief__cols">${list("Риски", d.risks, "ai")}${list("Возможности", d.opportunities, "ai")}${list("Позиция Альфа-Банка", d.bank_view, "bank")}</div>
      ${d.actions.length ? `<div class="brief__actions"><h3>Что сделать</h3>${d.actions.map((a) => `<div class="action"><div>${originTag("ai")} ${esc(a.text)}${briefRefs(d, a.events, a.bank)}</div><span class="owner">${OWNER[a.owner_role] || ""}${a.priority === "high" ? ", в первую очередь" : ""}</span></div>`).join("")}</div>` : ""}
      ${d.caveats.length ? `<div class="note">${d.caveats.map(esc).join("<br>")}</div>` : ""}
      <details class="brief__src"><summary>Источники сводки: ${Object.keys(d.events).length} событий, ${Object.keys(d.bank).length} отчётов банка</summary>
        <ul>${Object.entries(d.events).map(([k, e]) => `<li><span class="ref ref--event">${esc(k)}</span> <a href="#/event/${esc(e.id)}">${esc(e.title)}</a> <span class="muted small">${esc(e.source_tag || "")}, ${esc(w(e.published))}${e.synthetic ? ", демо" : ""}${e.link ? ` · <a href="${esc(e.link)}" target="_blank" rel="noopener">первоисточник</a>` : ""}</span></li>`).join("")}
        ${Object.entries(d.bank).map(([k, b]) => `<li><span class="ref ref--bank">${esc(k)}</span> ${esc(b.title)} <span class="muted small">${esc(b.date)}${b.stale ? ", устарел" : ""}</span></li>`).join("")}</ul>
      </details>
      <div class="brief__foot"><span class="small muted">Событий в окне: ${d.counts.in_window}, в сводку отобрано ${d.counts.considered}. ${d.dropped_unsupported ? `Отброшено утверждений без источника: ${d.dropped_unsupported}.` : ""}</span><span class="no-print"><a class="btn btn--ghost btn--small" href="#/brief/${esc(d.id)}">Открыть отдельно</a> <button class="btn btn--ghost btn--small" id="briefRe">Пересобрать</button> <button class="btn btn--small" data-pdfb="Сводка за ${esc(PERIOD_LABEL[d.period].toLowerCase())}: ${esc(d.company_id)}">Скачать PDF</button></span></div>
    </div>`;
  $("#briefRe").onclick = () => runBrief(true);
  box.querySelectorAll("[data-pdfb]").forEach((b) => (b.onclick = () => printReport(b.dataset.pdfb)));
}

// ---------------------------------------------------------------- history
async function renderHistory(view) {
  view.innerHTML = `<div class="skeleton">Загрузка истории…</div>`;
  const h = await api(`/api/v2/history?limit=150${S.histAll ? "" : `&company_id=${encodeURIComponent(S.companyId)}`}`);
  const when = (iso) => iso ? new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  view.innerHTML = `
    <div class="page-head"><div><h1>История отчётов</h1>
      <p>Разборы новостей и сводки за период сохраняются автоматически. Любой отчёт можно открыть и скачать в PDF.</p></div></div>
    <div class="filters"><button class="filter ${S.histAll ? "" : "is-on"}" data-scope="mine">Компания ${esc(S.companyId)}</button><button class="filter ${S.histAll ? "is-on" : ""}" data-scope="all">Все компании</button></div>
    <div class="hist">${h.items.map((x) => `
      <a class="panel hist__item" href="#/${x.type === "brief" ? "brief" : "insight"}/${esc(x.id)}">
        <div class="hist__row"><span class="hist__type hist__type--${x.type}">${x.type === "brief" ? `Сводка: ${esc((x.period_label || "").toLowerCase())}` : "Разбор новости"}</span>
          ${x.impact ? impactTag(x.impact) : ""}<span class="small muted">${esc(x.company_id)} · ${esc(when(x.created_at))}</span></div>
        <div class="hist__title">${esc(x.title || x.event_title || "")}</div>
        <div class="small muted">${x.type === "brief" ? `Событий в сводке: ${x.events}` : esc(`${x.source_tag || ""}${x.event_title ? ": " + short(x.event_title, 110) : ""}`)}</div>
      </a>`).join("") || `<div class="panel muted">Пока пусто. Откройте разбор новости или соберите сводку за период в Бизнес-радаре.</div>`}</div>`;
  view.querySelectorAll("[data-scope]").forEach((b) => (b.onclick = () => { S.histAll = b.dataset.scope === "all"; renderHistory(view); }));
}

async function renderBriefPage(view, id) {
  const d = await api(`/api/v2/briefs/${encodeURIComponent(id)}`);
  if (d.company_id !== S.companyId) companyUi && companyUi.set(d.company_id);
  view.innerHTML = `${reportBar(d.id, `Сводка за ${PERIOD_LABEL[d.period].toLowerCase()}: ${d.company_id}`)}<div id="briefBox"></div>`;
  renderBrief(d);
  view.querySelectorAll("[data-pdf]").forEach((b) => (b.onclick = () => printReport(b.dataset.pdf)));
}

// ---------------------------------------------------------------- radar
async function renderRadar(view) {
  view.innerHTML = `<div class="skeleton">Строим персональную ленту…</div>`;
  const [feed, ctx] = await Promise.all([loadFeed(), getCtx(S.companyId)]);
  const c = ctx.company;
  const visible = feed.items.filter((x) => S.filter === "all" || x.impact === S.filter || (S.filter === "risk" && x.impact === "mixed"));
  const items = visible.filter((x) => x.relevance >= WEAK_RELEVANCE);
  const facts = [
    ["Отрасль", `${c.okved_code} ${c.okved}`],
    ["Регион", c.region],
    ["Выручка", `${c.revenue_fmt}${c.group.size > 1 ? `, группа ${c.group.revenue_fmt}` : ""}`],
    ["ВЭД", c.fts_countries.length ? c.fts_countries.join(", ") : "нет данных ФТС"],
    ["Продукты банка", c.products.join(", ") || "нет"],
  ];
  view.innerHTML = `
    <div class="page-head"><div>
      <h1>Бизнес-радар</h1>
      <p>События отобраны и упорядочены под профиль компании и интересы финансового директора. Выберите компанию слева — лента перестроится.</p>
    </div></div>
    <div class="radar-grid">
      <details class="panel profile-fold">
        <summary><span class="profile-fold__name">${esc(c.id)} · ${esc(short(c.okved, 70))}</span><span class="small muted">Профиль и чувствительность к факторам</span></summary>
        <div class="profile-fold__body">
        <ul class="facts-list">${facts.map(([k, v]) => `<li><span class="k">${k}</span><span>${esc(v || "—")}</span></li>`).join("")}</ul>
        <div class="exp">
          <div class="exp__title">Чувствительность к факторам</div>
          ${ctx.exposures.slice(0, 8).map((e) => {
            const cls = e.mixed ? "mixed" : e.polarity > 0 ? "pos" : "neg";
            const tip = e.channels.slice(0, 3).map((ch) => "• " + ch.text + (ch.assumption ? " (допущение)" : "")).join("\n") + (e.basis_text ? "\n" + e.basis_text : "");
            return `<div class="exp__row" title="${esc(e.direction_text + "\n" + tip)}"><span>${esc(e.short)}</span><span class="exp__bar"><span class="exp__fill exp__fill--${cls}" style="width:${Math.round(e.weight * 100)}%;display:block"></span></span><span class="exp__val">${Math.round(e.weight * 100)}</span></div>`;
          }).join("")}
          <div class="small muted" style="margin-top:8px">Красный — рост фактора вредит, зелёный — помогает. Наведите на строку, чтобы увидеть, из каких данных это следует.</div>
        </div>
        ${ctx.data_quality.length ? `<div class="note">${ctx.data_quality.map(esc).join("<br>")}</div>` : ""}
        </div>
      </details>
      <section>
        <div class="feed-summary">
          <span><strong>${feed.summary.relevant}</strong>значимых событий</span>
          <span><strong>${feed.summary.risks}</strong>рисков</span>
          <span><strong>${feed.summary.opportunities}</strong>возможностей</span>
          ${feed.summary.merged_duplicates ? `<span class="muted">${feed.summary.merged_duplicates} повторов объединено</span>` : ""}
        </div>
        <div class="period" role="group" aria-label="Период">
          <span class="period__label">Период</span>
          ${["hour", "day", "week", "month", "all"].map((k) => `<button class="filter ${S.period === k ? "is-on" : ""}" data-period="${k}">${PERIOD_LABEL[k]}<span class="period__n">${feed.period_counts[k]}</span></button>`).join("")}
          <button class="btn btn--small period__brief" id="briefBtn" ${S.period === "all" ? 'disabled title="Выберите час, день, неделю или месяц"' : ""}>Сводка за ${esc(PERIOD_GEN[S.period === "all" ? "month" : S.period].replace(/^последн\S+ /, ""))}</button>
        </div>
        <div id="briefBox"></div>
        ${feed.sources.length ? `<div class="small muted sources">Источники за период: ${feed.sources.map((x) => `${esc(x.name)} ${x.count}`).join(" · ")}</div>` : ""}
        <div class="filters" role="group" aria-label="Фильтр ленты">
          ${[["all", "Все"], ["risk", "Риски"], ["opportunity", "Возможности"], ["watch", "Под наблюдением"]].map(([k, v]) =>
            `<button class="filter ${S.filter === k ? "is-on" : ""}" data-filter="${k}">${v}</button>`).join("")}
          <button class="filter ${S.demo ? "" : "is-on"}" id="demoToggle" title="Синтетические события для демонстрации">${S.demo ? "Скрыть демо-события" : "Только реальные новости"}</button>
          <button class="filter" id="refreshNews" title="Скачать свежие новости из RSS">Обновить новости</button>
        </div>
        ${S.status && S.status.news_refresh && S.status.news_refresh.last_at ? `<div class="small muted" style="margin:-6px 0 12px">Последнее обновление ленты: ${esc(fmtDate(S.status.news_refresh.last_at))} ${esc(String(S.status.news_refresh.last_at).slice(11, 16))}${S.status.news_refresh.enabled ? `, автоматически раз в ${S.status.news_refresh.interval_min} мин` : ""}</div>` : ""}
        <div class="feed">${items.length ? items.map(feedItem).join("") : `<div class="panel">${S.period === "all" ? "В этой категории пока нет событий. Выберите «Все»." : `За ${esc(PERIOD_GEN[S.period])} подходящих событий нет. Выберите более длинный период или категорию «Все».`}</div>`}</div>
        <div class="panel check-own">
          <div class="panel__title">Проверить свою новость</div>
          <p class="small muted" style="margin:0 0 10px">Вставьте ссылку на статью или текст любой новости — сервис оценит, как она касается компании, и подготовит разбор.</p>
          <textarea id="ownText" placeholder="https://… или текст: Правительство вводит пошлину 15% на импорт одежды и обуви из Китая с 1 января…"></textarea>
          <div class="check-own__row"><span id="ownResult" class="small muted"></span><button class="btn" id="ownBtn">Оценить влияние</button></div>
        </div>
      </section>
    </div>`;
  view.querySelectorAll("[data-filter]").forEach((b) => (b.onclick = () => { S.filter = b.dataset.filter; renderRadar(view); }));
  view.querySelectorAll("[data-period]").forEach((b) => (b.onclick = () => {
    S.period = b.dataset.period; store.set("qleap.period", S.period); S.feed = null; renderRadar(view);
  }));
  $("#briefBtn").onclick = () => runBrief(false);
  if (S.brief && S.brief.key === S.companyId + S.period + S.demo) renderBrief(S.brief.data);
  $("#demoToggle").onclick = () => { S.demo = !S.demo; S.feed = null; renderRadar(view); };
  $("#refreshNews").onclick = async () => {
    const b = $("#refreshNews");
    b.disabled = true; b.textContent = "Обновляю…";
    try {
      const r = await api("/api/v2/news/refresh", { method: "POST" });
      S.status = await api("/api/v2/status");
      S.feed = null;
      toast(`Скачано новостей: ${r.fetched}. В ленте реальных событий: ${r.real_events}`);
      renderRadar(view);
    } catch (e) { toast(e.message, true); b.disabled = false; b.textContent = "Обновить новости"; }
  };
  $("#ownBtn").onclick = async () => {
    const text = $("#ownText").value.trim();
    if (text.length < 10) return toast("Добавьте ссылку или текст новости — минимум одно предложение", true);
    $("#ownBtn").disabled = true;
    try {
      const r = await api("/api/v2/events", { method: "POST", body: { text, company_id: S.companyId, role: S.role } });
      $("#ownResult").innerHTML = `Релевантность ${r.score.relevance}/100 · ${IMPACT[r.score.impact]}. ${esc(short(r.score.why, 140))}`;
      S.quick[r.event.id] = { ...r.score, event: r.event };
      location.hash = `#/event/${r.event.id}`;
    } catch (e) { toast(e.message, true); } finally { $("#ownBtn").disabled = false; }
  };
}

function feedItem(x) {
  const ev = x.event;
  const factors = (ev.factors || []).slice(0, 4).map((f) => `<span class="chip">${esc(f.label)}</span>`).join("");
  return `<article class="item">
    ${scoreRing(x.relevance)}
    <div>
      <div class="item__top">
        <div>
          <div class="item__title">${esc(ev.title)}</div>
          <div class="item__meta"><span>${esc(ev.source_tag || "")}${(ev.also_reported_by || []).length ? ` и ещё ${ev.also_reported_by.length}: ${esc([...new Set(ev.also_reported_by.map((a) => a.source_tag))].slice(0, 4).join(", "))}` : ""}</span><span>${fmtDate(ev.published)}</span>${ev.is_synthetic ? `<span class="demo-tag" title="Синтетическое событие для демонстрации">Демо</span>` : ""}</div>
        </div>
        ${impactTag(x.impact)}
      </div>
      <div class="item__why">${feedChain(x)}</div>
      <div class="item__foot"><div class="chips">${factors}</div><a class="btn btn--small" href="#/event/${esc(ev.id)}">Разобрать для компании</a></div>
    </div>
  </article>`;
}

// ---------------------------------------------------------------- insight
const STAGES = [
  "Загружаю профиль компании, группу и контрагентов",
  "Классифицирую событие и оцениваю релевантность",
  "Планирую анализ и ищу позицию Альфа-Банка",
  "Прослеживаю цепочку через контрагентов и связанные события",
  "Формирую интерпретацию",
  "Проверяю выводы по источникам и при необходимости исправляю",
];

async function runInsight(view, eventId) {
  let i = 0;
  // Быстрая оценка (правила, без LLM) уже есть — показываем её сразу, пока агент готовит полный разбор.
  const q = S.quick[eventId] || (S.feed && S.feed.items.find((x) => x.event.id === eventId));
  const quickHtml = q ? `<div class="panel qa"><div class="qa__row">${scoreRing(q.relevance)}<div><div class="qa__title">${esc(q.event.title)}</div>
      <div class="small muted">${esc(q.event.source_tag || "")} · быстрая оценка до полного разбора</div></div>${impactTag(q.impact)}</div>
      <div class="item__why">${feedChain(q)}</div><p class="small muted" style="margin:10px 0 0">${esc(short(q.why || "", 220))}</p></div>` : "";
  const paint = () => {
    view.innerHTML = `<a class="back" href="#/radar">← К ленте</a>${quickHtml}<div class="working" aria-busy="true">
      <h2>Агент готовит разбор для ${esc(S.companyId)}</h2>
      <ol>${STAGES.map((s, k) => `<li class="${k < i ? "is-done" : k === i ? "is-on" : ""}">${s}</li>`).join("")}</ol>
      <p class="small muted" style="margin-top:14px">Обычно это занимает 30–90 секунд: агент читает статью, ищет позицию банка и проверяет свой вывод. Готовый разбор сохраняется в истории.</p></div>`;
  };
  paint();
  const timer = setInterval(() => { if (i < STAGES.length - 1) { i++; paint(); } }, 6000);
  try {
    const res = await api("/api/v2/insights", { method: "POST", body: { company_id: S.companyId, event_id: eventId, role: S.role } });
    clearInterval(timer);
    history.replaceState(null, "", `#/insight/${res.id}`);
    await renderInsight(view, res);
  } catch (e) {
    clearInterval(timer);
    throw e;
  }
}

function claimList(items, fallbackOrigin) {
  if (!items || !items.length) return `<p class="muted small">Нет данных.</p>`;
  return `<ul class="claims">${items.map((x) => `
    <li class="claim">${originTag(x.origin || fallbackOrigin)}
      <div><div class="claim__text">${esc(x.text)}${refs(x.evidence)}</div>
      ${x.mechanism ? `<div class="claim__sub">Механизм: ${esc(x.mechanism)}${x.horizon ? `. Горизонт: ${esc(x.horizon)}` : ""}</div>` : ""}</div></li>`).join("")}</ul>`;
}

async function renderInsight(view, d) {
  S.insight = d;
  if (d.company_id !== S.companyId) companyUi && companyUi.set(d.company_id);
  const ctx = await getCtx(d.company_id).catch(() => null);
  const ev = d.event;
  const topReason = (d.relevance.reasons || []).find((r) => r.type === "factor");
  const topCons = (d.consequences.risks[0] || d.consequences.opportunities[0] || {}).text;
  const actionsNoProduct = d.actions.filter((a) => !a.product);
  const products = d.actions.filter((a) => a.product);
  const evList = Object.entries(d.evidence).filter(([, v]) => v.used);

  view.innerHTML = `
    ${reportBar(d.id, `Разбор: ${short(d.headline, 60)}`)}
    <section class="ins-hero">
      <div class="ins-hero__event"><span>${esc(ev.is_synthetic ? "Синтетическое событие для демонстрации" : ev.source_tag || "")}, ${fmtDate(ev.published)}</span>${ev.is_synthetic ? `<span class="demo-tag">Демо</span>` : ""}<span>Для: ${esc(d.company.id)}, ${esc(d.role_label)}</span></div>
      <h1>${esc(d.headline)}</h1>
      <div class="ins-hero__badges">
        ${impactTag(d.impact)}
        <span class="chip">${SEV[d.severity] || ""}</span>
        <span class="chip">Горизонт: ${esc(d.horizon)}</span>
        <span class="chip" title="${esc(d.confidence.reasons.join("\n"))}">Уверенность: ${CONF[d.confidence.level]}</span>
      </div>
      ${ev.link ? `<a class="origin-link" href="${esc(ev.link)}" target="_blank" rel="noopener">Читать оригинал новости: ${esc(ev.source_tag || "источник")} ↗</a>` : `<div class="small muted" style="margin-top:10px">${ev.is_synthetic ? "Демонстрационное событие: первоисточника нет." : "Ссылка на оригинал недоступна."}</div>`}
    </section>

    <div class="ins-grid">
      <div>
        <section class="q"><div class="q__head"><span class="q__num">1</span><h2>Что произошло</h2></div>
          <p style="margin:0 0 6px">${esc(d.what_happened.summary)}</p>
          <details class="fold"><summary>Ключевые факты и что неизвестно (${d.what_happened.facts.length})</summary>
            ${articleNote(d)}
            ${claimList(d.what_happened.facts, "fact")}
            ${d.what_happened.unknowns.length ? `<div class="note">Не известно из источника: ${d.what_happened.unknowns.map(esc).join("; ")}</div>` : ""}
          </details>
        </section>
        <section class="q"><div class="q__head"><span class="q__num">2</span><h2>Почему это важно для ${esc(d.company.id)}</h2></div>
          ${claimList(d.why_it_matters, "ai")}
        </section>
        <section class="q"><div class="q__head"><span class="q__num">3</span><h2>Какие последствия возможны</h2></div>
          <div class="cols">
            <div><div class="col-title">${impactTag("risk")}</div>${claimList(d.consequences.risks, "ai")}</div>
            <div><div class="col-title">${impactTag("opportunity")}</div>${claimList(d.consequences.opportunities, "ai")}</div>
          </div>
          ${d.scenarios.length ? `<details class="fold"><summary>Сценарии развития (${d.scenarios.length})</summary><div class="scen">${d.scenarios.map((s) => `<div><b>${esc(s.name)}</b>${esc(s.trigger || "")}${s.effect ? `<div class="muted" style="margin-top:4px">${esc(s.effect)}</div>` : ""}</div>`).join("")}</div></details>` : ""}
        </section>
        <section class="q"><div class="q__head"><span class="q__num">4</span><h2>Что можно сделать</h2></div>
          ${actionsNoProduct.map((a) => `<div class="action"><div>${originTag(a.origin || "ai")} ${esc(a.text)}${refs(a.evidence)}</div><span class="owner">${OWNER[a.owner_role] || esc(a.owner_role || "")}${a.priority === "high" ? ", в первую очередь" : ""}</span></div>`).join("") || `<p class="muted small">Нет действий.</p>`}
          ${products.map((a) => `<div class="product"><div><div class="product__label">Предложение Альфа-Банка</div><div>${esc(a.product)}</div></div><button class="btn btn--small" data-product="${esc(a.product)}">Связаться с менеджером</button></div>`).join("")}
          ${d.open_questions.length ? `<details class="fold"><summary>Что стоит уточнить (${d.open_questions.length})</summary><ul>${d.open_questions.map((q) => `<li>${esc(q)}</li>`).join("")}</ul></details>` : ""}
        </section>
        <section class="q"><div class="q__head"><span class="q__num">5</span><h2>Как это оценивает Альфа-Банк</h2></div>
          ${d.bank_view.items.length ? d.bank_view.items.map((b) => {
            const src = (b.evidence || []).map((id) => d.evidence[id]).find((e) => e && e.type === "bank_research");
            return `<div class="bank-quote">${esc(b.text)}${refs(b.evidence)}<div class="bank-quote__src">${src ? `${esc(src.title)}, ${esc(src.date)}${src.stale ? " — отчёт устарел" : ""}` : "Центр макроэкономического анализа"}</div></div>`;
          }).join("") : ""}
          ${d.bank_view.note ? `<div class="note note--warn">${esc(d.bank_view.note)}</div>` : ""}
        </section>
        <section class="q"><details class="fold fold--plain"><summary><b>Источники и доказательства</b> (${evList.length})</summary>
          <ul class="evidence">${evList.map(([id, v]) => `<li><button data-ev="${esc(id)}"><span class="evidence__id">${esc(id)}</span><span><span class="evidence__title">${esc(v.title)}</span><br><span class="evidence__meta">${v.cross_source ? `Тот же сюжет: ${esc(v.source || "")}` : evType(v)}${v.date ? `, ${esc(v.date)}` : ""}${v.stale ? ", устарел" : ""}${v.synthetic ? ", демо" : ""}</span></span></button></li>`).join("")}</ul>
          <div class="legend">Метки утверждений: ${originTag("fact")} подтверждено новостью ${originTag("bank")} аналитика банка ${originTag("ai")} вывод модели</div>
        </details></section>

        <section class="q ask"><div class="q__head"><h2>Уточнить</h2></div>
          <div class="ask__sugg">
            ${["Какие контрагенты затронуты?", "Покажи первоисточники", "Что банк ожидает по ставке?", "Как это повлияет на ликвидность?"].map((s) => `<button data-q="${esc(s)}">${esc(s)}</button>`).join("")}
          </div>
          <div class="ask__log" id="askLog"></div>
          <form class="ask__form" id="askForm"><input id="askInput" maxlength="500" placeholder="Задайте вопрос по этому событию" aria-label="Вопрос" /><button class="btn">Спросить</button></form>
          <div class="fb">Разбор полезен? <button data-fb="1">Да</button><button data-fb="-1">Нет</button></div>
        </section>
      </div>

      <aside class="side">
        <div class="panel">
          <div class="panel__title">Уверенность в выводе</div>
          <div class="conf"><span class="conf__level">${CONF[d.confidence.level]}</span><span class="muted">${Math.round(d.confidence.score * 100)}/100</span></div>
          <div class="small muted">${d.mode === "llm" ? "Подготовлено AI, проверено критиком" : "Подготовлено аналитиком на правилах"}</div>
          <details class="fold"><summary>На чём держится оценка</summary><ul>${d.confidence.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></details>
        </div>
        <div class="panel graph">
          <div class="panel__title">Цепочка контрагентов</div>
          ${ctx ? graphSvg(ctx, d) : `<p class="muted small">Нет данных о связях.</p>`}
          <div class="small muted">Красным — контрагенты, чью отрасль затрагивает событие. ${ctx ? `Источник связей: ${ctx.counterparties.graph_source === "top3" ? "топ-контрагенты из профиля" : "платёжные данные"}.` : ""}</div>
        </div>
        <div class="panel">
          <details class="fold fold--plain"><summary><b>Как агент пришёл к выводу</b></summary>
            <ol class="timeline">${traceHtml(d.trace)}</ol>
            <div class="small muted">LLM-вызовов: ${d.usage.llm_calls.length}, стоимость ${d.usage.cost_rub} ₽, время ${d.usage.elapsed_sec} с.</div>
          </details>
        </div>
        ${d.related_events.length ? `<div class="panel"><div class="panel__title">Связанные события</div>${d.related_events.map((r) => `<p style="margin:0 0 10px"><a href="#/event/${esc(r.id)}">${esc(r.title)}</a><br><span class="small muted">Общие факторы: ${r.common_factors.map((f) => esc(f)).join(", ")}; ${IMPACT[r.impact]}</span></p>`).join("")}</div>` : ""}
      </aside>
    </div>`;

  const log = $("#askLog");
  const doAsk = async (q) => {
    log.insertAdjacentHTML("beforeend", `<div class="ask__q">${esc(q)}</div><div class="ask__a" id="pending">Ищу ответ в источниках…</div>`);
    try {
      const a = await api(`/api/v2/insights/${d.id}/ask`, { method: "POST", body: { question: q } });
      $("#pending").outerHTML = `<div class="ask__a">${originTag(a.origin)}<br>${esc(a.answer)}${refs(a.evidence)}</div>`;
    } catch (e) { $("#pending").outerHTML = `<div class="ask__a">${esc(e.message)}</div>`; }
  };
  $("#askForm").onsubmit = (e) => { e.preventDefault(); const q = $("#askInput").value.trim(); if (q) { $("#askInput").value = ""; doAsk(q); } };
  view.querySelectorAll("[data-q]").forEach((b) => (b.onclick = () => doAsk(b.dataset.q)));
  view.querySelectorAll("[data-fb]").forEach((b) => (b.onclick = async () => {
    view.querySelectorAll("[data-fb]").forEach((x) => x.classList.remove("is-on"));
    b.classList.add("is-on");
    await api("/api/v2/feedback", { method: "POST", body: { insight_id: d.id, company_id: d.company_id, event_id: ev.id, rating: +b.dataset.fb, role: d.role } });
    toast("Спасибо, оценка сохранена");
  }));
  view.querySelectorAll("[data-product]").forEach((b) => (b.onclick = () => toast("Заявка передана персональному менеджеру (демо)")));
  view.querySelectorAll("[data-pdf]").forEach((b) => (b.onclick = () => printReport(b.dataset.pdf)));
}

function reportBar(id, title) {
  return `<div class="report-bar no-print">
    <a class="back" href="#/radar">← К ленте</a>
    <span class="report-bar__sp"></span>
    <a class="btn btn--ghost btn--small" href="#/history">История</a>
    <button class="btn btn--small" data-pdf="${esc(title)}">Скачать PDF</button>
  </div>
  <div class="print-only print-head"><b>Альфа-Бизнес · Бизнес-радар</b><span>${esc(S.companyId)} · ${new Date().toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" })}</span></div>`;
}

// PDF: печать страницы в браузере (диалог «Сохранить как PDF»), все свёрнутые блоки раскрываются
function printReport(title) {
  const folds = [...document.querySelectorAll("details")];
  const was = folds.map((d) => d.open);
  folds.forEach((d) => (d.open = true));
  const oldTitle = document.title;
  document.title = `${title} · ${new Date().toISOString().slice(0, 10)}`;
  const restore = () => { folds.forEach((d, i) => (d.open = was[i])); document.title = oldTitle; window.removeEventListener("afterprint", restore); };
  window.addEventListener("afterprint", restore);
  window.print();
}

function articleNote(d) {
  const a = d.article || {};
  const link = d.event.link ? ` <a href="${esc(d.event.link)}" target="_blank" rel="noopener">Оригинал</a>` : "";
  let txt = "";
  if (a.method === "llm") txt = `Выжимка полного текста статьи, сделанная LLM; цифры в фактах сверены с текстом${a.dropped_facts ? `, отброшено неподтверждённых фактов: ${a.dropped_facts}` : ""}.`;
  else if (a.full_text_loaded || a.from_cache) txt = "Ключевые предложения из полного текста статьи.";
  else if (a.fetch_error) txt = `Полный текст недоступен (${a.fetch_error}) — разбор по заголовку и лиду.`;
  else if (d.event.kind === "market") txt = "Событие сформировано из официальных рыночных данных.";
  return txt || link ? `<p class="small muted" style="margin:0 0 12px">${esc(txt)}${link}</p>` : "";
}

function evType(v) {
  return { news: "Новость", company: "Данные о компании", exposure: "Модель экспозиций", counterparty: "Платёжные связи", bank_research: "Аналитика Альфа-Банка", related_news: "Связанная новость" }[v.type] || v.type;
}

function traceHtml(trace) {
  return trace.map((t) => {
    if (t.type === "tool") {
      return `<li class="t-tool">Инструмент <b>${esc(t.tool)}</b>${t.status !== "ok" ? ` — ${esc(t.status)}` : ""}, ${t.ms} мс</li>`;
    }
    const warn = t.level === "warn" || (t.issues && t.issues.length) || t.step === "adapt";
    let det = "";
    if (t.plan) det += `<ol class="timeline__det">${t.plan.map((p) => `<li>${esc(p)}</li>`).join("")}</ol>`;
    if (t.queries) det += `<div class="timeline__det">Запросы: ${t.queries.map((q) => esc(short(q, 60))).join("; ")}</div>`;
    if (t.issues && t.issues.length) det += `<div class="timeline__det">${t.issues.map((i) => esc(i.message)).join("<br>")}</div>`;
    if (t.counts) det += `<div class="timeline__det">${Object.entries(t.counts).map(([k, v]) => `${evType({ type: k })}: ${v}`).join(", ")}</div>`;
    return `<li class="${warn ? "t-warn" : "t-step"}"><div class="timeline__title">${esc(t.title)}</div>${det}</li>`;
  }).join("");
}

function graphSvg(ctx, d) {
  const hits = new Set((d.counterparty_impact || []).map((h) => h.id));
  const sup = ctx.counterparties.suppliers.slice(0, 4);
  const cus = ctx.counterparties.customers.slice(0, 4);
  const grp = ctx.company.group.members.slice(0, 3);
  if (!sup.length && !cus.length && !grp.length) return `<p class="muted small">У компании нет известных связей в данных.</p>`;
  const W = 320, H = 250, cx = 160, cy = 105;
  const nodes = [];
  const place = (arr, x, rel) => arr.forEach((n, i) => nodes.push({ ...n, x, y: 30 + (i + 0.5) * (150 / Math.max(arr.length, 1)), rel }));
  place(sup, 46, "Поставщик");
  place(cus, W - 46, "Покупатель");
  grp.forEach((n, i) => nodes.push({ ...n, x: cx - 70 + i * 70, y: 215, rel: "Группа" }));
  const line = (n) => `<line x1="${cx}" y1="${cy}" x2="${n.x}" y2="${n.y}" stroke="${hits.has(n.id) ? "var(--risk)" : "var(--line)"}" stroke-width="${hits.has(n.id) ? 2.5 : 1.5}" />`;
  const node = (n) => `<g><title>${esc(n.rel)} ${esc(n.id)}: ${esc(n.okved || "нет данных")}</title>
    <circle cx="${n.x}" cy="${n.y}" r="17" fill="${hits.has(n.id) ? "var(--risk-wash)" : "var(--bg)"}" stroke="${hits.has(n.id) ? "var(--risk)" : "var(--line)"}" stroke-width="1.5"/>
    <text x="${n.x}" y="${n.y + 4}" text-anchor="middle" font-size="9.5" fill="var(--ink-2)">${esc(n.id.replace("U_", ""))}</text>
    <text x="${n.x}" y="${n.y + 30}" text-anchor="middle" font-size="9" fill="var(--ink-3)">${esc(short(n.section_name || "н/д", 14))}</text></g>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Граф контрагентов компании">
    <text x="46" y="14" text-anchor="middle" font-size="10" fill="var(--ink-3)">поставщики</text>
    <text x="${W - 46}" y="14" text-anchor="middle" font-size="10" fill="var(--ink-3)">покупатели</text>
    ${nodes.map(line).join("")}
    <circle cx="${cx}" cy="${cy}" r="30" fill="var(--ai)"/>
    <text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${esc(ctx.company.id)}</text>
    ${nodes.map(node).join("")}
  </svg>`;
}

// ---------------------------------------------------------------- evidence drawer
async function openEvidence(id) {
  const v = S.insight && S.insight.evidence[id];
  if (!v) return;
  let body = `<div class="small muted">${esc(id)} · ${evType(v)}${v.date ? ", " + esc(v.date) : ""}</div><h2 id="drawerTitle">${esc(v.title)}</h2>`;
  if (v.stale) body += `<div class="note note--warn">Отчёт опубликован давно — используйте вывод с осторожностью.</div>`;
  if (v.synthetic) body += `<div class="note">Синтетическое демо-событие, не реальная новость.</div>`;
  if (v.type === "bank_research") {
    if (v.view_quotes && v.view_quotes.length) body += `<p><b>Позиция банка в фрагменте:</b></p>${v.view_quotes.map((q) => `<div class="bank-quote">${esc(q)}</div>`).join("")}`;
    body += `<div class="drawer__text">${esc(v.text)}</div><p class="small muted">Фрагмент отчёта Центра макроэкономического анализа Альфа-Банка (OCR).</p>`;
  } else {
    body += `<div class="drawer__text">${esc(v.text)}</div>`;
  }
  if (v.field || v.fields) body += `<p class="small muted">Поля данных: ${esc(v.field || (v.fields || []).join(", "))}</p>`;
  if (v.link) body += `<p><a class="btn btn--ghost" href="${esc(v.link)}" target="_blank" rel="noopener">Открыть первоисточник</a></p>`;
  if (v.event_id) body += `<p><a class="btn btn--ghost" href="#/event/${esc(v.event_id)}" onclick="closeDrawer()">Разобрать это событие</a></p>`;
  $("#drawerBody").innerHTML = body;
  $("#drawer").classList.add("is-open");
  $("#drawer").setAttribute("aria-hidden", "false");
  $("#drawerClose").focus();
}
function closeDrawer() {
  $("#drawer").classList.remove("is-open");
  $("#drawer").setAttribute("aria-hidden", "true");
}

// ---------------------------------------------------------------- quality
async function renderQuality(view) {
  view.innerHTML = `<div class="skeleton">Загрузка метрик…</div>`;
  const [m, tools, audit, reports, prov] = await Promise.all([api("/api/v2/metrics"), api("/api/v2/agent/tools"), api("/api/v2/agent/audit?limit=25"), api("/api/v2/research/reports"), api("/api/v2/model/provenance").catch(() => null)]);
  const pct = (v) => (v == null ? "—" : Math.round(v * 100) + "%");
  const k = (v, l, h) => `<div class="kpi"><div class="kpi__v">${v}</div><div class="kpi__l">${l}</div>${h ? `<div class="kpi__h">${h}</div>` : ""}</div>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Качество и контроль AI</h1><p>Метрики контента, персонализации и AI-компонентов, обратная связь пользователей, инструменты агента и журнал обращений.</p></div></div>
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

window.closeDrawer = closeDrawer;
document.addEventListener("DOMContentLoaded", init);
