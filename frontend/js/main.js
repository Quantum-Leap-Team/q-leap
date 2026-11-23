/* Запуск, пользователь и компании, экран входа, роутинг, загрузка ленты. */
// ---------------------------------------------------------------- init
async function init() {
  document.addEventListener("click", (e) => { if (e.target.closest('a[href*="/pdf"], #reportBtn')) track("pdf"); });
  $("#drawerClose").onclick = closeDrawer;
  initCitePopup();
  document.addEventListener("click", (e) => { if (!e.target.closest(".menu")) document.querySelectorAll(".menu__panel").forEach((p) => (p.hidden = true)); });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-gaugeinfo], [data-globeinfo], [data-moneyinfo]");
    if (!b) return;
    const box = b.closest(".w").querySelector(".gauge__info");
    box.hidden = !box.hidden; b.setAttribute("aria-expanded", String(!box.hidden));
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.querySelectorAll(".menu__panel").forEach((p) => (p.hidden = true)); });
  const markSeen = () => store.set("qleap.seen", isoNow());
  window.addEventListener("pagehide", markSeen);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") markSeen(); });
  $("#drawer").addEventListener("click", (e) => { if (e.target.id === "drawer") closeDrawer(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ev]");
    if (b && S.insight) { e.preventDefault(); openEvidence(b.dataset.ev, b.dataset.claim); }
  });
  document.addEventListener("keydown", (e) => {
    const c = e.target.closest && e.target.closest(".cite");
    if (c && (e.key === "Enter" || e.key === " ") && S.insight) { e.preventDefault(); openEvidence(c.dataset.ev, c.dataset.claim); }
  });

  try {
    S.status = await api("/api/v2/status");
  } catch (e) {
    $("#view").innerHTML = errorState(`Сервис недоступен: ${e.message}. Проверьте, что backend запущен.`);
    $("#view").querySelector("[data-retry]").onclick = () => location.reload();
    return;
  }
  S.roles = S.status.roles;
  if (!store.get("qleap.token")) { await showLogin(); return; }
  [S.me, S.factors] = await Promise.all([api("/api/v2/me"), api("/api/v2/factors").catch(() => ({}))]);
  const saved = store.get("qleap.company");
  S.companyId = saved && (S.scope === "all" || myIds().has(saved)) ? saved : S.me.companies[0].id;
  S.role = roleFor(S.companyId);
  initCompanyPicker();

  window.addEventListener("hashchange", route);
  $("#bellBtn").onclick = openNotes;
  $("#themeBtn").onclick = () => THEME.next();
  $("#tourBtn").onclick = () => { setMobileNav(false); TOUR.start(); };
  initMobileNav();
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { TOUR.stop(); setMobileNav(false); }
  });
  ACTIONS.load();
  THEME.apply(THEME.get());
  $("#fab").onclick = () => openAsk();
  NOTES.paint();
  BG.paint(); BG.start();
  route();
}

let companyUi = null;

function setMobileNav(open) {
  const bd = $("#navBackdrop"), btn = $("#navToggle");
  document.body.classList.toggle("nav-open", !!open);
  if (bd) bd.hidden = !open;
  if (btn) btn.setAttribute("aria-expanded", String(!!open));
}

function initMobileNav() {
  const toggle = $("#navToggle"), close = $("#navClose"), bd = $("#navBackdrop"), nav = $("#sideNav");
  if (toggle) toggle.onclick = () => setMobileNav(!document.body.classList.contains("nav-open"));
  if (close) close.onclick = () => setMobileNav(false);
  if (bd) bd.onclick = () => setMobileNav(false);
  if (nav) nav.querySelectorAll(".side-nav__item, .alfa-logo").forEach((a) => a.addEventListener("click", () => setMobileNav(false)));
  window.addEventListener("resize", () => { if (window.innerWidth > 768) setMobileNav(false); });
}

// ---------------------------------------------------------------- пользователь, компании, роли
// Пользователь — физлицо (мок интернет-банка) с доступом к нескольким компаниям; роль задаётся для каждой компании.
const myIds = () => new Set((S.me ? S.me.companies : []).map((x) => x.id));
// роль выбирается при входе (по умолчанию — роль учётки) и действует для всех компаний пользователя
const roleFor = () => store.get("qleap.role") || (S.me && S.me.role) || "cfo";
function setScope(all) {
  S.scope = all ? "all" : "mine"; store.set("qleap.scope", S.scope);
  if (!all && !myIds().has(S.companyId)) companyUi.set(S.me.companies[0].id);
}

function initCompanyPicker() {
  const cur = $("#companyCur"), list = $("#companyList");
  const search = $("#companySearch"), size = $("#companySize"), scopeAll = $("#scopeAll");
  const sizeLabel = { large: "крупный", medium: "средний", small: "малый" };
  const meta = (x) => `${esc(short(x.demo_label || x.okved || "?", 60))} · ${esc(sizeLabel[x.size_band] || x.size_band || "")} · ${esc(x.region || "")}${x.group_size > 1 ? (x.is_group_head ? ` · головная, группа ${x.group_size}` : ` · дочерняя, группа ${esc(x.group_revenue_fmt)}`) : ""}`;
  const known = {};
  S.me.companies.forEach((x) => (known[x.id] = x));
  const label = (id) => (known[id] || {}).demo_label || (known[id] || {}).okved || "";
  const paint = () => {
    S.role = roleFor(S.companyId);
    cur.textContent = `${S.companyId}${label(S.companyId) ? " · " + short(label(S.companyId), 30) : ""}`;
    const k = known[S.companyId] || {};
    $("#companyRole").textContent = [k.region, k.group_size > 1 ? `группа ${k.group_revenue_fmt}` : ""].filter(Boolean).join(" · ") || "Мои компании";
    $("#companyAva").textContent = (label(S.companyId) || S.companyId).replace(/[^A-Za-zА-Яа-яЁё]/g, "").slice(0, 1).toUpperCase() || "U";
    list.querySelectorAll(".company-item[data-uid]").forEach((el) => el.classList.toggle("company-item--active", el.dataset.uid === S.companyId && !location.hash.startsWith("#/portfolio")));
  };
  const toggle = $("#companyToggle"), pop = $("#companyBody");
  const setOpen = (v) => { pop.hidden = !v; toggle.setAttribute("aria-expanded", String(v)); if (v && S.scope === "all") search.focus(); };
  toggle.onclick = (e) => { e.stopPropagation(); setOpen(pop.hidden); };
  document.addEventListener("click", (e) => { if (!pop.hidden && !e.target.closest("#companyPanel")) setOpen(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !pop.hidden) { setOpen(false); toggle.focus(); } });
  if (!known[S.companyId]) api(`/api/v2/companies?q=${encodeURIComponent(S.companyId)}&limit=1`).then((r) => { if (r.items[0]) { known[S.companyId] = r.items[0]; paint(); } }).catch(() => {});

  const pick = (id) => {
    S.companyId = id; store.set("qleap.company", id); S.feed = null;
    paint();
    setOpen(false);
    if (location.hash.startsWith("#/portfolio")) location.hash = "#/radar"; else route();
  };
  const PAGE = 60;
  let shown = [], total = 0, loading = false, apiN = 0, apiTotal = 0;
  const itemHtml = (x) => `<div class="company-item" role="option" tabindex="0" data-uid="${esc(x.id)}">
      <div class="company-item__id">${esc(x.id)}${myIds().has(x.id) ? "" : ` <span class="demo-tag">Демо</span>`}</div>
      <div class="company-item__meta">${meta(x)}</div></div>`;
  const bind = (root) => root.querySelectorAll(".company-item[data-uid]").forEach((el) => {
    el.onclick = () => pick(el.dataset.uid);
    el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(el.dataset.uid); } };
  });
  const allRow = `<a class="company-item company-item--all" href="#/portfolio" id="pfRow">${ico("chart")} Все мои компании · ${S.me.companies.length}</a>`;
  const foot = () => `<div class="company-item__meta company-list__foot">${shown.length ? `Показано ${shown.length} из ${total.toLocaleString("ru-RU")}${apiN < apiTotal ? ": прокрутите вниз, чтобы загрузить ещё" : ""}` : "Ничего не найдено"}</div>`;
  const render = () => {
    const mine = S.scope !== "all";
    $("#companyFind").hidden = mine;
    $("#companyCount").textContent = mine ? `· ${S.me.companies.length}` : "· демо-режим";
    list.innerHTML = mine ? allRow + S.me.companies.map(itemHtml).join("") : shown.map(itemHtml).join("") + foot();
    bind(list);
    const pf = $("#pfRow"); if (pf) pf.onclick = () => setOpen(false);
    paint();
  };
  const url = (offset) => `/api/v2/companies?limit=${PAGE}&offset=${offset}&q=${encodeURIComponent(search.value.trim())}${size.value ? `&size_band=${size.value}` : "&segment=all"}`;
  let seq = 0;
  const load = async () => {
    if (S.scope !== "all") { render(); return; }
    const my = ++seq;
    list.innerHTML = `<div class="company-item__meta">Загрузка...</div>`;
    try {
      const r = await api(url(0));
      if (my !== seq) return;
      r.items.forEach((x) => (known[x.id] = known[x.id] || x));
      shown = r.items; apiN = r.items.length; apiTotal = total = r.total;
      render();
      list.scrollTop = 0;
    } catch (e) { if (my === seq) list.innerHTML = `<div class="company-item__meta">Ошибка: ${esc(e.message)}</div>`; }
  };
  const more = async () => {
    if (S.scope !== "all" || loading || apiN >= apiTotal) return;
    loading = true;
    const my = seq, have = new Set(shown.map((x) => x.id));
    try {
      const r = await api(url(apiN));
      if (my !== seq) return;
      const add = r.items.filter((x) => !have.has(x.id));
      add.forEach((x) => (known[x.id] = known[x.id] || x));
      apiN += r.items.length;
      shown = shown.concat(add);
      render();
    } catch { /* повторим при следующей прокрутке */ }
    loading = false;
  };
  list.addEventListener("scroll", () => { if (list.scrollTop + list.clientHeight > list.scrollHeight - 200) more(); });
  let t; search.oninput = () => { clearTimeout(t); t = setTimeout(load, 250); };
  size.onchange = load;
  scopeAll.checked = S.scope === "all";
  scopeAll.onchange = () => { setScope(scopeAll.checked); load(); route(); };
  companyUi = { set(id) { S.companyId = id; store.set("qleap.company", id); S.feed = null; paint(); }, paint: () => { paint(); render(); } };
  paint();
  load();
  $("#userName").textContent = S.me.user.short;
  $("#userAva").textContent = S.me.user.initials;
  const pill = $(".user-pill");
  pill.title = `${S.me.user.name} · ${S.roles[S.role] || S.me.role_label}. Нажмите, чтобы сменить пользователя`;
  pill.style.cursor = "pointer";
  pill.onclick = () => {
    openDrawer(`<div class="small muted">Пользователь интернет-банка</div><h2 id="drawerTitle">${esc(S.me.user.name)}</h2>
      <p>Роль: <b>${esc(S.roles[S.role] || S.me.role_label)}</b> · компаний: ${S.me.companies.length}</p>
      <p class="small muted">${esc(S.me.auth)}</p>
      <p><button class="btn" id="logoutBtn">Сменить пользователя</button></p>`);
    $("#logoutBtn").onclick = logout;
  };
}

function logout() {
  ["qleap.token", "qleap.role", "qleap.company"].forEach((k) => { try { localStorage.removeItem(k); } catch { /* приватный режим */ } });
  location.hash = "#/home"; location.reload();
}

// ---------------------------------------------------------------- экран входа (мок интернет-банка)
async function showLogin() {
  const d = await api("/api/v2/demo-users");
  const box = document.createElement("div");
  box.className = "login"; box.id = "login";
  box.innerHTML = `<div class="login__art"><div class="login__brand"><span class="alfa-logo__mark">A</span> Альфа-Бизнес</div>
      <canvas id="loginGlobe" width="520" height="520" aria-hidden="true"></canvas>
      <p class="login__tag">Бизнес-радар: новости и аналитика Альфа-Банка — через профиль вашей компании.</p></div>
    <div class="login__card">
      <h1>Вход в интернет-банк</h1>
      <p class="small muted">Демо-учётки: выберите пользователя — у каждого свои компании и роль. Пароль для всех: <b>${esc(d.password_hint)}</b>.</p>
      <div class="login__users">${d.items.map((u) => `<button class="login__user" type="button" data-login="${esc(u.login)}" data-role="${esc(u.role)}">
        <span class="user-pill__ava">${esc(u.initials)}</span><span><b>${esc(u.name)}</b><small>${esc(u.role_label)} · ${esc(u.companies.slice(0, 3).join(", "))}${u.companies.length > 3 ? ` и ещё ${u.companies.length - 3}` : ""}</small></span></button>`).join("")}</div>
      <form class="login__form" id="loginForm">
        <label>Логин<input class="alfa-input" id="lgLogin" autocomplete="username" value="${esc(d.items[0].login)}"></label>
        <label>Пароль<input class="alfa-input" id="lgPass" type="password" autocomplete="current-password" value="${esc(d.password_hint)}"></label>
        <label>Роль<select class="alfa-input" id="lgRole">${Object.entries(d.roles).map(([k, v]) => `<option value="${k}" ${k === d.items[0].role ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
        <div class="login__err small" id="lgErr" role="alert"></div>
        <button class="btn" type="submit">Войти</button>
      </form></div>`;
  document.body.appendChild(box);
  box.querySelectorAll("[data-login]").forEach((b) => (b.onclick = () => {
    $("#lgLogin").value = b.dataset.login; $("#lgRole").value = b.dataset.role;
    box.querySelectorAll("[data-login]").forEach((x) => x.classList.toggle("is-on", x === b));
  }));
  box.querySelector("[data-login]").classList.add("is-on");
  $("#loginForm").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api("/api/v2/login", { method: "POST", body: { login: $("#lgLogin").value, password: $("#lgPass").value } });
      store.set("qleap.token", r.token); store.set("qleap.role", $("#lgRole").value);
      try { localStorage.removeItem("qleap.company"); } catch { /* приватный режим */ }
      location.hash = "#/home"; location.reload();
    } catch (err) { $("#lgErr").textContent = err.message; }
  };
  drawGlobe($("#loginGlobe"), GEO.demoPoints());
}

function setActive(name) {
  document.querySelectorAll(".side-nav [data-route]").forEach((a) => a.classList.toggle("side-nav__item--active", a.dataset.route === name));
}

async function route() {
  const h = location.hash.replace(/^#\/?/, "") || "home";
  const [page, arg] = h.split("/");
  const view = $("#view");
  NOTES.read(location.hash);
  if (page !== "chat" && $("#chat").hidden) $("#fab").hidden = false;
  if (!$("#chat").hidden && Chat.root === $("#chat") && !$("#chat").contains(document.activeElement)) Chat.mount($("#chat")); // компания могла смениться
  paintStrip(page === "radar" ? S.companyId : page === "portfolio" ? "all" : null);
  if (page === "event" || page === "insight") {
    const i = S.feed ? S.feed.items.findIndex((x) => x.event.id === arg) : -1;
    track("insight_open", { event_id: page === "event" ? arg : undefined, rank: i >= 0 ? i + 1 : undefined });
  } else track("page", { page: page === "bank" ? "home" : page });
  S.insight = null;
  view.onclick = null;
  clearTimeout(S.pollTimer);
  try {
    if (page === "radar") { setActive("radar"); await renderRadar(view); }
    else if (page === "event") { setActive("radar"); await runInsight(view, arg); }
    else if (page === "insight") { setActive("radar"); await renderInsight(view, await api(`/api/v2/insights/${encodeURIComponent(arg)}`)); }
    else if (page === "search") { setActive("search"); await renderSearch(view); }
    else if (page === "history") { setActive("history"); await renderHistory(view); }
    else if (page === "brief") { setActive("radar"); await renderBriefPage(view, arg); }
    else if (page === "quality") { setActive("quality"); await renderQuality(view); }
    else if (page === "digest") { setActive("digest"); await renderDigest(view); }
    else if (page === "forecasts") { setActive("forecasts"); await renderForecasts(view); }
    else if (page === "calendar") { setActive("calendar"); await renderCalendar(view); }
    else if (page === "sources") { setActive("sources"); await renderSources(view); }
    else if (page === "actions") { setActive("actions"); await renderActions(view); }
    else if (page === "chat") { setActive("chat"); await renderChatPage(view); }
    else if (page === "portfolio") { setActive("radar"); await renderPortfolio(view); }
    else { setActive("home"); await renderHome(view); }
  } catch (e) {
    view.innerHTML = errorState(e.message);
    const r = view.querySelector("[data-retry]");
    if (r) r.onclick = () => route();
  }
  view.focus({ preventScroll: true });
}

async function loadFeed() {
  const key = S.companyId + S.role + S.demo + S.period;
  if (!S.feed || S.feed._key !== key) {
    S.feed = await api(`/api/v2/feed?company_id=${encodeURIComponent(S.companyId)}&role=${S.role}&limit=80&demo=${S.demo}&period=${S.period}`);
    S.feed._key = key;
    // шкала риска калибруется в фоне после запуска сервера: следующий переход возьмёт откалиброванную ленту
    if (S.feed.risk && !S.feed.risk.calibrated) setTimeout(() => { if (S.feed && S.feed._key === key) S.feed = null; }, 5000);
    checkNewRisks(S.feed);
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

const BRIEF_LABEL = { hour: "час", day: "сутки", week: "неделю", month: "месяц" };
const briefBtnText = () => `Сводка за ${BRIEF_LABEL[S.period] || BRIEF_LABEL.month}`;
