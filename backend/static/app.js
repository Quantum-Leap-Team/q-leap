/* Альфа-Бизнес · Бизнес-радар — SPA без сборки (vanilla JS). */
"use strict";

function store_get(k) { try { return localStorage.getItem(k); } catch { return null; } }
function loadJSON(k, d) { try { const v = JSON.parse(store_get(k) || "null"); return v ?? d; } catch { return d; } }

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
  histCompany: "",  // "" — все компании пользователя
  quick: {},
  search: "",
  shown: 20,
  autoBrief: false,
  ownOpen: false,
  actCompany: "",
  preview: null,
  seenPrev: store_get("qleap.seen"),
  saved: loadJSON("qleap.saved", {}),
  me: null,
  factors: {},
  scope: store_get("qleap.scope") || "mine",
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
// HTML-сущности из RSS (&laquo; …) в старых сохранённых данных сначала превращаем в символы, затем экранируем
const ENT = { laquo: "«", raquo: "»", quot: '"', amp: "&", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", apos: "'", lt: "<", gt: ">" };
const unent = (s) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, d, h, n) => (d ? String.fromCharCode(+d) : h ? String.fromCharCode(parseInt(h, 16)) : ENT[n.toLowerCase()] ?? m));
// внешние ссылки (первоисточники из RSS и от пользователя): только http(s), иначе «#»
const safeUrl = (u) => (/^https?:\/\//i.test(String(u || "").trim()) ? esc(String(u).trim()) : "#");
const esc = (s) => unent(unent(String(s ?? ""))).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* приватный режим */ } },
};

async function api(path, opts = {}) {
  const r = await fetch(path, {
    headers: { "Content-Type": "application/json", "X-Qleap-Scope": S.scope === "all" ? "all" : "mine",
      ...(store.get("qleap.token") ? { Authorization: `Bearer ${store.get("qleap.token")}` } : {}) },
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

function hideToast() { const t = $("#toast"); if (t) t.className = "toast"; toast._href = null; clearTimeout(toast._t); }
function toast(msg, err = false, act = null) {
  const t = $("#toast");
  toast._href = act ? act.href : null;
  t.textContent = msg;
  if (act) {
    const a = document.createElement("a");
    a.href = act.href; a.textContent = act.label; a.className = "toast__act";
    a.onclick = () => { NOTES.read(act.href); hideToast(); };
    t.append(" ", a);
  }
  t.className = "toast is-on" + (err ? " toast--err" : "") + (act ? " toast--act" : "");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.className = "toast"), act ? 15000 : 3200);
}

// Иконки (линейные, как в интернет-банке)
const ICONS = {
  brief: "M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h5",
  check: "M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Zm5-2 5 5M8.5 11l2 2 3.5-4",
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  pdf: "M12 4v11m0 0-4-4m4 4 4-4M5 20h14",
  star: "m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z",
  info: "M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18Zm0-10v6m0-9.5v.5",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
  expand: "M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7",
  shrink: "M4 14h6v6M20 10h-6V4M10 14l-7 7M14 10l7-7",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  chart: "M4 20V10m6 10V4m6 16v-7m4 7H3",
};
const ico = (n) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;

// Уведомления о готовых отчётах (колокольчик в шапке); хранятся в браузере.
const NOTES = {
  key: "qleap.notes",
  get() { return loadJSON(this.key, []); },
  add(title, href) {
    const xs = [{ title, href, t: isoNow(), unread: true }, ...this.get()].slice(0, 30);
    store.set(this.key, JSON.stringify(xs)); this.paint();
    browserNotify(title, href);
  },
  readAll() { store.set(this.key, JSON.stringify(this.get().map((x) => ({ ...x, unread: false })))); this.paint(); hideToast(); },
  clear() { store.set(this.key, "[]"); this.paint(); hideToast(); },
  read(href) {
    const xs = this.get();
    if (!xs.some((x) => x.unread && x.href === href)) return;
    store.set(this.key, JSON.stringify(xs.map((x) => (x.href === href ? { ...x, unread: false } : x)))); this.paint();
    if ((toast._href || "") === href) hideToast();
  },
  paint() {
    const n = this.get().filter((x) => x.unread).length, el = $("#bellCount");
    if (el) { el.hidden = !n; el.textContent = n; }
  },
};

function openDrawer(html) {
  $("#drawerBody").innerHTML = html;
  $("#drawer").classList.add("is-open"); $("#drawer").setAttribute("aria-hidden", "false"); $("#drawerClose").focus();
}

// Уведомления в браузере (Notification API): готовые отчёты и новые сильные риски, когда вкладка в фоне
function browserNotify(title, href) {
  try {
    if (!("Notification" in window) || Notification.permission !== "granted" || !document.hidden) return;
    const n = new Notification("Бизнес-радар", { body: title, tag: href, icon: "/favicon.ico" });
    n.onclick = () => { window.focus(); location.hash = href; n.close(); };
  } catch { /* браузер без поддержки */ }
}
// Новые сильные риски (значимость от 70) после обновления ленты — в колокольчик и уведомление браузера
function checkNewRisks(feed) {
  const key = `qleap.riskseen.${S.companyId}`, seen = new Set(loadJSON(key, []));
  const fresh = feed.items.filter((x) => (x.impact === "risk" || x.impact === "mixed") && x.relevance >= 70 && !x.event.is_synthetic && !seen.has(x.event.id));
  if (seen.size) fresh.slice(0, 3).forEach((x) => NOTES.add(`Новый риск для ${S.companyId}: ${short(x.event.title, 100)}`, `#/event/${x.event.id}`));
  fresh.forEach((x) => seen.add(x.event.id));
  store.set(key, JSON.stringify([...seen].slice(-300)));
}

function openNotes() {
  const xs = NOTES.get();
  const when = (iso) => new Date(iso + "Z").toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const pending = Object.values(BG.get());
  const perm = "Notification" in window ? Notification.permission : "unsupported";
  const due = ACTIONS.open().filter((x) => ACTIONS.late(x) || ACTIONS.soon(x)).slice(0, 5);
  openDrawer(`<div class="small muted">Альфа-Бизнес</div><h2 id="drawerTitle">Уведомления</h2>
    ${perm === "default" ? `<p><button class="btn btn--ghost btn--small" id="notifOn">🔔 Включить уведомления в браузере</button> <span class="small muted">о готовых отчётах и новых сильных рисках</span></p>`
      : perm === "granted" ? `<p class="small muted">Уведомления в браузере включены: придут, когда вкладка в фоне. <button class="btn btn--text small" id="notifTest">Отправить тестовое</button></p>` : ""}
    ${pending.length ? `<div class="banner"><span class="spinner"></span><div>AI готовит ${pending.length > 1 ? `отчёты: ${pending.length}` : "разбор"}. Можно продолжать работу: сообщим, когда будет готово.</div></div>` : ""}
    ${due.length ? `<div class="panel__title">Сроки по моим действиям</div><ul class="notes">${due.map((x) => { const n = daysTo(x.due);
      return `<li class="${ACTIONS.late(x) ? "is-new" : ""}"><span class="notes__dot"></span><div><div class="notes__t"><a href="#/actions" data-close>${esc(short(x.text, 100))}</a></div><div class="small ${ACTIONS.late(x) ? "bad" : "muted"}">${n < 0 ? `срок прошёл ${-n} ${plural(-n, "день", "дня", "дней")} назад` : n === 0 ? "срок сегодня" : `через ${n} ${plural(n, "день", "дня", "дней")}`}${x.owner ? ` · ${esc(x.owner)}` : ""}</div></div></li>`; }).join("")}</ul><div class="panel__title">Уведомления</div>` : ""}
    ${xs.length ? `<p class="notes-clear"><button class="btn btn--text small" id="notesClear" type="button">Очистить уведомления</button></p><ul class="notes">${xs.map((x) => `<li class="${x.unread ? "is-new" : ""}"><span class="notes__dot"></span><div><div class="notes__t"><a href="${esc(x.href)}" data-close>${esc(x.title)}</a></div><div class="small muted">${esc(when(x.t))}</div></div></li>`).join("")}</ul>`
      : `<p class="muted">Пока ничего нет. Когда AI закончит разбор или сводку в фоне, уведомление появится здесь.</p>`}`);
  $("#drawerBody").querySelectorAll("[data-close]").forEach((a) => (a.onclick = closeDrawer));
  const clr = $("#notesClear"); if (clr) clr.onclick = () => { NOTES.clear(); openNotes(); toast("Уведомления очищены"); };
  const on = $("#notifOn"); if (on) on.onclick = async () => { const r = await Notification.requestPermission(); toast(r === "granted" ? "Уведомления в браузере включены" : "Браузер не разрешил уведомления"); openNotes(); };
  const tst = $("#notifTest"); if (tst) tst.onclick = () => { try { new Notification("Бизнес-радар", { body: "Тестовое уведомление: всё работает" }); } catch { toast("Браузер не показал уведомление", true); } };
  NOTES.readAll();
}

// Тема оформления: системная → светлая → тёмная (по кругу); выбор хранится в браузере
const THEME = {
  order: ["auto", "light", "dark"],
  label: { auto: "Тема: как в системе", light: "Тема: светлая", dark: "Тема: тёмная" },
  get() { return store.get("qleap.theme") || "auto"; },
  apply(t) {
    if (t === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    const b = $("#themeBtn");
    if (b) { b.title = this.label[t]; b.setAttribute("aria-label", this.label[t]); }
  },
  next() {
    const t = this.order[(this.order.indexOf(this.get()) + 1) % this.order.length];
    store.set("qleap.theme", t); this.apply(t); toast(this.label[t]);
  },
};

// AI-ассистент: небольшое окно чата в углу, как поддержка в интернет-магазине. Можно развернуть
// или открыть в отдельной вкладке (#/chat). История хранится в браузере отдельно для каждой компании.
const CHAT_EXAMPLES = ["Как ключевая ставка влияет на нашу компанию?", "Какие главные риски на этой неделе?", "Что банк ожидает по курсу рубля?"];
const Chat = {
  key: () => `qleap.chat.${S.companyId}`,
  log() { return loadJSON(this.key(), []); },
  save(xs) { store.set(this.key(), JSON.stringify(xs.slice(-40))); },
  root: null,
  busy: false,
  open(wide) {
    const w = $("#chat");
    w.hidden = false; $("#fab").hidden = true;
    if (wide !== undefined) w.classList.toggle("chat--wide", wide);
    this.mount(w);
    $("#chatQ", w).focus();
  },
  close() { $("#chat").hidden = true; $("#fab").hidden = false; },
  // разметка окна; на странице #/chat то же окно встраивается в экран
  mount(root, page = false) {
    this.root = root;
    root.innerHTML = `<div class="chat__head">
        <span class="chat__ava">✦</span>
        <div class="chat__title"><b>AI-ассистент</b><small>${esc(S.companyId)} · новости и аналитика Альфа-Банка</small></div>
        <button class="chat__btn" type="button" data-chat="clear" title="Очистить историю" aria-label="Очистить историю">${ico("trash")}</button>
        ${page ? "" : `<button class="chat__btn" type="button" data-chat="wide" title="Развернуть" aria-label="Развернуть">${ico(root.classList.contains("chat--wide") ? "shrink" : "expand")}</button>
        <button class="chat__btn" type="button" data-chat="tab" title="Открыть в отдельной вкладке" aria-label="Открыть в отдельной вкладке">${ico("external")}</button>
        <button class="chat__btn" type="button" data-chat="close" title="Свернуть" aria-label="Свернуть">×</button>`}
      </div>
      <div class="chat__log" id="chatLog" aria-live="polite"></div>
      <form class="chat__form" id="chatForm"><textarea id="chatQ" rows="1" placeholder="Спросите о вашей компании…" aria-label="Вопрос"></textarea>
        <button class="chat__send" type="submit" aria-label="Отправить">↑</button></form>`;
    root.querySelectorAll("[data-chat]").forEach((b) => (b.onclick = () => {
      const a = b.dataset.chat;
      if (a === "close") this.close();
      else if (a === "wide") { root.classList.toggle("chat--wide"); this.mount(root); }
      else if (a === "tab") { window.open(`${location.pathname}#/chat`, "_blank", "noopener"); this.close(); }
      else if (a === "clear") { this.save([]); this.paint(); }
    }));
    const q = $("#chatQ", root);
    q.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#chatForm", root).requestSubmit(); } };
    q.oninput = () => { q.style.height = "auto"; q.style.height = Math.min(q.scrollHeight, 120) + "px"; };
    $("#chatForm", root).onsubmit = (e) => { e.preventDefault(); const t = q.value.trim(); if (t) { q.value = ""; q.oninput(); this.send(t); } };
    this.paint();
  },
  paint() {
    const log = this.root && $("#chatLog", this.root);
    if (!log) return;
    const xs = this.log();
    log.innerHTML = (xs.length ? "" : `<div class="chat__hello">Здравствуйте! Отвечу на вопросы о том, как события влияют на ${esc(S.companyId)}. У каждого утверждения — ссылка на источник.</div>
      <div class="chat__sugg">${CHAT_EXAMPLES.map((x) => `<button type="button" data-chatex="${esc(x)}">${esc(x)}</button>`).join("")}</div>`)
      + xs.map((m) => (m.role === "user" ? `<div class="chat__q">${esc(m.text)}</div>` : this.answer(m))).join("")
      + (this.busy ? `<div class="chat__a chat__a--busy"><span class="spinner"></span> Ищу в новостях и отчётах банка…</div>` : "");
    log.querySelectorAll("[data-chatex]").forEach((b) => (b.onclick = () => this.send(b.dataset.chatex)));
    // новый ответ показываем с начала, а не с конца
    const last = log.lastElementChild;
    log.scrollTop = last && last.classList.contains("chat__a") && !this.busy ? last.offsetTop - log.offsetTop - 60 : log.scrollHeight;
  },
  answer(m) {
    if (m.error) return `<div class="chat__a chat__a--err">Не удалось получить ответ: ${esc(m.error)}</div>`;
    const r = m.r, byN = Object.fromEntries((r.sources || []).map((x) => [x.n, x]));
    const text = esc(r.answer).replace(/\[(\d+)\]/g, (_, n) => {
      const x = byN[n];
      return x ? `<sup class="cite" tabindex="0" data-tt="${esc(short(x.title, 90))}" data-tq="${esc(short(x.quote, 240))}">${n}</sup>` : "";
    }).replace(/\n/g, "<br>");
    return `<div class="chat__a"><div>${text}</div>
      ${(r.sources || []).length ? `<details class="chat__src"><summary>Источники · ${r.sources.length}</summary><ol>${r.sources.map((x) => `<li><span class="cite">${x.n}</span> ${x.event_id ? `<a href="#/event/${esc(x.event_id)}">${esc(short(x.title, 90))}</a>` : esc(short(x.title, 90))}${x.link ? ` · <a href="${safeUrl(x.link)}" target="_blank" rel="noopener">оригинал ↗</a>` : ""}<span class="muted"> ${esc(x.source || "")}${x.date ? `, ${esc(String(x.date).slice(0, 10))}` : ""}</span></li>`).join("")}</ol></details>` : ""}</div>`;
  },
  async send(q) {
    if (this.busy) return;
    const cid = S.companyId, key = this.key();
    const xs = this.log(); xs.push({ role: "user", text: q, t: isoNow() }); this.save(xs);
    this.busy = true; this.paint();
    let m;
    try { m = { role: "ai", r: await api("/api/v2/assist", { method: "POST", body: { company_id: cid, question: q, role: S.role } }), t: isoNow() }; }
    catch (e) { m = { role: "ai", error: e.message, t: isoNow() }; }
    const cur = loadJSON(key, []); cur.push(m); store.set(key, JSON.stringify(cur.slice(-40)));
    this.busy = false; this.paint();
    if (location.hash.startsWith("#/chat") && $(".chats")) renderChatPage($("#view"));
  },
};

function openAsk(question = "", auto = false) {
  Chat.open();
  if (question && auto) Chat.send(question);
  else if (question) $("#chatQ").value = question;
}

// Раздел «Чаты»: слева переписки по компаниям (у каждой компании своя история), справа — сам чат
async function renderChatPage(view) {
  $("#chat").hidden = true; $("#fab").hidden = true;
  const comps = [...S.me.companies];
  if (!comps.some((c) => c.id === S.companyId)) comps.unshift({ id: S.companyId, demo_label: `${S.companyId} · демо` });
  const last = (id) => { const xs = loadJSON(`qleap.chat.${id}`, []); return xs[xs.length - 1]; };
  const when = (iso) => (iso ? new Date(iso + "Z").toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
  const item = (c) => {
    const m = last(c.id);
    const prev = m ? (m.role === "user" ? `Вы: ${m.text}` : m.error ? "Ошибка ответа" : (m.r.answer || "").replace(/\[\d+\]/g, "")) : "Нет сообщений";
    return `<button class="chats__item ${c.id === S.companyId ? "is-on" : ""}" type="button" data-chatc="${esc(c.id)}">
      <span class="company__ava">${esc((c.demo_label || c.okved || "U").replace(/[^A-Za-zА-Яа-яЁё]/g, "").slice(0, 1).toUpperCase())}</span>
      <span class="chats__txt"><span class="chats__top"><b>${esc(short(c.demo_label || c.okved || c.id, 28))}</b><small>${esc(m ? when(m.t) : "")}</small></span>
      <span class="chats__prev">${esc(short(prev, 70))}</span></span></button>`;
  };
  // свежие переписки сверху, компании без сообщений — в прежнем порядке
  comps.sort((a, b) => String((last(b.id) || {}).t || "").localeCompare(String((last(a.id) || {}).t || "")));
  view.innerHTML = `<div class="chats"><aside class="chats__list" aria-label="Чаты по компаниям"><div class="chats__head">Чаты</div>${comps.map(item).join("")}</aside>
    <div class="chat chat--page" id="chatPage"></div></div>`;
  view.querySelectorAll("[data-chatc]").forEach((b) => (b.onclick = () => { companyUi.set(b.dataset.chatc); renderChatPage(view); }));
  Chat.mount($("#chatPage"), true);
}

// Фоновые отчёты: пока AI уточняет разбор, можно листать приложение; о готовности скажем уведомлением.
const BG = {
  key: "qleap.pending", timer: null,
  get() { return loadJSON(this.key, {}); },
  put(m) { store.set(this.key, JSON.stringify(m)); this.paint(); },
  add(id, title) {
    const m = this.get();
    if (!m[id]) m[id] = { title: title || "", t: Date.now() };
    this.put(m);
    this.start();
  },
  drop(id) { const m = this.get(); delete m[id]; this.put(m); },
  paint() {
    const n = Object.keys(this.get()).length, el = $("#bgPill");
    if (!el) return;
    el.hidden = !n;
    el.title = n > 1 ? `AI готовит отчёты: ${n}` : "AI уточняет разбор";
  },
  start() {
    if (this.timer || !Object.keys(this.get()).length) return;
    this.timer = setInterval(() => this.tick(), 4000);
  },
  async tick() {
    const m = this.get(), ids = Object.keys(m);
    if (!ids.length) { clearInterval(this.timer); this.timer = null; return; }
    for (const id of ids) {
      if (Date.now() - m[id].t > 240000) { this.drop(id); continue; }
      let d;
      try { d = await api(`/api/v2/insights/${encodeURIComponent(id)}`); } catch { continue; }
      if (d.status === "draft") continue;
      this.drop(id);
      const here = location.hash.includes(id);
      if (here && S.insight && S.insight.id === id && S.insight.status === "draft") {
        const y = window.scrollY;
        await renderInsight($("#view"), d);
        window.scrollTo(0, y);
        toast(d.mode === "llm" ? "Разбор уточнён AI" : "Разбор готов");
      } else if (!here) {
        toast(`Полный разбор готов: ${short(m[id].title || d.headline || "", 60)}`, false, { href: `#/insight/${id}`, label: "Открыть" });
      }
      NOTES.add(`Разбор готов: ${short(d.headline || m[id].title || "", 110)}`, `#/insight/${id}`);
    }
  },
};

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

function scoreBadge(v) {
  const cls = v >= 70 ? "high" : v >= 45 ? "mid" : "low";
  return `<span class="score score--${cls}" title="Значимость для вашей компании: ${v} из 100">${v}<small>/100</small></span>`;
}

const impactTag = (i) => `<span class="impact impact--${esc(i)}">${IMPACT[i] || "Под наблюдением"}</span>`;
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : "");
const originTag = (o) => `<span class="origin origin--${esc(o)}">${ORIGIN[o] || o}</span>`;

// Ссылки на основания вывода: вместо кодов (N1, F:okved, X:construction) — понятные подписи.
const MONTHS = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const monthYear = (d) => { const m = String(d || "").match(/^(\d{4})-(\d{2})/); return m ? `${MONTHS[+m[2] - 1]} ${m[1]}` : ""; };
function refInfo(id) {
  const v = S.insight && S.insight.evidence && S.insight.evidence[id];
  const t = v && v.type;
  const title = v ? v.title : id;
  if (t === "news") return { label: "Новость", cls: "news", tip: title };
  if (t === "related_news") return { label: "Связанная новость", cls: "news", tip: title };
  if (t === "bank_research") return { label: monthYear(v.date) ? `Отчёт банка · ${monthYear(v.date)}` : "Отчёт банка", cls: "bank", tip: title };
  if (t === "exposure") return { label: short(String(title).replace(/^Экспозиция:\s*/, ""), 26), cls: "data", tip: `Фактор влияния на компанию: ${String(title).replace(/^Экспозиция:\s*/, "")}` };
  if (t === "counterparty") return { label: short(title, 26), cls: "data", tip: title };
  if (t === "company") return { label: short(title, 26), cls: "data", tip: `Данные о компании: ${title}` };
  return { label: id, cls: "data", tip: title };
}

// ---------------------------------------------------------------- сноски-цитаты (как в AlphaSense)
// Рядом с утверждением ставятся небольшие номера [1] [2]. При наведении показывается цитата из источника,
// по клику открывается источник с подсвеченным фрагментом. Полный нумерованный список — в блоке «Источники».
const SHOW_INLINE_REFS = true;
const CITE = { map: {}, n: 0 };
const citeReset = () => { CITE.map = {}; CITE.n = 0; };
const citeNum = (id) => (CITE.map[id] ||= ++CITE.n);

const _words = (t) => (String(t || "").toLowerCase().match(/[а-яёa-z0-9]{4,}/g) || []).map((w) => w.slice(0, 6));
function bestSentence(text, claim) {
  const sents = String(text || "").split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter((x) => x.length > 20);
  if (!sents.length) return String(text || "").slice(0, 220);
  const cw = new Set(_words(claim));
  let best = sents[0], bs = -1;
  for (const x of sents) { const sc = _words(x).filter((w) => cw.has(w)).length; if (sc > bs) { bs = sc; best = x; } }
  return best;
}

function refs(ids, claim = "") {
  if (!SHOW_INLINE_REFS || !ids || !ids.length) return "";
  const uniq = [...new Set(ids)].slice(0, 4);
  return `<span class="cites">${uniq.map((id) => {
    const r = refInfo(id), v = S.insight && S.insight.evidence && S.insight.evidence[id];
    const quote = v ? short(bestSentence(v.text, claim), 260) : "";
    return `<sup class="cite cite--${r.cls}" tabindex="0" role="button" data-ev="${esc(id)}" data-claim="${esc(claim)}" data-tt="${esc(r.cls === "news" ? short(r.tip, 90) : r.label)}" data-tq="${esc(quote)}">${citeNum(id)}</sup>`;
  }).join("")}</span>`;
}

// всплывающая карточка цитаты
function initCitePopup() {
  const pop = document.createElement("div");
  pop.className = "cite-pop"; pop.hidden = true; pop.setAttribute("role", "tooltip");
  document.body.appendChild(pop);
  const show = (el) => {
    const tt = el.dataset.tt, tq = el.dataset.tq;
    if (!tt && !tq) return;
    pop.innerHTML = `<div class="cite-pop__t">${esc(tt || "")}</div>${tq ? `<div class="cite-pop__q">«${esc(tq)}»</div>` : ""}<div class="cite-pop__h">Нажмите, чтобы открыть источник</div>`;
    pop.hidden = false;
    const r = el.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
    pop.style.left = `${Math.max(8, Math.min(r.left - 16, innerWidth - pw - 8))}px`;
    pop.style.top = `${r.bottom + 8 + ph > innerHeight ? Math.max(8, r.top - ph - 8) : r.bottom + 8}px`;
  };
  const hide = () => (pop.hidden = true);
  document.addEventListener("mouseover", (e) => { const c = e.target.closest(".cite"); if (c) show(c); });
  document.addEventListener("mouseout", (e) => { if (e.target.closest(".cite")) hide(); });
  document.addEventListener("focusin", (e) => { const c = e.target.closest(".cite"); if (c) show(c); });
  document.addEventListener("focusout", hide);
  document.addEventListener("scroll", hide, true);
}

// Одна понятная строка «почему это про вас» вместо технической цепочки.
const REASON_TEXT = {
  subsector: "Касается именно вашего вида деятельности",
  sector: "Затрагивает вашу отрасль",
  counterparty: "Затрагивает отрасли ваших ключевых контрагентов",
  group: "Касается отраслей компаний вашей группы",
  region: "Упоминается ваш регион",
  semantic: "Тема близка профилю вашего бизнеса",
};
function whyLine(item) {
  const rs = item.reasons || [];
  const f = rs.find((r) => r.type === "factor");
  const parts = [];
  if (f) {
    const sig = f.event_signal && f.event_signal !== "направление не определено" ? ` — ${f.event_signal}` : "";
    const more = rs.filter((r) => r.type === "factor" && r !== f).slice(0, 1).map((r) => r.label);
    parts.push(`Влияет на «${f.label}»${sig}${more.length ? `, также «${more[0]}»` : ""}`);
  }
  const other = rs.find((r) => REASON_TEXT[r.type]);
  if (other && (!f || other.value >= 0.5)) parts.push(REASON_TEXT[other.type]);
  return parts.join(". ") || short(item.why || "", 140) || "Связь с профилем компании слабая";
}

// ---------------------------------------------------------------- состояния интерфейса
const skeleton = (n = 4, cls = "") => Array.from({ length: n }, () => `<div class="skeleton-row ${cls}"></div>`).join("");
const emptyState = (title, text, action = "") => `<div class="state"><h3>${esc(title)}</h3><p>${esc(text)}</p>${action}</div>`;
const errorState = (msg) => `<div class="state state--error" role="alert"><h3>Не удалось загрузить данные</h3><p>${esc(msg)}</p>
  <button class="btn" data-retry>Повторить</button> <a class="btn btn--ghost" href="#/home">На главную</a></div>`;

// ---------------------------------------------------------------- тур по сервису для жюри
// Подсвечивает элемент и объясняет его; «Авто» листает шаги сам.
const TOUR = {
  steps: [
    { hash: "#/home", sel: '.side-nav [data-route="radar"]', t: "Точка входа", x: "Бизнес-радар — пункт меню интернет-банка Альфа-Бизнес с пометкой «Новое» и числом важных событий." },
    { hash: "#/home", sel: ".hero", t: "Главная", x: "Выручка компании и группы, что требует внимания и промо радара." },
    { hash: "#/radar", sel: "#strip", t: "Ваши компании", x: "Пользователь — физлицо с доступом к нескольким компаниям. Переключение в один клик, у каждой — уровень риска." },
    { hash: "#/radar", sel: ".hero .todo", t: "Требует внимания", x: "Только сильные события (значимость от 60): по замерам 1–4 риска в неделю на компанию." },
    { hash: "#/radar", sel: ".feed .item", t: "Почему это про вас", x: "Оценка связи с компанией, тип источника и объяснение: какой фактор и через какой признак компании. «×» — не про мой бизнес: похожие опустятся ниже." },
    { hash: "#/radar", sel: ".gauge", t: "Индикатор риска", x: "Накопленный риск за период относительно крупных компаний. Кнопка «i» объясняет расчёт." },
    { hash: "#/radar", sel: "#briefBtn", t: "Сводка за период", x: "Черновик за секунду, AI-синтез с позицией банка — в фоне. Можно скачать PDF." },
    { hash: "#/portfolio", sel: ".hits", t: "Все компании", x: "Одно событие — один раз, с влиянием на каждую компанию группы." },
    { hash: "event", sel: ".imap", t: "Карта влияния", x: "Событие → фактор → признак компании → эффект: как новость доходит до бизнеса." },
    { hash: "event", sel: ".whatif", t: "Что если", x: "Калькулятор допущений: двигайте ставку и курс, подставьте свой долг и импорт — эффект в рублях." },
    { hash: "event", sel: "[data-act]", t: "Мои действия", x: "Любой шаг из разбора — в доску «сделать → в работе → готово» с исполнителем и сроком; обращение к менеджеру с сообщением по разбору." },
    { hash: "#/actions", sel: ".kanban, .state", t: "Мои действия", x: "Сроки, поручения ролям, перетаскивание, все сроки в календарь одним файлом, отчёт для руководителя и статусы обращений в банк." },
    { hash: "event", sel: ".ins-side", t: "Трассировка", x: "Уверенность, цепочка контрагентов и «Как агент пришёл к выводу»: план, инструменты, критик." },
    { hash: null, sel: "#fab", t: "AI-ассистент", x: "Вопросы о компании со ссылками на источники; история — в разделе «Чаты»." },
  ],
  i: 0, timer: null,
  start() { this.i = 0; this.show(); },
  stop() { clearInterval(this.timer); this.timer = null; const o = $("#tour"); if (o) o.remove(); },
  async show() {
    const st = this.steps[this.i];
    if (!st) return this.stop();
    if (st.hash === "event") {
      const first = S.feed && S.feed.items[0];
      if (first && !location.hash.startsWith("#/event/") && !location.hash.startsWith("#/insight/")) location.hash = `#/event/${first.event.id}`;
    } else if (st.hash && location.hash !== st.hash) location.hash = st.hash;
    let el = null;
    for (let k = 0; k < 40 && !(el = document.querySelector(st.sel)); k++) await new Promise((r) => setTimeout(r, 200));
    let o = $("#tour");
    if (!o) { o = document.createElement("div"); o.id = "tour"; o.className = "tour"; document.body.appendChild(o); }
    if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
    await new Promise((r) => setTimeout(r, 350));
    const r = el ? el.getBoundingClientRect() : { left: innerWidth / 2 - 100, top: innerHeight / 2 - 40, width: 200, height: 80 };
    const below = r.top + r.height + 190 < innerHeight;
    o.innerHTML = `<div class="tour__hole" style="left:${r.left - 6}px;top:${r.top - 6}px;width:${r.width + 12}px;height:${r.height + 12}px"></div>
      <div class="tour__pop" style="left:${Math.max(12, Math.min(r.left, innerWidth - 372))}px;top:${below ? r.top + r.height + 14 : Math.max(12, r.top - 184)}px">
        <div class="small muted">Шаг ${this.i + 1} из ${this.steps.length}</div><b>${esc(st.t)}</b><p>${esc(st.x)}</p>
        <div class="tour__btns"><button class="btn btn--ghost btn--small" data-t="stop">Закрыть</button><span style="flex:1"></span>
          ${this.i ? `<button class="btn btn--ghost btn--small" data-t="prev">←</button>` : ""}
          <button class="btn btn--ghost btn--small" data-t="auto">${this.timer ? "❚❚ Пауза" : "▶ Авто"}</button>
          <button class="btn btn--small" data-t="next">${this.i === this.steps.length - 1 ? "Готово" : "Далее →"}</button></div></div>`;
    o.querySelectorAll("[data-t]").forEach((b) => (b.onclick = () => {
      const a = b.dataset.t;
      if (a === "stop") this.stop();
      else if (a === "prev") { this.i--; this.show(); }
      else if (a === "next") { this.i++; this.show(); }
      else if (a === "auto") { if (this.timer) { clearInterval(this.timer); this.timer = null; } else this.timer = setInterval(() => { this.i++; this.show(); }, 5000); this.show(); }
    }));
  },
};

// ---------------------------------------------------------------- глобус сигналов
// Страны из текста событий и ВЭД компании → точки на глобусе, дуги к компании. Canvas, без библиотек.
const GEO = {
  places: [
    [/Кита|КНР|юан|Пекин|Шанха/i, "Китай", 35, 105], [/США|Америк|Вашингтон|ФРС|Трамп/i, "США", 39, -98], [/Европ|\bЕС\b|евро(?!вид)/i, "Европа", 50, 10],
    [/Герман/i, "Германия", 51, 10], [/Турци/i, "Турция", 39, 35], [/Инди/i, "Индия", 21, 78], [/Япони/i, "Япония", 36, 138],
    [/Британ|Лондон/i, "Великобритания", 54, -2], [/Казахстан/i, "Казахстан", 48, 67], [/Беларус|Белорус/i, "Беларусь", 53, 28],
    [/ОАЭ|Эмират|Дубай/i, "ОАЭ", 24, 54], [/Иран/i, "Иран", 32, 53], [/Венесуэл/i, "Венесуэла", 7, -66], [/Испани/i, "Испания", 40, -4],
    [/Франци/i, "Франция", 46, 2], [/Бразили/i, "Бразилия", -10, -55], [/Саудов/i, "Саудовская Аравия", 24, 45], [/Коре/i, "Корея", 36, 128],
    [/Вьетнам/i, "Вьетнам", 16, 107], [/Узбекистан/i, "Узбекистан", 41, 64], [/ОПЕК|нефт/i, "Ближний Восток", 26, 50],
  ],
  home: [55.75, 37.6],
  regionHome: { "Санкт-Петербург": [59.9, 30.3], "Приморский край": [43.1, 131.9], "Свердловская область": [56.8, 60.6], "Краснодарский край": [45, 39] },
  fromItems(items, ctx) {
    const pts = new Map();
    for (const x of items) {
      const t = `${x.event.title} ${x.event.summary || ""}`;
      for (const [re, name, lat, lon] of this.places) if (re.test(t)) {
        const p = pts.get(name) || { name, lat, lon, n: 0, risk: 0 };
        p.n++; if (x.impact === "risk" || x.impact === "mixed") p.risk++;
        pts.set(name, p); break;
      }
    }
    for (const c of (ctx && ctx.company.fts_countries) || []) {
      const hit = this.places.find(([re]) => re.test(c));
      if (hit && !pts.has(hit[1])) pts.set(hit[1], { name: hit[1], lat: hit[2], lon: hit[3], n: 0, risk: 0, partner: true });
    }
    return [...pts.values()];
  },
  demoPoints() { return this.places.slice(0, 9).map(([, name, lat, lon], i) => ({ name, lat, lon, n: 1 + (i % 3), risk: i % 2 })); },
};

function drawGlobe(canvas, points, home = GEO.home) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d"), W = canvas.width, H = canvas.height, R = Math.min(W, H) / 2 - 8, cx = W / 2, cy = H / 2;
  const rad = Math.PI / 180, tilt = 20 * rad;
  let rot = -home[1] * rad + 0.6;
  const proj = (lat, lon) => {
    const la = lat * rad, lo = lon * rad + rot;
    const x = Math.cos(la) * Math.sin(lo), y0 = Math.sin(la), z0 = Math.cos(la) * Math.cos(lo);
    const y = y0 * Math.cos(tilt) - z0 * Math.sin(tilt), z = y0 * Math.sin(tilt) + z0 * Math.cos(tilt);
    return [cx + R * x, cy - R * y, z];
  };
  const css = getComputedStyle(document.documentElement);
  const frame = () => {
    if (!canvas.isConnected) return;
    const dark = css.getPropertyValue("color-scheme").trim() === "dark" || canvas.closest(".login, .hero");
    ctx.clearRect(0, 0, W, H);
    const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.4, R * 0.1, cx, cy, R);
    g.addColorStop(0, dark ? "#2a3240" : "#ffffff"); g.addColorStop(1, dark ? "#11151b" : "#e7eaef");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill();
    ctx.strokeStyle = dark ? "rgba(255,255,255,0.08)" : "rgba(11,31,53,0.08)"; ctx.lineWidth = 1;
    for (let lat = -60; lat <= 60; lat += 30) { ctx.beginPath(); let on = false; for (let lon = -180; lon <= 180; lon += 4) { const [x, y, z] = proj(lat, lon); if (z > 0) { on ? ctx.lineTo(x, y) : ctx.moveTo(x, y); on = true; } else on = false; } ctx.stroke(); }
    for (let lon = -180; lon < 180; lon += 30) { ctx.beginPath(); let on = false; for (let lat = -88; lat <= 88; lat += 4) { const [x, y, z] = proj(lat, lon); if (z > 0) { on ? ctx.lineTo(x, y) : ctx.moveTo(x, y); on = true; } else on = false; } ctx.stroke(); }
    const [hx, hy, hz] = proj(home[0], home[1]);
    for (const p of points) {
      const col = p.partner ? "#2F80ED" : p.risk ? "#EF3124" : "#F0A000";
      ctx.strokeStyle = col + "AA"; ctx.lineWidth = 1.5; ctx.beginPath(); let on = false;
      for (let t = 0; t <= 1.0001; t += 0.04) { // дуга по большому кругу с подъёмом над поверхностью
        const lat = p.lat + (home[0] - p.lat) * t, lon = p.lon + (home[1] - p.lon) * t;
        const [x, y, z] = proj(lat, lon), lift = 1 + 0.18 * Math.sin(Math.PI * t);
        const X = cx + (x - cx) * lift, Y = cy + (y - cy) * lift;
        if (z > -0.05) { on ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); on = true; } else on = false;
      }
      ctx.stroke();
      const [x, y, z] = proj(p.lat, p.lon);
      if (z > 0) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, 3 + Math.min(p.n, 5), 0, 7); ctx.fill();
        ctx.fillStyle = dark ? "#E8ECF1" : "#0B1F35"; ctx.font = "11px system-ui"; ctx.fillText(p.name, x + 8, y - 6); }
    }
    if (hz > 0) { ctx.fillStyle = "#EF3124"; ctx.beginPath(); ctx.arc(hx, hy, 6, 0, 7); ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke(); }
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) rot += 0.0025;
    requestAnimationFrame(frame);
  };
  frame();
}

function globeWidget(items, ctx) {
  const pts = GEO.fromItems(items, ctx);
  return `<section class="w globe"><div class="w__head"><h3>Глобус сигналов</h3><button class="info-btn" type="button" data-globeinfo aria-label="Что на глобусе">i</button></div>
    <canvas id="globeCanvas" width="300" height="300" aria-label="Страны, о которых события ленты: ${esc(pts.map((p) => p.name).join(", ") || "нет")}"></canvas>
    <div class="globe__legend small muted"><span><i style="background:#EF3124"></i>риск</span><span><i style="background:#F0A000"></i>наблюдение</span><span><i style="background:#2F80ED"></i>партнёры ВЭД</span></div>
    <div class="gauge__info" hidden>Страны, о которых идут события ленты, и страны ВЭД компании (данные ФТС). Дуги ведут к вашей компании; размер точки — число событий.</div></section>`;
}

// ---------------------------------------------------------------- деньги на кону: чувствительность по рычагам
function moneyWidget(items, ctx) {
  if (!ctx) return "";
  const c = ctx.company, rev = c.revenue || 0;
  if (!rev) return "";
  const mln = (v) => (v / 1e6).toLocaleString("ru-RU", { maximumFractionDigits: v >= 1e9 ? 0 : 1 });
  const credit = (c.products || []).some((p) => /кредит|лизинг|овердрафт|гарант/i.test(p)), fts = (c.fts_countries || []).length > 0;
  const cnt = (re) => items.filter((x) => (x.reasons || []).some((r) => r.type === "factor" && re.test(r.factor)) && (x.impact === "risk" || x.impact === "mixed")).length;
  const rows = [];
  if (credit) rows.push(["Ставка +1 п.п.", -rev * 0.15 * 0.01, "долг ≈15% выручки", cnt(/key_rate|bond/)]);
  if (fts) rows.push(["Рубль слабее на 10%", -rev * 0.2 * 0.1, "импорт ≈20% выручки", cnt(/fx_|import/)]);
  rows.push(["Спрос −5%", -rev * 0.05 * 0.1, "маржа ≈10%", cnt(/demand|growth/)]);
  return `<section class="w money"><div class="w__head"><h3>Деньги на кону</h3><button class="info-btn" type="button" data-moneyinfo aria-label="Как считается">i</button></div>
    <ul class="money__list">${rows.map(([k, v, a, n]) => `<li><div><b>${k}</b><small>${a}${n ? ` · рисков в ленте: ${n}` : ""}</small></div><span class="money__v">−${mln(Math.abs(v))} млн ₽</span></li>`).join("")}</ul>
    <div class="gauge__info" hidden>Чувствительность прибыли компании за год к типовым сдвигам. Долг, импорт и маржа — допущения от выручки (в данных кейса их нет); подставьте свои цифры в калькуляторе «Что если» в разборе события.</div></section>`;
}

// ---------------------------------------------------------------- ближайшие даты на главной
async function calendarWidget() {
  let d;
  try { d = await api(`/api/v2/calendar?company_id=${encodeURIComponent(S.companyId)}&days=90&demo=${S.demo}`); } catch { return ""; }
  const xs = d.items.filter((x) => x.date >= d.today || x.late).slice(0, 5);
  if (!xs.length) return "";
  return `<section class="w cal"><div class="w__head"><h3>Ближайшие даты</h3><a href="#/calendar" aria-label="Календарь">›</a></div>
    <ul class="w__list">${xs.map((x) => `<li><div class="cal__row ${calCls(x)}"><span class="cal__date">${esc(fmtDay(x.date))}<small class="${x.late ? "bad" : ""}">${x.late ? "срок прошёл" : calWhen(x.date)}</small></span>
      <span><span class="cal-pill">${esc(CAL_KIND[x.kind][0])}</span> ${calHref(x) ? `<a href="${esc(calHref(x))}">${esc(short(x.title, 90))}</a>` : `<b>${esc(short(x.title, 90))}</b>`}</span></div></li>`).join("")}</ul></section>`;
}

// ---------------------------------------------------------------- init
async function init() {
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
  $("#tourBtn").onclick = () => TOUR.start();
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") TOUR.stop();
  });
  ACTIONS.load();
  THEME.apply(THEME.get());
  $("#fab").onclick = () => openAsk();
  NOTES.paint();
  BG.paint(); BG.start();
  route();
}

let companyUi = null;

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

// ---------------------------------------------------------------- виджеты в стиле Альфа-Бизнеса
const isRisk = (x) => x.impact === "risk" || x.impact === "mixed";

// «Требует внимания»: как «Дела в работе» в интернет-банке. Считаем только сильные события (значимость от порога,
// по замерам 1–4 риска в неделю на компанию); счётчики ведут в нужную вкладку ленты.
function todoHtml(all, risk, asLinks) {
  const a = risk.attention;
  const rows = [
    ["risk", "Риски", a.risk, false],
    ["opportunity", "Возможности", a.opportunity, false],
    ["watch", "Под наблюдением", a.watch, true],
    ...(S.seenPrev ? [["new", "Новое с прошлого визита", all.filter((x) => isNew(x) && x.relevance >= a.threshold).length, false]] : []),
    ["saved", "Избранное", Object.keys(S.saved).length, true],
  ];
  return `<div class="hero__card todo"><h3 title="События со значимостью от ${a.threshold} из 100">Требует внимания</h3>${rows.map(([k, label, v, grey]) => {
    const inner = `<span>${label}</span><span class="todo__n${grey ? " todo__n--grey" : k === "opportunity" ? " todo__n--green" : ""}">${v}</span>`;
    return asLinks ? `<a class="todo__item${v ? "" : " is-zero"}" href="#/radar" data-gocat="${k}">${inner}</a>`
      : `<button class="todo__item${v ? "" : " is-zero"}" type="button" data-cat="${k}">${inner}</button>`;
  }).join("")}</div>`;
}

// Индикатор риска: накопленный риск за период, шкала откалибрована по крупным компаниям (см. core/risk.py)
const RISK_LVL = { high: ["Высокий риск", "#EF3124"], mid: ["Умеренный риск", "#F0A000"], low: ["Низкий риск", "#5FA700"] };
function gaugeHtml(r) {
  if (!r) return "";
  const [label, col] = RISK_LVL[r.level];
  const v = r.calibrated ? r.percentile : r.index;
  const per = esc(PERIOD_GEN[S.period]);
  const top = (r.contributors || []).slice(0, 2).map((c) => `${esc(c.label)} (${c.events} ${plural(c.events, "событие", "события", "событий")})`).join(", ");
  const arc = `M24 118 A96 96 0 0 1 216 118`;
  return `<section class="w gauge">
    <div class="w__head"><h3>Индикатор риска</h3><button class="info-btn" type="button" data-gaugeinfo aria-expanded="false" aria-label="Как считается индикатор">i</button></div>
    <div class="gauge__info" hidden>
      <p>Показывает, насколько велик риск для компании за ${per} по сравнению с другими крупными компаниями.</p>
      <p>Учитываются события с негативным влиянием на компанию: чем сильнее, свежее и ближе к её бизнесу событие, тем больше вклад. Несколько сильных событий усиливают друг друга, много слабых — почти нет.</p>
      ${r.calibrated ? `<p>${r.percentile}% — риск выше, чем у ${r.percentile}% крупных компаний. До 50% — низкий, до 90% — умеренный, выше — высокий.</p>` : "<p>Шкала ещё калибруется по крупным компаниям.</p>"}
      ${top ? `<p>Основной вклад: ${top}.</p>` : ""}
    </div>
    <svg viewBox="0 0 240 130" role="img" aria-label="${label}">
      <path d="${arc}" fill="none" stroke="var(--fill)" stroke-width="12" stroke-linecap="round"/>
      <path d="${arc}" fill="none" stroke="${col}" stroke-width="12" stroke-linecap="round" pathLength="100" stroke-dasharray="${Math.max(v, 0.5)} 100"/>
      <text x="120" y="112" text-anchor="middle" class="gauge__num">${v}${r.calibrated ? "%" : ""}</text>
    </svg>
    <div class="gauge__val gauge__val--${r.level}">${label}</div>
  </section>`;
}

// Позиция Альфа-Банка: фрагменты отчётов ЦМИ по главным для компании факторам
async function loadStories(ctx) {
  const key = ctx.company.id;
  S.stories = S.stories || {};
  if (S.stories[key]) return S.stories[key];
  const factors = (ctx.exposures || []).slice(0, 4);
  const res = await Promise.all(factors.map((f) => api(`/api/v2/search?kind=bank&q=${encodeURIComponent(f.label)}`).then((r) => ({ f, r })).catch(() => null)));
  const seen = new Set(), out = [];
  for (const x of res) {
    if (!x) continue;
    const hit = x.r.bank.find((b) => b.has_view && !b.stale && !seen.has(b.title)) || x.r.bank.find((b) => !b.stale && !seen.has(b.title));
    if (!hit) continue;
    seen.add(hit.title);
    out.push({ ...hit, factor: x.f.short || x.f.label });
    if (out.length >= 2) break;
  }
  return (S.stories[key] = out);
}

function storiesHtml(items) {
  if (!items) return `<section class="w"><div class="w__head"><h3>Позиция Альфа-Банка</h3></div><div class="skeleton-row"></div></section>`;
  if (!items.length) return "";
  return `<section class="w"><div class="w__head"><h3>Позиция Альфа-Банка</h3><a href="#/search" aria-label="Вся аналитика">›</a></div>
    <div class="stories">${items.map((x, i) => `<button class="story" type="button" data-story="${i}">
      <span><span class="story__kicker">${esc(x.factor)}</span><span class="story__title" style="display:block">${esc(short(x.title, 70))}</span></span>
      <span class="story__date">ЦМИ · ${esc(monthYear(x.date))}</span></button>`).join("")}</div></section>`;
}

function bindStories(root, items) {
  root.querySelectorAll("[data-story]").forEach((b) => (b.onclick = () => {
    const x = items[+b.dataset.story];
    openDrawer(`<div class="small muted">Альфа-Банк, Центр макроэкономических исследований · ${esc(monthYear(x.date))}</div>
      <h2 id="drawerTitle">${esc(x.title)}</h2>
      <div class="drawer__text">${esc(x.text || x.snippet)}</div>
      <p><button class="btn" id="storyAsk">Что это значит для моей компании</button></p>`);
    $("#storyAsk").onclick = () => openAsk(`Что означает позиция банка «${x.title}» для нашей компании и что нам стоит сделать?`, true);
  }));
}

async function fillStories(ctx) {
  const box = $("#storiesBox");
  if (!box) return;
  const items = await loadStories(ctx).catch(() => []);
  if (!document.body.contains(box)) return;
  box.innerHTML = storiesHtml(items);
  bindStories(box, items);
}

function bindGoCat(root) {
  root.querySelectorAll("[data-gocat]").forEach((a) => (a.onclick = () => { S.filter = a.dataset.gocat; S.shown = 20; }));
}

// ---------------------------------------------------------------- строка компаний в Бизнес-радаре
// Всегда видна над лентой (прилипает при прокрутке): «Все компании» и каждая компания пользователя
// с уровнем риска и числом важных рисков. Переключение — в один клик, без поиска по списку.
async function loadPf() {
  const key = S.period + S.demo;
  if (!S.pf || S.pf.key !== key) S.pf = { key, data: await api(`/api/v2/portfolio?period=${S.period}&demo=${S.demo}&limit=60`) };
  return S.pf.data;
}

// Выбор компании над лентой: одна кнопка с текущей компанией и меню со всеми компаниями пользователя
// (уровень риска и число рисков подписаны словами) плюс сводная лента «Все компании».
function paintStrip(active) {
  const el = $("#strip");
  if (!el) return;
  el.hidden = !active;
  if (!active || !S.me) return;
  const pf = S.pf && S.pf.key === S.period + S.demo ? S.pf.data : null;
  const stat = (id) => pf && pf.companies.find((c) => c.id === id);
  const comps = [...S.me.companies];
  if (active !== "all" && !comps.some((c) => c.id === active)) comps.push({ id: active, demo_label: `${active} · демо` });
  const name = (c) => c.demo_label || c.okved || c.id;
  const risks = (n) => (n ? `${n} ${plural(n, "риск", "риска", "рисков")}` : "рисков нет");
  const cur = comps.find((c) => c.id === active);
  const st = cur && stat(cur.id);
  el.innerHTML = `<div class="cpick">
    <span class="cpick__label">Компания</span>
    <div class="cpick__wrap">
      <button class="cpick__btn" id="cpickBtn" type="button" aria-haspopup="listbox" aria-expanded="false">
        ${cur ? `${st ? `<span class="dot dot--${st.risk.level}"></span>` : ""}<b>${esc(name(cur))}</b><span class="cpick__sub">${esc(cur.id)}${st ? ` · ${esc(RISK_LVL[st.risk.level][0].toLowerCase())} · ${risks(st.risks)}` : ""}</span>`
          : `${ico("chart")}<b>Все мои компании</b><span class="cpick__sub">сводная лента · ${comps.length}</span>`}
        <span class="cpick__chev" aria-hidden="true">▾</span></button>
      <div class="cpick__menu" id="cpickMenu" role="listbox" aria-label="Компании" hidden>
        <button class="cpick__item ${active === "all" ? "is-on" : ""}" role="option" aria-selected="${active === "all"}" data-strip="all">
          <span class="cpick__ico">${ico("chart")}</span><span><b>Все мои компании</b><small>Сводная лента: событие один раз — влияние на каждую компанию</small></span></button>
        <div class="cpick__sep">Мои компании · ${comps.length}</div>
        ${comps.map((c) => { const x = stat(c.id);
          return `<button class="cpick__item ${active === c.id ? "is-on" : ""}" role="option" aria-selected="${active === c.id}" data-strip="${esc(c.id)}">
            <span class="cpick__ico">${x ? `<span class="dot dot--${x.risk.level}"></span>` : ""}</span>
            <span><b>${esc(name(c))}</b><small>${esc(c.id)}${x ? ` · ${esc(RISK_LVL[x.risk.level][0].toLowerCase())}` : ""}</small></span>
            ${x ? `<span class="cpick__n ${x.risks ? "" : "cpick__n--zero"}">${risks(x.risks)}</span>` : ""}${active === c.id ? `<span class="cpick__ok" aria-hidden="true">✓</span>` : ""}</button>`; }).join("")}
      </div>
    </div>
    ${active !== "all" ? `<button class="btn btn--ghost btn--small cpick__all" data-strip="all">${ico("chart")} Все компании</button>` : ""}</div>`;
  const menu = $("#cpickMenu"), btn = $("#cpickBtn");
  const toggle = (open) => { menu.hidden = !open; btn.setAttribute("aria-expanded", String(open)); };
  btn.onclick = (e) => { e.stopPropagation(); toggle(menu.hidden); };
  if (!paintStrip.bound) {  // один обработчик на всё время работы: клик мимо меню или Esc — закрыть
    paintStrip.bound = true;
    const close = () => { const m = $("#cpickMenu"); if (m) { m.hidden = true; $("#cpickBtn").setAttribute("aria-expanded", "false"); } };
    document.addEventListener("click", (e) => { if (!e.target.closest(".cpick__wrap")) close(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  }
  el.querySelectorAll("[data-strip]").forEach((b) => (b.onclick = () => {
    toggle(false);
    const id = b.dataset.strip;
    if (id === "all") { location.hash = "#/portfolio"; return; }
    companyUi.set(id);
    if (location.hash.startsWith("#/radar")) route(); else location.hash = "#/radar";
  }));
  if (!pf) loadPf().then(() => { if (!el.hidden) paintStrip(active); }).catch(() => {});
}

// ---------------------------------------------------------------- все мои компании
// Сводная лента холдинга: событие показывается один раз со списком затронутых компаний пользователя.
async function renderPortfolio(view) {
  if (S.period === "all") S.period = "week";
  paintStrip("all");
  view.innerHTML = skeleton(1, "skeleton-row--l") + skeleton(4);
  const key = S.period + S.demo;
  const d = await loadPf();
  const filt = S.pfFilter || "all";
  const items = d.items.filter((x) => filt === "all" || (filt === "multi" ? x.strong >= 2 : isRisk(x)));
  const lead = d.items.find((x) => x.strong >= 2) || d.items[0];
  const totalRisks = d.items.filter(isRisk).length;
  const goCompany = (id, ev) => { companyUi.set(id); location.hash = ev ? `#/event/${ev}` : "#/radar"; };
  view.innerHTML = `
    <section class="hero">
      <div class="hero__card">
        <div class="hero__kicker">Все мои компании · ${esc(S.me.user.short)} · за ${esc(PERIOD_GEN[S.period])}</div>
        <div class="hero__big">${d.total} ${plural(d.total, "событие", "события", "событий")}</div>
        <div class="hero__sub">по ${d.companies.length} компаниям · ${d.multi} ${plural(d.multi, "затрагивает", "затрагивают", "затрагивают")} сразу несколько</div>
        ${lead ? `<div class="hero__top"><div class="hero__row">${impactTag(lead.impact)}<span>Затрагивает ${lead.strong || 1} из ${d.companies.length} компаний</span></div>
          <a class="hero__top-title" href="#/event/${esc(lead.event.id)}" data-go="${esc(lead.companies[0].id)}">${esc(short(lead.event.title, 140))}</a></div>` : ""}
      </div>
      <div class="hero__card todo"><h3>Требует внимания</h3>
        ${d.companies.map((c) => `<button class="pf-row" type="button" data-go="${esc(c.id)}"><span class="pf-row__name">${esc(c.label)}</span>
          <span class="pf-idx" title="Индикатор риска">${RISK_LVL[c.risk.level][0].replace(" риск", "").toLowerCase()}</span><span class="todo__n${c.risks ? "" : " todo__n--grey"}">${c.risks}</span></button>`).join("")}
      </div>
      <div class="hero__card promo">
        <div><h3>Портфель под контролем</h3>
        <p>Риски по всем вашим компаниям на одном экране. Чтобы перейти к одной компании, выберите её в строке компаний над этим блоком.</p></div>
      </div>
    </section>
    <div class="tabs">
      <div class="tabs__list">${[["all", "Все", d.items.length], ["multi", "Несколько компаний", d.items.filter((x) => x.strong >= 2).length], ["risk", "Риски", totalRisks]]
        .map(([k, v, n]) => `<button class="tab ${filt === k ? "is-on" : ""}" type="button" data-pf="${k}">${v}<sup>${n}</sup></button>`).join("")}</div>
      <div class="tabs__tools"><div class="seg" role="group" aria-label="Период">${["day", "week", "month"].map((k) =>
        `<button class="seg__btn ${S.period === k ? "is-on" : ""}" data-period="${k}">${PERIOD_LABEL[k]}</button>`).join("")}</div></div>
    </div>
    <div class="board">
      <div class="feed">${items.length ? items.slice(0, 40).map((x) => {
        const ev = x.event, cls = ["risk", "opportunity", "mixed"].includes(x.impact) ? x.impact : "watch";
        return `<article class="item item--${cls}">
          <div class="item__top">${impactTag(x.impact)}${x.strong >= 2 ? `<span class="multi">${x.strong} ${plural(x.strong, "компания", "компании", "компаний")}</span>` : ""}<span>${esc(ev.is_synthetic ? "Демо" : ev.source_tag || "")}</span><span>${fmtDate(ev.published)}</span><span class="item__right">${scoreBadge(x.relevance)}</span></div>
          <a class="item__title" href="#/event/${esc(ev.id)}" data-go="${esc(x.companies[0].id)}">${esc(ev.title)}</a>
          <div class="hits">${x.companies.slice(0, 7).map((c) => `<a class="hit" href="#/event/${esc(ev.id)}" data-go="${esc(c.id)}" title="Значимость ${c.relevance}/100, ${esc(IMPACT[c.impact] || "")}"><span class="dot dot--${esc(c.impact)}"></span>${esc(c.label)} <b>${c.relevance}</b></a>`).join("")}</div>
        </article>`;
      }).join("") : emptyState("Событий нет", "Выберите другой период или вкладку.")}</div>
      <aside class="widgets">${gaugeHtml(d.risk)}
      </aside>
    </div>`;
  view.querySelectorAll("[data-go]").forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    const evm = a.getAttribute("href") && a.getAttribute("href").match(/#\/event\/(.+)$/);
    goCompany(a.dataset.go, evm ? evm[1] : null);
  }));
  view.querySelectorAll("[data-pf]").forEach((b) => (b.onclick = () => { S.pfFilter = b.dataset.pf; renderPortfolio(view); }));
  view.querySelectorAll("[data-period]").forEach((b) => (b.onclick = () => { S.period = b.dataset.period; store.set("qleap.period", S.period); S.feed = null; renderPortfolio(view); }));
  view.querySelectorAll("[data-gocat]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); S.pfFilter = "risk"; renderPortfolio(view); }));
}

// ---------------------------------------------------------------- home
// Главная повторяет главную Альфа-Бизнеса: быстрые действия, тёмный блок с показателями, «Требует внимания»,
// справа — промо-карточка точки входа «Бизнес-радар».
async function renderHome(view) {
  view.innerHTML = skeleton(1, "skeleton-row--s") + skeleton(1, "skeleton-row--l") + skeleton(3);
  const [feed, ctx] = await Promise.all([loadFeed(), getCtx(S.companyId)]);
  const c = ctx.company, p = ctx.payments;
  const items = feed.items.filter((x) => x.relevance >= WEAK_RELEVANCE);
  const top = items[0];
  view.innerHTML = `
    <div class="actions">
      <a class="act" href="#/radar">${ico("chart")}Бизнес-радар</a>
      <button class="act" id="homeBrief" type="button">${ico("brief")}${briefBtnText()}</button>
      <a class="act" href="#/history">${ico("pdf")}Отчёты в PDF</a>
    </div>
    <section class="hero">
      <div class="hero__card">
        <div class="hero__kicker">Выручка компании${c.group.size > 1 ? ` · в группе ${c.group.size} юрлиц` : ""}</div>
        <div class="hero__big">${esc(c.revenue_fmt)}</div>
        ${c.group.size > 1 ? `<div class="hero__sub">↳ ${esc(c.group.revenue_fmt)} суммарно по группе</div>` : `<div class="hero__sub">${esc(short(c.okved, 70))}</div>`}
        <div class="hero__tiles">
          <div class="hero__tile">${ico("refresh")}<div><b>${esc(p.incoming_fmt)}</b><small>Поступления · ${p.unique_payers} плательщиков</small></div></div>
          <div class="hero__tile">${ico("chart")}<div><b>${esc(p.outgoing_fmt)}</b><small>Платежи · ${p.unique_beneficiaries} получателей</small></div></div>
        </div>
      </div>
      ${todoHtml(items, feed.risk, true)}
      <div class="hero__card promo">
        <span class="badge-new promo__tag">Новое</span>
        <div><h3>Бизнес-радар</h3>
        <p>${top ? `Главное за ${esc(PERIOD_GEN[S.period])}: ${esc(short(top.event.title, 90))}` : "AI отбирает новости, важные именно для вашей компании, и объясняет последствия."}</p></div>
        <a class="btn btn--small" href="#/radar">Открыть радар</a>
      </div>
    </section>
    <div class="tabs"><div class="tabs__list"><button class="tab is-on" type="button">Сводка</button><a class="tab" href="#/radar" style="text-decoration:none">Вся лента${items.length ? `<sup>${items.length}</sup>` : ""}</a></div></div>
    <div class="board">
      <section class="w">
        <div class="w__head"><h3>Главные события за ${esc(PERIOD_GEN[S.period])}</h3><a href="#/radar" aria-label="Вся лента">›</a></div>
        ${items.length ? `<ul class="w__list">${items.slice(0, 5).map((x) => `<li>
          <a class="w__title" href="#/event/${esc(x.event.id)}">${esc(x.event.title)}</a>
          <div class="w__meta"><span>${esc(x.event.is_synthetic ? "Демо" : x.event.source_tag || "")} · ${esc(fmtDate(x.event.published))}</span><span>${impactTag(x.impact)}</span></div></li>`).join("")}</ul>`
          : emptyState(`За ${PERIOD_GEN[S.period]} значимых событий нет`, "Расширьте период, чтобы увидеть более ранние события.", `<button class="btn" data-setperiod="month">Показать за месяц</button>`)}
      </section>
      <aside class="widgets">${gaugeHtml(feed.risk)}${moneyWidget(items, ctx)}${globeWidget(items, ctx)}<div id="calBox"></div><div id="storiesBox">${storiesHtml(null)}</div></aside>
    </div>`;
  bindGoCat(view);
  $("#homeBrief").onclick = () => { S.autoBrief = true; location.hash = "#/radar"; };
  view.querySelectorAll("[data-setperiod]").forEach((b) => (b.onclick = () => {
    S.period = b.dataset.setperiod; store.set("qleap.period", S.period); S.feed = null; renderHome(view);
  }));
  fillStories(ctx);
  drawGlobe($("#globeCanvas"), GEO.fromItems(items, ctx));
  calendarWidget().then((h) => { const b = $("#calBox"); if (b) b.innerHTML = h; });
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
    if (!document.body.contains(box)) {
      toast("Сводка за период готова", false, { href: `#/brief/${data.id}`, label: "Открыть" });
      NOTES.add(`Сводка за ${PERIOD_GEN[data.period] || "период"}: ${short(data.headline || "", 90)}`, `#/brief/${data.id}`);
      return;
    }
    renderBrief(data);
    if (data.status === "draft") pollBrief(data.id, S.brief.key, Date.now());
  } catch (e) {
    if (!document.body.contains(box)) { toast(`Не удалось собрать сводку: ${e.message}`, true); return; }
    box.innerHTML = errorState(`Не удалось собрать сводку: ${e.message}`);
    box.querySelector("[data-retry]").onclick = () => runBrief(true);
  }
  if (document.body.contains(btn)) btn.disabled = false;
}

// Черновик сводки (правила) показан сразу; AI-синтез приходит в фоне под тем же id — опрашиваем и подменяем.
function pollBrief(id, key, since) {
  setTimeout(async () => {
    let d = null;
    try { d = await api(`/api/v2/briefs/${encodeURIComponent(id)}`); } catch { /* повторим */ }
    if (d && d.status !== "draft") {
      if (S.brief && S.brief.key === key) S.brief.data = d;
      const box = $("#briefBox");
      if (box && S.brief && S.brief.key === key && S.brief.data.id === id) { renderBrief(d); toast(d.mode === "llm" ? "Сводка уточнена AI" : "Сводка готова"); }
      else {
        toast("Сводка за период готова", false, { href: `#/brief/${id}`, label: "Открыть" });
        NOTES.add(`Сводка за ${PERIOD_GEN[d.period] || "период"}: ${short(d.headline || "", 90)}`, `#/brief/${id}`);
      }
      return;
    }
    if (Date.now() - since < 180000) pollBrief(id, key, since);
  }, 3000);
}

function briefRefs(d, ev, bk) {
  if (!SHOW_INLINE_REFS) return "";
  const c = [
    ...(ev || []).filter((id) => d.events[id]).map((id) => {
      const e = d.events[id];
      return `<a class="cite cite--news" href="#/event/${esc(e.id)}" data-tt="${esc((e.source_tag || "Новость") + ", " + fmtDate(e.published))}" data-tq="${esc(short(e.title, 200))}">${citeNum(id)}</a>`;
    }),
    ...(bk || []).filter((id) => d.bank[id]).map((id) => {
      const b = d.bank[id];
      return `<sup class="cite cite--bank" tabindex="0" data-tt="${esc(`Отчёт банка · ${monthYear(b.date)}: ${short(b.title, 70)}`)}" data-tq="${esc(short(b.quote, 260))}">${citeNum(id)}</sup>`;
    }),
  ];
  return c.length ? `<span class="cites">${c.join("")}</span>` : "";
}

function renderBrief(d) {
  const box = $("#briefBox");
  if (!box) return;
  citeReset();
  if (d.empty) { box.innerHTML = emptyState("Нет событий для сводки", d.message); return; }
  const w = (iso) => fmtDate(iso) + " " + String(iso).slice(11, 16);
  const onRadar = !location.hash.startsWith("#/brief");
  // скрытая сводка остаётся одной строкой: её можно снова раскрыть, не пересобирая
  if (onRadar && S.briefHidden === d.id) {
    box.innerHTML = `<div class="brief-mini"><span class="dot dot--low"></span><span><b>Сводка за ${esc(PERIOD_GEN[d.period])} готова</b> · ${esc(short(d.headline, 90))}</span>
      <button class="btn btn--ghost btn--small" type="button" id="briefShow">Показать</button></div>`;
    $("#briefShow").onclick = () => { S.briefHidden = null; renderBrief(d); };
    return;
  }
  const list = (title, xs, origin) => xs.length ? `<div class="brief__col"><h3>${title}</h3>${xs.map((x) => `<div class="claim">${esc(x.text)}${briefRefs(d, x.events, x.bank)}${x.severity ? ` <span class="small muted">${esc(SEV[x.severity] || "")}</span>` : ""}</div>`).join("")}</div>` : "";
  box.innerHTML = `${d.status === "draft" ? `<div class="banner" role="status"><span class="spinner"></span><div><b>Черновик сводки на правилах.</b> AI собирает связный вывод с позицией банка — обычно до минуты; сводка обновится сама.</div></div>` : ""}
    <div class="panel brief">
      <div class="brief__head">
        <div><div class="brief__kicker">Сводка за ${esc(PERIOD_GEN[d.period])} · ${esc(w(d.window.from))} — ${esc(w(d.window.to))}</div>
        <h2>${esc(d.headline)}</h2></div>
        <span class="brief__side"><span class="brief__mode ${d.mode === "llm" ? "is-llm" : ""}" title="${esc(d.usage.error || `Модель ${d.usage.model}, ${d.usage.elapsed_sec} с, ${d.usage.cost_rub} ₽${d.usage.cached ? " (из кеша)" : ""}`)}">${d.mode === "llm" ? "AI-синтез" : "Правила, без LLM"}</span>
        ${onRadar ? `<button class="btn btn--ghost btn--small" type="button" id="briefHide">Скрыть</button>` : ""}</span>
      </div>
      <p class="brief__overview">${esc(d.overview)}</p>
      <div class="brief__themes">${d.themes.map((t) => `
        <div class="theme">
          <div class="theme__row"><span class="dot dot--${esc(t.impact)}" title="${esc(IMPACT[t.impact] || "")}"></span><strong>${esc(t.title)}</strong></div>
          <p>${esc(t.text)}${briefRefs(d, t.events, t.bank)}</p>
        </div>`).join("")}</div>
      <div class="brief__cols">${list("Риски", d.risks, "ai")}${list("Возможности", d.opportunities, "ai")}${list("Позиция Альфа-Банка", d.bank_view, "bank")}</div>
      ${d.actions.length ? `<div class="brief__actions"><h3>Что сделать</h3>${d.actions.map((a) => `<div class="action"><div>${esc(a.text)}${briefRefs(d, a.events, a.bank)}</div><span class="owner">${OWNER[a.owner_role] || ""}${a.priority === "high" ? ", в первую очередь" : ""}</span></div>`).join("")}</div>` : ""}
      ${d.caveats.length ? `<div class="note">${d.caveats.map(esc).join("<br>")}</div>` : ""}
      <details class="brief__src"><summary>Источники сводки: ${Object.keys(d.events).length} событий, ${Object.keys(d.bank).length} отчётов банка</summary>
        <ul>${Object.entries(d.events).sort((a, b) => (CITE.map[a[0]] || 999) - (CITE.map[b[0]] || 999)).map(([k, e]) => `<li>${CITE.map[k] ? `<sup class="cite cite--news">${CITE.map[k]}</sup> ` : ""}<a href="#/event/${esc(e.id)}">${esc(e.title)}</a> <span class="muted small">${esc(e.source_tag || "")}, ${esc(w(e.published))}${e.synthetic ? ", демо" : ""}${e.link ? ` · <a href="${safeUrl(e.link)}" target="_blank" rel="noopener">первоисточник</a>` : ""}</span></li>`).join("")}
        ${Object.entries(d.bank).sort((a, b) => (CITE.map[a[0]] || 999) - (CITE.map[b[0]] || 999)).map(([k, b]) => `<li>${CITE.map[k] ? `<sup class="cite cite--bank">${CITE.map[k]}</sup> ` : ""}${esc(b.title)} <span class="muted small">${esc(b.date)}${b.stale ? ", устарел" : ""}</span></li>`).join("")}</ul>
      </details>
      <div class="brief__foot"><span class="small muted">Событий в окне: ${d.counts.in_window}, в сводку отобрано ${d.counts.considered}. ${d.dropped_unsupported ? `Отброшено утверждений без источника: ${d.dropped_unsupported}.` : ""}</span><span class="no-print"><a class="btn btn--ghost btn--small" href="#/brief/${esc(d.id)}">Открыть отдельно</a> <button class="btn btn--ghost btn--small" id="briefRe">Пересобрать</button> <a class="btn btn--small" href="/api/v2/briefs/${encodeURIComponent(d.id)}/pdf" download>Скачать PDF</a></span></div>
    </div>`;
  $("#briefRe").onclick = () => runBrief(true);
  const hide = $("#briefHide");
  if (hide) hide.onclick = () => { S.briefHidden = d.id; renderBrief(d); };
}

// ---------------------------------------------------------------- поиск и вопросы к корпусу
const hiTerms = (text, q) => {
  const words = [...new Set(String(q || "").toLowerCase().match(/[а-яёa-z0-9]{3,}/g) || [])].map((w) => w.slice(0, Math.max(4, w.length - 2)));
  let out = esc(text);
  if (!words.length) return out;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})([а-яёa-z0-9]*)`, "gi");
  return out.replace(re, "<mark>$1$2</mark>");
};

async function renderSearch(view) {
  const mode = S.searchMode || "find";
  const examples = ["Как ключевая ставка влияет на нашу компанию?", "Какие риски для импортёров из Китая?", "Что банк ожидает по инфляции?"];
  view.innerHTML = `
    <div class="page-head"><div><h1>Поиск и вопросы</h1><p>Ищите по новостям и аналитике банка или задайте вопрос о вашей компании: ответ приходит со ссылками на источники.</p></div></div>
    <div class="toolbar"><div class="seg" role="tablist">
      <button class="seg__btn ${mode === "find" ? "is-on" : ""}" data-mode="find">Найти</button>
      <button class="seg__btn ${mode === "ask" ? "is-on" : ""}" data-mode="ask">Спросить про мою компанию</button></div></div>
    ${mode === "find" ? `
      <form class="searchbar" id="findForm"><input class="alfa-input" id="findQ" placeholder="Например: ключевая ставка, пошлины на импорт, юань" value="${esc(S.findQ || "")}" aria-label="Запрос" /><button class="btn">Найти</button></form>
      <div class="filters" role="group" style="margin-bottom:12px">${[["all", "Всё"], ["news", "Новости"], ["bank", "Аналитика банка"]].map(([k, v]) => `<button class="filter ${(S.findKind || "all") === k ? "is-on" : ""}" data-kind="${k}">${v}</button>`).join("")}</div>
      <div id="findHist" class="find-hist"></div>
      <div id="findOut"></div>` : `
      <form class="searchbar" id="askForm2"><textarea class="alfa-input" id="askQ" rows="2" placeholder="Задайте вопрос о влиянии событий на компанию ${esc(S.companyId)}" aria-label="Вопрос">${esc(S.askQ || "")}</textarea><button class="btn">Спросить</button></form>
      <div class="chips" style="margin-bottom:12px">${examples.map((x) => `<button class="filter" data-example="${esc(x)}">${esc(x)}</button>`).join("")}</div>
      <div id="askOut"></div><div id="askHist"></div>`}`;
  view.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { S.searchMode = b.dataset.mode; renderSearch(view); }));
  view.onclick = (e) => {
    const ab = e.target.closest("[data-ask-about]");
    if (ab) { S.searchMode = "ask"; S.askQ = `Что означает отчёт банка «${ab.dataset.askAbout}» для нашей компании и что нам стоит сделать?`; S.autoAsk = true; renderSearch(view); return; }
    const nw = e.target.closest("[data-news-about]");
    if (nw) { S.searchMode = "find"; S.findKind = "news"; S.findQ = nw.dataset.newsAbout; renderSearch(view); return; }
  };
  if (mode === "find") {
    const run = async () => {
      const q = $("#findQ").value.trim(); S.findQ = q;
      if (q.length >= 2) { store.set("qleap.findHist", JSON.stringify([q, ...loadJSON("qleap.findHist", []).filter((x) => x !== q)].slice(0, 8))); paintFindHist(); }
      const out = $("#findOut");
      if (q.length < 2) { out.innerHTML = emptyState("Введите запрос", "Минимум два символа. Поиск идёт по новостям и отчётам Центра макроэкономических исследований банка."); return; }
      out.innerHTML = skeleton(3);
      try {
        const r = await api(`/api/v2/search?q=${encodeURIComponent(q)}&kind=${S.findKind || "all"}&demo=${S.demo}`);
        const rows = [...r.news.map((x) => ({ ...x, k: "news" })), ...r.bank.map((x) => ({ ...x, k: "bank" }))];
        if (!rows.length) { out.innerHTML = emptyState("Ничего не найдено", `По запросу «${q}» совпадений нет. Попробуйте другие слова.`); return; }
        out.innerHTML = `<div class="small muted" style="margin-bottom:8px">Найдено: ${r.news.length} новостей, ${r.bank.length} фрагментов аналитики банка</div>
          <div class="results">${rows.map((x) => `<article class="panel result result--${x.k}">
            <div class="result__top"><span class="origin origin--${x.k === "bank" ? "bank" : "fact"}">${x.k === "bank" ? "Аналитика банка" : "Новость"}</span>
              <span class="small muted">${esc(x.source || "")}${x.date ? ` · ${esc(String(x.date).slice(0, 10))}` : ""}</span>${x.stale ? `<span class="small bad">устарел</span>` : ""}</div>
            <div class="result__title">${x.k === "news" ? `<a href="#/event/${esc(x.id)}">${hiTerms(x.title, q)}</a>` : hiTerms(x.title, q)}</div>
            <p class="result__snippet">${hiTerms(x.snippet, q)}</p>
            ${x.k === "bank" ? `<div class="result__foot"><details class="fold"><summary>Показать фрагмент отчёта</summary><div class="drawer__text">${hiTerms(x.text || x.snippet, q)}</div></details>
              <span class="result__actions"><button class="btn btn--small" data-ask-about="${esc(x.title)}">Что это значит для моей компании</button>
              <button class="btn btn--ghost btn--small" data-news-about="${esc(x.title)}">Связанные новости</button></span></div>` : `<div class="result__foot">${x.link ? `<a class="btn btn--text" href="${safeUrl(x.link)}" target="_blank" rel="noopener">оригинал ↗</a>` : ""}<a class="btn btn--small" href="#/event/${esc(x.id)}">Разобрать для компании</a></div>`}
          </article>`).join("")}</div>`;
      } catch (e) { out.innerHTML = errorState(e.message); out.querySelector("[data-retry]").onclick = run; }
    };
    const paintFindHist = () => {
      const xs = loadJSON("qleap.findHist", []);
      $("#findHist").innerHTML = xs.length ? `<span class="small muted">Недавние запросы:</span>${xs.map((x) => `<button class="filter" type="button" data-findh="${esc(x)}">${esc(short(x, 40))}</button>`).join("")}<button class="btn btn--text small" type="button" data-findclear>Очистить</button>` : "";
      $("#findHist").querySelectorAll("[data-findh]").forEach((b) => (b.onclick = () => { $("#findQ").value = b.dataset.findh; run(); }));
      const c = $("#findHist").querySelector("[data-findclear]"); if (c) c.onclick = () => { store.set("qleap.findHist", "[]"); paintFindHist(); };
    };
    paintFindHist();
    $("#findForm").onsubmit = (e) => { e.preventDefault(); run(); };
    view.querySelectorAll("[data-kind]").forEach((b) => (b.onclick = () => { S.findKind = b.dataset.kind; view.querySelectorAll("[data-kind]").forEach((x) => x.classList.toggle("is-on", x === b)); run(); }));
    if (S.findQ) run();
  } else {
    const ask = async () => {
      const q = $("#askQ").value.trim(); S.askQ = q;
      const out = $("#askOut");
      if (q.length < 5) { out.innerHTML = emptyState("Задайте вопрос", "Например: «Как ключевая ставка влияет на нашу компанию?»"); return; }
      out.innerHTML = `<div class="panel brief--loading"><span class="spinner"></span> Ищу в новостях и отчётах банка и формулирую ответ…</div>`;
      try {
        const r = await api("/api/v2/assist", { method: "POST", body: { company_id: S.companyId, question: q, role: S.role } });
        // вопрос и ответ сохраняются в общую историю переписки с AI по этой компании (раздел «Чаты»)
        const xs = Chat.log(); xs.push({ role: "user", text: q, t: isoNow() }, { role: "ai", r, t: isoNow() }); Chat.save(xs);
        out.innerHTML = ""; $("#askQ").value = ""; S.askQ = "";
        paintAskHist(true);
      } catch (e) { out.innerHTML = errorState(e.message); out.querySelector("[data-retry]").onclick = ask; }
    };
    // история вопросов по компании: новые сверху, последний ответ раскрыт
    const paintAskHist = (openFirst) => {
      const xs = Chat.log(), pairs = [];
      xs.forEach((m, i) => { if (m.role === "user") pairs.push([m, xs[i + 1] && xs[i + 1].role !== "user" ? xs[i + 1] : null]); });
      const when = (iso) => (iso ? new Date(iso + "Z").toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
      $("#askHist").innerHTML = pairs.length ? `<div class="section-head"><h2>История вопросов · ${pairs.length}</h2><a class="btn btn--text" href="#/chat">Открыть в чатах →</a></div>
        <div class="qa-hist">${pairs.reverse().map(([u, a], i) => `<details class="qa-hist__item" ${openFirst && i === 0 ? "open" : ""}>
          <summary><span>${esc(u.text)}</span><small>${esc(when(u.t))}</small></summary>
          ${a ? Chat.answer(a) : `<div class="chat__a chat__a--err">Ответа нет</div>`}</details>`).join("")}</div>`
        : `<p class="small muted" style="margin-top:16px">Здесь появится история ваших вопросов по компании ${esc(S.companyId)}. Она же доступна в разделе «Чаты».</p>`;
    };
    $("#askForm2").onsubmit = (e) => { e.preventDefault(); ask(); };
    view.querySelectorAll("[data-example]").forEach((b) => (b.onclick = () => { $("#askQ").value = b.dataset.example; ask(); }));
    paintAskHist(false);
    if (S.autoAsk) { S.autoAsk = false; ask(); }
  }
}

// ---------------------------------------------------------------- history
async function renderHistory(view) {
  view.innerHTML = skeleton(1, "skeleton-row--s") + skeleton(4);
  const mine = S.me.companies;
  if (S.histCompany && !mine.some((c) => c.id === S.histCompany)) S.histCompany = "";
  // без company_id сервер отдаёт отчёты только по компаниям пользователя
  const h = await api(`/api/v2/history?limit=150${S.histCompany ? `&company_id=${encodeURIComponent(S.histCompany)}` : ""}`);
  const ids = new Set(mine.map((c) => c.id));
  h.items = h.items.filter((x) => ids.has(x.company_id));  // и в демо-режиме «все компании базы» — только свои
  const when = (iso) => iso ? new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  view.innerHTML = `
    <div class="page-head"><div><h1>История отчётов</h1>
      <p>Разборы новостей и сводки за период сохраняются автоматически. Любой отчёт можно открыть и скачать в PDF.</p></div></div>
    <div class="filters hist-filters" role="group" aria-label="Компания"><button class="filter ${S.histCompany ? "" : "is-on"}" data-hc="">Все мои компании · ${mine.length}</button>${mine.map((c) => `<button class="filter ${S.histCompany === c.id ? "is-on" : ""}" data-hc="${esc(c.id)}" title="${esc(c.okved || "")}">${esc(c.demo_label || c.id)}</button>`).join("")}</div>
    <div class="hist">${h.items.map((x) => `
      <a class="panel hist__item" href="#/${x.type === "brief" ? "brief" : "insight"}/${esc(x.id)}">
        <div class="hist__row"><span class="hist__type hist__type--${x.type}">${x.type === "brief" ? `Сводка: ${esc((x.period_label || "").toLowerCase())}` : "Разбор новости"}</span>
          ${x.impact ? impactTag(x.impact) : ""}<span class="small muted">${esc(x.company_id)} · ${esc(when(x.created_at))}</span></div>
        <div class="hist__title">${esc(x.title || x.event_title || "")}</div>
        <div class="small muted">${x.type === "brief" ? `Событий в сводке: ${x.events}` : esc(`${x.source_tag || ""}${x.event_title ? ": " + short(x.event_title, 110) : ""}`)}</div>
      </a>`).join("") || emptyState("Пока пусто", "Откройте разбор новости или соберите сводку за период в Бизнес-радаре: отчёты появятся здесь.", `<a class="btn" href="#/radar">Перейти в радар</a>`)}</div>`;
  view.querySelectorAll("[data-hc]").forEach((b) => (b.onclick = () => { S.histCompany = b.dataset.hc; renderHistory(view); }));
}

async function renderBriefPage(view, id) {
  const d = await api(`/api/v2/briefs/${encodeURIComponent(id)}`);
  if (d.company_id !== S.companyId) companyUi && companyUi.set(d.company_id);
  view.innerHTML = `${reportBar("briefs", d.id)}<div id="briefBox"></div>`;
  renderBrief(d);
  if (d.status === "draft") setTimeout(() => { if (location.hash === `#/brief/${id}`) route(); }, 4000);
}

// ---------------------------------------------------------------- radar
async function renderRadar(view) {
  if (S.period === "all") { S.period = "month"; store.set("qleap.period", S.period); S.feed = null; }
  paintStrip(S.companyId);
  view.innerHTML = skeleton(1, "skeleton-row--s") + skeleton(4);
  const [feed, ctx] = await Promise.all([loadFeed(), getCtx(S.companyId)]);
  const c = ctx.company;
  const all = HIDDEN.apply(feed.items.filter((x) => x.relevance >= WEAK_RELEVANCE));
  const count = (f) => all.filter(f).length;
  const nNew = count(isNew), nSaved = Object.keys(S.saved).length;
  const facts = [
    ["Отрасль", `${c.okved_code} ${c.okved}`],
    ["Регион", c.region],
    ["Выручка", `${c.revenue_fmt}${c.group.size > 1 ? `, группа ${c.group.revenue_fmt}` : ""}`],
    ["ВЭД", c.fts_countries.length ? c.fts_countries.join(", ") : "нет данных ФТС"],
    ["Продукты банка", c.products.join(", ") || "нет"],
  ];
  const lastAt = S.status && S.status.news_refresh && S.status.news_refresh.last_at;
  const nBy = (imp) => count((x) => (imp === "risk" ? x.impact === "risk" || x.impact === "mixed" : x.impact === imp));
  const categories = [["all", "Все", all.length], ["risk", "Риски", nBy("risk")], ["opportunity", "Возможности", nBy("opportunity")],
    ["watch", "Под наблюдением", nBy("watch")], ...(S.seenPrev && nNew ? [["new", "Новое", nNew]] : []), ["saved", "Избранное", nSaved]];
  if (!categories.some(([k]) => k === S.filter)) S.filter = "all";
  const lead = all[0];
  view.innerHTML = `
    <div class="actions">
      <button class="act act--primary" id="briefBtn" type="button">${ico("brief")}${briefBtnText()}</button>
      <button class="act" id="ownToggle" type="button" aria-expanded="${S.ownOpen}">${ico("check")}Проверить свою новость</button>
      <button class="act" id="refreshNews" type="button">${ico("refresh")}Обновить новости${lastAt ? ` <span class="muted small">${esc(String(lastAt).slice(11, 16))}</span>` : ""}</button>
      <div class="menu">
        <button class="act act--more" id="menuBtn" type="button" aria-haspopup="true" aria-expanded="false">Ещё</button>
        <div class="menu__panel" id="menuPanel" hidden>
          <button class="menu__item" id="infoBtn">О компании и источниках</button>
          ${Object.keys(HIDDEN.get().events).length ? `<button class="menu__item" id="unhideAll">Вернуть скрытые новости · ${Object.keys(HIDDEN.get().events).length}</button>` : ""}
          <button class="menu__item" id="demoToggle">${S.demo ? "Скрыть демо-события" : "Показать демо-события"}</button>
        </div>
      </div>
    </div>
    <section class="hero">
      <div class="hero__card">
        <div class="hero__kicker">Бизнес-радар · ${esc(c.id)} · за ${esc(PERIOD_GEN[S.period])}</div>
        <div class="hero__big">${all.length} ${plural(all.length, "событие", "события", "событий")}</div>
        <div class="hero__sub">важных для вашей компании${feed.summary && feed.summary.merged_duplicates ? ` · повторов объединено: ${feed.summary.merged_duplicates}` : ""}</div>
        ${lead ? `<div class="hero__top"><div class="hero__row">${impactTag(lead.impact)}<span>Главное · ${esc(lead.event.source_tag || "")} · ${esc(fmtDate(lead.event.published))}</span></div>
          <a class="hero__top-title" href="#/event/${esc(lead.event.id)}">${esc(short(lead.event.title, 140))}</a></div>` : ""}
      </div>
      ${todoHtml(all, feed.risk, false)}
      <div class="hero__card promo">
        <div><h3>Сводка за ${esc(BRIEF_LABEL[S.period] || "период")}</h3>
        <p>AI соберёт главное в одну страницу: темы, риски и возможности, позицию Альфа-Банка и что сделать. Со ссылками на источники.</p></div>
        <button class="btn btn--small" id="briefBtn2" type="button">Собрать сводку</button>
      </div>
    </section>
    <div class="panel check-own" id="ownBox" ${S.ownOpen ? "" : "hidden"}>
      <div class="panel__title">Проверить свою новость</div>
      <p class="small muted" style="margin-bottom:10px">Вставьте ссылку на статью или текст новости: сервис оценит, как она касается вашей компании, и подготовит разбор.</p>
      <textarea id="ownText" placeholder="https://… или текст: Правительство вводит пошлину 15% на импорт одежды и обуви из Китая с 1 января…"></textarea>
      <div class="check-own__row"><span id="ownResult" class="small muted"></span><button class="btn" id="ownBtn">Оценить влияние</button></div>
    </div>
    <div id="briefBox"></div>
    <div class="tabs">
      <div class="tabs__list" role="tablist">${categories.map(([k, v, n]) => `<button class="tab ${S.filter === k ? "is-on" : ""}" type="button" role="tab" aria-selected="${S.filter === k}" data-cat="${k}">${esc(v)}<sup>${n}</sup></button>`).join("")}</div>
      <div class="tabs__tools">
        <div class="seg" role="group" aria-label="Период">${["hour", "day", "week", "month"].map((k) =>
          `<button class="seg__btn ${S.period === k ? "is-on" : ""}" data-period="${k}" title="Событий за период: ${feed.period_counts[k]}">${PERIOD_LABEL[k]}</button>`).join("")}</div>
        <input class="alfa-input" id="feedSearch" type="search" placeholder="Поиск по событиям" aria-label="Поиск по событиям" value="${esc(S.search)}" />
      </div>
    </div>
    <div class="board" id="split"><div id="feedBox"></div><aside class="widgets" id="sideBox"></aside></div>`;

  const wide = window.matchMedia("(min-width: 1280px)");
  const byId = (id) => all.find((x) => x.event.id === id) || S.saved[id];

  // справа: предпросмотр выбранного события, иначе виджеты (индикатор риска, позиция банка)
  const paintPreview = () => {
    const box = $("#sideBox");
    const x = S.preview && wide.matches ? byId(S.preview) : null;
    if (x) {
      box.innerHTML = `<div class="preview">${previewHtml(x)}</div>`;
      $("#previewClose").onclick = () => { S.preview = null; paintFeed(); };
    } else if (!box.dataset.widgets) {
      box.innerHTML = `${gaugeHtml(feed.risk)}<div id="storiesBox">${storiesHtml(null)}</div>`;
      fillStories(ctx);
      box.querySelectorAll("[data-gocat]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); setCat(a.dataset.gocat); }));
    }
    box.dataset.widgets = x ? "" : "1";
  };

  const paintFeed = () => {
    const q = S.search.trim().toLowerCase();
    let byCat;
    if (S.filter === "saved") byCat = Object.values(S.saved).sort((a, b) => String(b.saved_at).localeCompare(String(a.saved_at)));
    else byCat = all.filter((x) => S.filter === "all" || (S.filter === "new" ? isNew(x)
      : x.impact === S.filter || (S.filter === "risk" && x.impact === "mixed")));
    const items = q ? byCat.filter((x) => `${x.event.title} ${x.event.summary || ""} ${x.event.source_tag || ""} ${whyLine(x)}`.toLowerCase().includes(q)) : byCat;
    let html;
    if (S.filter === "saved" && !items.length) {
      html = emptyState("Избранное пусто", "Нажмите ☆ на карточке события, чтобы сохранить его здесь. Избранное хранится в вашем браузере.");
    } else if (!all.length) {
      html = emptyState(S.period === "all" ? "Событий пока нет" : `За ${PERIOD_GEN[S.period]} значимых событий нет`,
        S.period === "all" ? "Нажмите «Обновить», чтобы загрузить свежие новости." : "Расширьте период, чтобы увидеть более ранние события.",
        S.period === "all" ? "" : `<button class="btn" data-setperiod="month">Показать за месяц</button>`);
    } else if (!items.length) {
      html = q ? emptyState("Ничего не найдено", `По запросу «${S.search.trim()}» событий нет. Попробуйте другое слово.`, `<button class="btn btn--ghost" data-clear-search>Сбросить поиск</button>`)
        : emptyState("В этой категории событий нет", "Выберите другую категорию.",
          `<button class="btn btn--ghost" data-filter="all">Показать все</button>`);
    } else {
      const shown = items.slice(0, S.shown);
      html = `<div class="feed">${shown.map(feedItem).join("")}</div>${items.length > shown.length
        ? `<div class="more"><button class="btn btn--ghost" id="moreBtn">Показать ещё ${Math.min(20, items.length - shown.length)} из ${items.length - shown.length}</button></div>` : ""}`;
    }
    $("#feedBox").innerHTML = html;
    paintPreview();
    view.querySelectorAll("#feedBox [data-filter]").forEach((b) => (b.onclick = () => { S.filter = b.dataset.filter; S.shown = 20; renderRadar(view); }));
    view.querySelectorAll("[data-setperiod]").forEach((b) => (b.onclick = () => { S.period = b.dataset.setperiod; store.set("qleap.period", S.period); S.feed = null; renderRadar(view); }));
    view.querySelectorAll("[data-clear-search]").forEach((b) => (b.onclick = () => { S.search = ""; $("#feedSearch").value = ""; paintFeed(); }));
    const more = $("#moreBtn");
    if (more) more.onclick = () => { S.shown += 20; paintFeed(); };
  };

  // делегирование: избранное, тема, предпросмотр
  view.onclick = (e) => {
    const sv = e.target.closest("[data-save]");
    if (sv) { const x = byId(sv.dataset.save); if (x) { toggleSaved(x); paintFeed(); renderCounts(); } return; }
    const hd = e.target.closest("[data-hide]");
    if (hd) {
      const x = byId(hd.dataset.hide);
      if (x) {
        HIDDEN.hide(x);
        toast("Скрыто. Похожие новости опущены ниже в ленте", false, { href: "#/radar", label: "Вернуть" });
        const a = $("#toast .toast__act"); if (a) a.onclick = (ev) => { ev.preventDefault(); HIDDEN.unhide(x.event.id); hideToast(); renderRadar(view); };
        renderRadar(view);
      }
      return;
    }
    const card = e.target.closest("[data-open]");
    if (card && !e.target.closest("a, button")) {
      if (wide.matches) { S.preview = card.dataset.open; paintFeed(); }
      else location.hash = `#/event/${card.dataset.open}`;
    }
  };
  // главные события заранее разбираются в фоне: к моменту клика AI-разбор уже готов (бюджет LLM — 2 разбора)
  const pfKey = S.companyId + S.period;
  if (S.status && S.status.llm && S.status.llm.available && !(S.prefetched ||= new Set()).has(pfKey) && all.length) {
    S.prefetched.add(pfKey);
    api("/api/v2/insights/prefetch", { method: "POST", body: { company_id: S.companyId, role: S.role, event_ids: all.slice(0, 2).map((x) => x.event.id) } }).catch(() => {});
  }
  const renderCounts = () => {
    const n = Object.keys(S.saved).length;
    const b = view.querySelector('.tab[data-cat="saved"] sup'); if (b) b.textContent = n;
    const t = view.querySelector('.todo [data-cat="saved"]');
    if (t) { t.classList.toggle("is-zero", !n); t.querySelector(".todo__n").textContent = n; }
  };
  paintFeed();

  const setCat = (k) => {
    S.filter = k; S.shown = 20;
    view.querySelectorAll(".tab[data-cat]").forEach((t) => { t.classList.toggle("is-on", t.dataset.cat === k); t.setAttribute("aria-selected", String(t.dataset.cat === k)); });
    paintFeed();
  };
  view.querySelectorAll("[data-cat]").forEach((b) => (b.onclick = () => {
    if (!view.querySelector(`.tab[data-cat="${b.dataset.cat}"]`)) return;
    setCat(b.dataset.cat);
    if (b.closest(".todo")) $("#split").scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  const menuPanel = $("#menuPanel"), menuBtn = $("#menuBtn");
  menuBtn.onclick = (e) => { e.stopPropagation(); menuPanel.hidden = !menuPanel.hidden; menuBtn.setAttribute("aria-expanded", String(!menuPanel.hidden)); };
  menuPanel.onclick = () => { menuPanel.hidden = true; menuBtn.setAttribute("aria-expanded", "false"); };
  $("#infoBtn").onclick = () => {
    const drawerHtml = `<div class="small muted">Бизнес-радар</div><h2 id="drawerTitle">${esc(c.id)} · ${esc(short(c.okved, 80))}</h2>
      <ul class="facts-list facts-list--one">${facts.map(([k, v]) => `<li><span class="k">${k}</span><span>${esc(v || "—")}</span></li>`).join("")}</ul>
      ${ctx.data_quality.length ? `<div class="note">${ctx.data_quality.map(esc).join("<br>")}</div>` : ""}
      <p><b>Источники за период</b></p><p class="small muted">${feed.sources.length ? feed.sources.map((x) => `${esc(x.name)} ${x.count}`).join(" · ") : "нет данных"}</p>
      <p class="small muted">${feed.summary.merged_duplicates ? `Повторов одного сюжета объединено: ${feed.summary.merged_duplicates}. ` : ""}${lastAt ? `Лента обновлена ${esc(fmtDate(lastAt))} ${esc(String(lastAt).slice(11, 16))}.` : ""}</p>`;
    $("#drawerBody").innerHTML = drawerHtml;
    $("#drawer").classList.add("is-open"); $("#drawer").setAttribute("aria-hidden", "false"); $("#drawerClose").focus();
  };
  view.querySelectorAll("[data-period]").forEach((b) => (b.onclick = () => {
    S.period = b.dataset.period; store.set("qleap.period", S.period); S.feed = null; S.shown = 20; renderRadar(view);
  }));
  let t; $("#feedSearch").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { S.search = e.target.value; S.shown = 20; paintFeed(); }, 200); };
  $("#briefBtn").onclick = () => runBrief(false);
  $("#briefBtn2").onclick = () => { runBrief(false); $("#briefBox").scrollIntoView({ behavior: "smooth", block: "start" }); };
  if (S.brief && S.brief.key === S.companyId + S.period + S.demo) renderBrief(S.brief.data);
  if (S.autoBrief && S.period !== "all") { S.autoBrief = false; runBrief(false); }
  S.autoBrief = false;
  $("#demoToggle").onclick = () => { S.demo = !S.demo; S.feed = null; renderRadar(view); };
  const un = $("#unhideAll"); if (un) un.onclick = () => { HIDDEN.reset(); toast("Скрытые новости возвращены"); renderRadar(view); };
  $("#ownToggle").onclick = () => {
    S.ownOpen = !S.ownOpen; $("#ownBox").hidden = !S.ownOpen; $("#ownToggle").setAttribute("aria-expanded", String(S.ownOpen));
    if (S.ownOpen) $("#ownText").focus();
  };
  $("#refreshNews").onclick = async () => {
    const b = $("#refreshNews");
    b.disabled = true; b.textContent = "Обновляю…";
    try {
      const r = await api("/api/v2/news/refresh", { method: "POST" });
      S.status = await api("/api/v2/status");
      S.feed = null;
      toast(`Загружено новостей: ${r.fetched}. Реальных событий в ленте: ${r.real_events}`);
      renderRadar(view);
    } catch (e) { toast(e.message, true); b.disabled = false; b.textContent = "Обновить новости"; }
  };
  $("#ownBtn").onclick = async () => {
    const text = $("#ownText").value.trim();
    if (text.length < 10) return toast("Добавьте ссылку или текст новости: минимум одно предложение", true);
    $("#ownBtn").disabled = true;
    try {
      const r = await api("/api/v2/events", { method: "POST", body: { text, company_id: S.companyId, role: S.role } });
      $("#ownResult").textContent = `Значимость ${r.score.relevance}/100 · ${IMPACT[r.score.impact]}`;
      S.quick[r.event.id] = { ...r.score, event: r.event };
      location.hash = `#/event/${r.event.id}`;
    } catch (e) { toast(e.message, true); } finally { $("#ownBtn").disabled = false; }
  };
}

const plural = (n, a, b, c) => { const m = n % 100, k = n % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k >= 2 && k <= 4 ? b : c; };
const isoNow = () => new Date().toISOString().slice(0, 19);
const isNew = (x) => !!(S.seenPrev && x.event.published && String(x.event.published).slice(0, 19) > S.seenPrev);
const persistSaved = () => store.set("qleap.saved", JSON.stringify(S.saved));
function toggleSaved(x) {
  const id = x.event.id;
  if (S.saved[id]) delete S.saved[id];
  else S.saved[id] = { relevance: x.relevance, impact: x.impact, why: whyLine(x), reasons: [], saved_at: isoNow(),
    event: { id, title: x.event.title, summary: x.event.summary, source_tag: x.event.source_tag, link: x.event.link,
             published: x.event.published, is_synthetic: x.event.is_synthetic, factors: x.event.factors || [] } };
  persistSaved();
}

// «Не про мой бизнес»: скрытые новости убираются, похожие (тот же главный фактор) опускаются вниз ленты
const HIDDEN = {
  key: () => `qleap.hidden.${S.companyId}`,
  get() { return loadJSON(this.key(), { events: {}, factors: {} }); },
  put(h) { store.set(this.key(), JSON.stringify(h)); },
  topFactor: (x) => ((x.reasons || []).find((r) => r.type === "factor") || {}),
  hide(x) {
    const h = this.get(), f = this.topFactor(x);
    h.events[x.event.id] = { title: x.event.title, factor: f.factor || null, label: f.label || "" };
    if (f.factor) h.factors[f.factor] = (h.factors[f.factor] || 0) + 1;
    this.put(h);
  },
  unhide(id) {
    const h = this.get(), e = h.events[id];
    if (!e) return;
    delete h.events[id];
    if (e.factor && h.factors[e.factor] && !--h.factors[e.factor]) delete h.factors[e.factor];
    this.put(h);
  },
  reset() { this.put({ events: {}, factors: {} }); },
  apply(items) {
    const h = this.get(), keep = [], low = [];
    for (const x of items) {
      if (h.events[x.event.id]) continue;
      const f = this.topFactor(x);
      if (f.factor && h.factors[f.factor]) low.push({ ...x, _lowered: f.label });
      else keep.push(x);
    }
    return keep.concat(low);
  },
};

// Доверие к источнику: официальный орган, информагентство или СМИ
const OFFICIAL = /ЦБ|Банк России|Правительств|Минфин|Минэк|Росстат|ФНС|Кремл|Госдум|Совет Федерации|Минпромторг|ФАС|Росреестр|Таможн/i;
const AGENCY = /ТАСС|Интерфакс|РИА|Прайм|Reuters|Bloomberg/i;
function trustTag(ev) {
  if (ev.is_synthetic || ev.kind === "user") return "";
  const t = ev.source_tag || "";
  const trust = ev.trust || (OFFICIAL.test(t) || ev.kind === "market" ? "official" : AGENCY.test(t) ? "agency" : "media");
  const [cls, label] = trust === "official" ? ["off", "официально"] : trust === "agency" ? ["agency", "агентство"] : ["media", "СМИ"];
  return `<span class="trust trust--${cls}" title="Тип источника">${label}</span>`;
}

// «Вступает в силу через N дней» — дата из текста новости (правилами); ведёт в календарь
function effectiveTag(ev) {
  const d = (ev.effective_dates || []).find((x) => daysTo(x) >= 0);
  if (!d) return "";
  const n = daysTo(d);
  return `<a class="eff-tag${n <= 30 ? " eff-tag--soon" : ""}" href="#/calendar" title="Дата вступления в силу: ${esc(fmtDay(d))}">⏱ в силу ${n === 0 ? "сегодня" : `через ${n} ${plural(n, "день", "дня", "дней")}`}</a>`;
}

function feedItem(x) {
  const ev = x.event;
  const cls = ["risk", "opportunity", "mixed"].includes(x.impact) ? x.impact : "watch";
  const also = (ev.also_reported_by || []).length;
  const alsoTitle = also ? ` title="Тот же сюжет: ${esc([...new Set(ev.also_reported_by.map((a) => a.source_tag))].join(", "))}"` : "";
  const chips = (ev.factors || []).slice(0, 3).map((f) => `<span class="chip">${esc(f.label)}</span>`).join("");
  const saved = !!S.saved[ev.id];
  return `<article class="item item--${cls}${S.preview === ev.id ? " is-selected" : ""}" data-open="${esc(ev.id)}">
    <div class="item__top">${impactTag(x.impact)}${isNew(x) ? `<span class="new-dot">Новое</span>` : ""}${ev.is_synthetic ? "" : `<span${alsoTitle}>${esc(ev.source_tag || "")}${also ? ` +${also}` : ""}</span>${trustTag(ev)}`}<span>${fmtDate(ev.published)}</span>${effectiveTag(ev)}${ev.is_synthetic ? `<span class="demo-tag" title="Синтетическое событие для демонстрации">Демо</span>` : ""}<span class="item__right">${scoreBadge(x.relevance)}<button class="star${saved ? " is-on" : ""}" data-save="${esc(ev.id)}" title="${saved ? "Убрать из избранного" : "В избранное"}" aria-label="В избранное" aria-pressed="${saved}">${saved ? "★" : "☆"}</button><button class="hide-btn" data-hide="${esc(ev.id)}" title="Не про мой бизнес — скрыть и опустить похожие" aria-label="Скрыть новость">×</button></span></div>
    ${x._lowered ? `<div class="lowered">▼ Ниже в ленте: вы скрыли похожие новости (${esc(x._lowered)})</div>` : ""}
    <a class="item__title" href="#/event/${esc(ev.id)}">${esc(ev.title)}</a>
    <div class="item__why">${esc(whyLine(x))}</div>
    <div class="item__foot"><div class="chips">${chips}</div><a class="btn btn--ghost btn--small" href="#/event/${esc(ev.id)}">Разобрать</a></div>
  </article>`;
}

function previewHtml(x) {
  const ev = x.event, saved = !!S.saved[ev.id];
  const sum = String(ev.summary || "").trim();
  return `<div class="preview__head">${impactTag(x.impact)}${scoreBadge(x.relevance)}<button class="preview__close" id="previewClose" aria-label="Закрыть предпросмотр">×</button></div>
    <h3 class="preview__title">${esc(ev.title)}</h3>
    <div class="small muted">${esc(ev.is_synthetic ? "Демо-событие" : ev.source_tag || "")} · ${esc(fmtDate(ev.published))}${ev.link ? ` · <a href="${safeUrl(ev.link)}" target="_blank" rel="noopener">оригинал ↗</a>` : ""}</div>
    <div class="preview__block"><div class="preview__label">Почему это про вас</div><p>${esc(whyLine(x))}</p></div>
    ${sum ? `<div class="preview__block"><div class="preview__label">Суть</div><p>${esc(short(sum, 460))}</p></div>` : ""}
    ${(ev.factors || []).length ? `<div class="chips">${ev.factors.slice(0, 5).map((f) => `<span class="chip">${esc(f.label)}</span>`).join("")}</div>` : ""}
    <div class="preview__actions"><a class="btn" href="#/event/${esc(ev.id)}">Полный разбор</a>
      <button class="btn btn--ghost" data-save="${esc(ev.id)}">${saved ? "★ В избранном" : "☆ В избранное"}</button></div>`;
}

// ---------------------------------------------------------------- разбор: карта влияния, «что если», мои действия
const CHANNEL = { sector: "Отрасль компании", product: "Продукт банка", group: "Компания группы", fts: "ВЭД (данные ФТС)", counterparty: "Контрагент", region: "Регион" };
// Карта влияния: событие → фактор → признак компании → эффект
function impactMap(d) {
  const rs = (d.relevance.reasons || []).filter((r) => r.type === "factor").slice(0, 3);
  if (!rs.length) return "";
  const eff = (r) => IMPACT[r.impact] || (r.impact === "uncertain" ? "Направление уточняется" : "Под наблюдением");
  const feat = (r) => { const t = String(r.text || ""); const i = t.indexOf(":"); return short(i > 0 ? t.slice(i + 1).trim() : t, 90); };
  return `<section class="q imap"><div class="q__head"><h2>Карта влияния</h2><span class="q__src">событие → фактор → признак компании → эффект</span></div>
    <div class="imap__wrap"><div class="imap__node imap__node--event"><small>Событие</small>${esc(short(d.event.title, 110))}</div><span class="imap__arr" aria-hidden="true">→</span>
    <div class="imap__grid">${rs.map((r) => `<div class="imap__row">
      <div class="imap__node"><small>Фактор</small>${esc(r.label)}${r.event_signal && r.event_signal !== "направление не определено" ? `<small>${esc(r.event_signal)}</small>` : ""}</div><span class="imap__arr" aria-hidden="true">→</span>
      <div class="imap__node"><small>${esc(CHANNEL[r.channel_kind] || "Признак компании")}</small>${esc(feat(r))}</div><span class="imap__arr" aria-hidden="true">→</span>
      <div class="imap__node imap__node--${esc(["risk", "opportunity", "mixed"].includes(r.impact) ? r.impact : "watch")}"><small>Эффект</small>${esc(eff(r))}</div>
    </div>`).join("")}</div></div></section>`;
}

// «Что если»: прозрачный калькулятор допущений по ставке и курсу (не прогноз по событию)
function whatIfHtml(d, ctx) {
  const fs = new Set((d.relevance.reasons || []).filter((r) => r.type === "factor").map((r) => r.factor));
  const rate = fs.has("key_rate") || fs.has("bond_market"), fx = fs.has("fx_rub") || fs.has("fx_cny") || fs.has("import_costs");
  if (!rate && !fx) return "";
  const rev = (ctx && ctx.company.revenue) || 0, mln = (v) => Math.round(v / 1e6);
  const hasCredit = ctx && (ctx.company.products || []).some((p) => /кредит|лизинг|овердрафт/i.test(p));
  const debt0 = hasCredit ? mln(rev * 0.15) : 0, imp0 = ctx && (ctx.company.fts_countries || []).length ? mln(rev * 0.2) : 0;
  return `<section class="q whatif"><div class="q__head"><h2>Что если</h2><span class="q__src">калькулятор ваших допущений, не прогноз</span></div>
    <div class="whatif__grid">
      ${rate ? `<label>Долг с плавающей ставкой, млн ₽<input class="alfa-input" type="number" min="0" step="10" id="wiDebt" value="${debt0}"></label>
      <label>Изменение ставки, п.п. <b id="wiRateV">+1</b><input type="range" min="-3" max="3" step="0.25" value="1" id="wiRate"></label>` : ""}
      ${fx ? `<label>Импортные закупки в год, млн ₽<input class="alfa-input" type="number" min="0" step="10" id="wiImp" value="${imp0}"></label>
      <label>Изменение курса, % <b id="wiFxV">+10%</b><input type="range" min="-20" max="20" step="1" value="10" id="wiFx"></label>` : ""}
    </div>
    <div class="whatif__out" id="wiOut"></div>
    <p class="small muted">Начальные значения — грубая оценка от выручки компании${hasCredit ? " (есть кредитные продукты)" : ""}; подставьте свои цифры. Эффект за 12 месяцев до налогов.</p></section>`;
}
function bindWhatIf(ctx) {
  const out = $("#wiOut");
  if (!out) return;
  const rev = (ctx && ctx.company.revenue) || 0;
  const v = (id) => { const el = $(id); return el ? parseFloat(el.value) || 0 : 0; };
  const fmt = (m) => `${m >= 0 ? "−" : "+"}${Math.abs(m).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млн ₽`;
  const calc = () => {
    const dr = v("#wiRate"), fxp = v("#wiFx");
    if ($("#wiRateV")) $("#wiRateV").textContent = `${dr > 0 ? "+" : ""}${dr}`;
    if ($("#wiFxV")) $("#wiFxV").textContent = `${fxp > 0 ? "+" : ""}${fxp}%`;
    const rateCost = v("#wiDebt") * dr / 100, fxCost = v("#wiImp") * fxp / 100, total = rateCost + fxCost;
    const share = rev ? ` · ${(total * 1e6 / rev * 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 })}% выручки` : "";
    out.innerHTML = `${$("#wiDebt") ? `<div><span>Проценты по долгу</span><b>${fmt(rateCost)}</b></div>` : ""}${$("#wiImp") ? `<div><span>Себестоимость импорта</span><b>${fmt(fxCost)}</b></div>` : ""}
      <div class="whatif__total"><span>Итого для прибыли</span><b>${fmt(total)}${share}</b></div>`;
  };
  ["#wiDebt", "#wiRate", "#wiImp", "#wiFx"].forEach((id) => { const el = $(id); if (el) el.oninput = calc; });
  calc();
}

// «Мои действия»: шаги из разборов, взятые в работу, и обращения в банк. Хранятся на сервере и видны
// всем пользователям компании, как задачи в интернет-банке.
const ACT_COLS = [["todo", "Сделать"], ["doing", "В работе"], ["done", "Готово"]];
const REQ_KIND = { manager: "Обсудить с менеджером", callback: "Заказать обратный звонок", application: "Оставить заявку" };
const REQ_CLS = { accepted: "watch", contacted: "opportunity", resolved: "opportunity", cancelled: "muted" };
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const daysTo = (iso) => Math.round((new Date(iso + "T00:00:00") - new Date(todayIso() + "T00:00:00")) / 864e5);
const fmtDay = (iso) => (iso ? new Date(iso + "T00:00:00").toLocaleDateString("ru-RU", { day: "numeric", month: "short" }) : "");

const ACTIONS = {
  tasks: [], reqs: [], reqStatus: {}, ready: null,
  load() {
    this.ready = Promise.all([api("/api/v2/tasks"), api("/api/v2/requests")])
      .then(([t, r]) => { this.tasks = t.tasks; this.reqs = r.items; this.reqStatus = r.statuses; this.paint(); return this; })
      .catch(() => this);
    return this.ready;
  },
  ensure() { return this.ready || this.load(); },
  get() { return this.tasks; },
  open() { return this.tasks.filter((x) => x.status !== "done"); },
  find(companyId, text) { return this.tasks.find((x) => x.company_id === companyId && x.text === text && x.status !== "done"); },
  late(x) { return x.status !== "done" && x.due && daysTo(x.due) < 0; },
  soon(x) { return x.status !== "done" && x.due && daysTo(x.due) >= 0 && daysTo(x.due) <= 3; },
  async add(body) { const r = await api("/api/v2/tasks", { method: "POST", body }); await this.load(); return r; },
  async patch(id, body) { await api(`/api/v2/tasks/${id}`, { method: "PATCH", body }); await this.load(); },
  async drop(id) { await api(`/api/v2/tasks/${id}`, { method: "DELETE" }); await this.load(); },
  async request(body) { const r = await api("/api/v2/requests", { method: "POST", body }); await this.load(); return r; },
  async setRequest(id, status) { await api(`/api/v2/requests/${id}`, { method: "PATCH", body: { status } }); await this.load(); },
  paint() {
    const open = this.open(), late = open.filter((x) => this.late(x)).length, el = $("#actCount");
    if (!el) return;
    el.textContent = open.length || "";
    el.classList.toggle("side-nav__count--late", late > 0);
    el.title = late ? `Открытых: ${open.length}, срок прошёл: ${late}` : `Открытых: ${open.length}`;
  },
};

// Файл календаря (.ics) — открывается в Outlook, Google Календаре, Яндекс Календаре, Календаре macOS.
// Событие на весь день срока с напоминанием утром.
function icsFile(events, filename) {
  const ymd = (iso) => iso.replace(/-/g, "");
  const next = (iso) => { const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + 1); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; };
  const clean = (t) => String(t || "").replace(/[\\,;]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Alfa Business Radar//RU",
    ...events.flatMap((e, k) => ["BEGIN:VEVENT", `UID:${Date.now()}-${k}@business-radar`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd(e.date)}`, `DTEND;VALUE=DATE:${next(e.date)}`, `SUMMARY:${clean(short(e.title, 120))}`, `DESCRIPTION:${clean(e.details)}`,
      "BEGIN:VALARM", "TRIGGER:PT9H", "ACTION:DISPLAY", "DESCRIPTION:Напоминание Бизнес-радара", "END:VALARM", "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function icsDownload(title, details, days = 3) {
  const d = new Date(Date.now() + days * 864e5);
  icsFile([{ title, details, date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }], "napominanie.ics");
  toast(`Напоминание на ${d.toLocaleDateString("ru-RU")} — откройте файл, чтобы добавить в календарь`);
}
const taskIcs = (x) => ({ title: x.text, date: x.due || todayIso(),
  details: `${x.owner ? `Исполнитель: ${x.owner}. ` : ""}Компания ${x.company_id}.${x.event_title ? ` По событию: ${x.event_title}.` : ""} Бизнес-радар, Альфа-Бизнес.` });

// ---------------------------------------------------------------- обращение в банк: сообщение по разбору и предпросмотр
function requestDraft(kind, product, d) {
  const lines = [];
  if (d) {
    lines.push(`По событию: «${d.headline}».`);
    const risk = ((d.consequences || {}).risks || [])[0];
    if (risk) lines.push(`Главный риск по разбору: ${risk.text.replace(/\.$/, "")}.`);
  }
  // какой продукт и насколько снизит риск, сервис не обещает — это решает менеджер; в письме только факты разбора
  if (kind === "application" && product) lines.push(`Хотим обсудить продукт «${product}» в связи с этим.`);
  else if (product) lines.push(`Хотим обсудить раздел «${product}».`);
  else if (kind === "manager") lines.push("Хотим обсудить, что из продуктов банка поможет.");
  else if (kind === "callback") lines.push("Перезвоните, пожалуйста, в удобное время.");
  return lines.join(" ");
}
function openRequest(kind, { product = "", insight = null } = {}) {
  const company = (S.me.companies.find((c) => c.id === (insight ? insight.company.id : S.companyId)) || {});
  const cid = insight ? insight.company.id : S.companyId;
  openDrawer(`<div class="small muted">Обращение в Альфа-Банк</div><h2 id="drawerTitle">${esc(REQ_KIND[kind])}${product ? `: ${esc(product)}` : ""}</h2>
    <label class="small muted" for="reqText">Сообщение менеджеру — заполнено по разбору, поправьте как удобно</label>
    <textarea id="reqText" class="alfa-input req-text" rows="5" maxlength="1000" placeholder="Удобное время, вопрос, сумма…">${esc(requestDraft(kind, product, insight))}</textarea>
    <div class="req-prev"><div class="panel__title">Что увидит менеджер</div><dl>
      <dt>Компания</dt><dd>${esc(cid)}${company.demo_label ? ` · ${esc(company.demo_label)}` : ""} · ${esc(S.roles[S.role] || "")}</dd>
      <dt>Обращение</dt><dd>${esc(REQ_KIND[kind])}${product ? ` · ${esc(product)}` : ""}</dd>
      ${insight ? `<dt>Событие</dt><dd>${esc(insight.headline)}</dd>` : ""}
      <dt>Сообщение</dt><dd id="reqPrev"></dd></dl></div>
    <p class="small muted">В банке обращение уходит в CRM вашему персональному менеджеру; в демо сохраняется со статусом «принято». Статус — в «Моих действиях».</p>
    <div class="req-btns"><button class="btn btn--ghost" id="reqCancel" type="button">Отмена</button><button class="btn" id="reqSend" type="button">Отправить</button></div>`);
  const sync = () => { $("#reqPrev").textContent = $("#reqText").value.trim() || "без комментария"; };
  $("#reqText").oninput = sync; sync();
  $("#reqCancel").onclick = closeDrawer;
  $("#reqSend").onclick = async () => {
    $("#reqSend").disabled = true;
    try {
      const r = await ACTIONS.request({ company_id: cid, kind, product, comment: $("#reqText").value.trim(), event_id: insight ? insight.event_id : null });
      closeDrawer();
      toast(`${r.request.title}: обращение ${r.request.ticket} принято`, false, { href: "#/actions", label: "Статус" });
      if (insight) paintEventDone(insight);
    } catch (e) { $("#reqSend").disabled = false; toast(`Не удалось отправить: ${e.message}`, true); }
  };
}

// ---------------------------------------------------------------- что уже сделано по событию (в разборе)
function paintEventDone(d) {
  const box = $("#evDone");
  if (!box) return;
  const st = { todo: "сделать", doing: "в работе", done: "готово" };
  const tasks = ACTIONS.get().filter((t) => t.company_id === d.company.id && t.event_id === d.event_id);
  const reqs = ACTIONS.reqs.filter((x) => x.company_id === d.company.id && x.event_id === d.event_id);
  box.innerHTML = tasks.length || reqs.length ? `<div class="panel__title">Что уже сделано по событию</div><ul class="evdone">
    ${tasks.map((t) => `<li class="evdone--${t.status}">${t.status === "done" ? "✓" : "○"} ${esc(t.text)} <span class="small muted">· ${st[t.status]}${t.owner ? `, ${esc(t.owner)}` : ""}${t.due && t.status !== "done" ? `, до ${esc(fmtDay(t.due))}` : ""}</span></li>`).join("")}
    ${reqs.map((x) => `<li>✉ ${esc(x.title)}${x.product ? ` · ${esc(x.product)}` : ""} <span class="small muted">· ${esc(x.ticket)}, ${esc(x.status_label)}</span></li>`).join("")}</ul>
    <a class="small" href="#/actions">Все действия →</a>` : "";
}

// ---------------------------------------------------------------- отчёт для руководителя: одна страница на печать / в PDF
async function printReport(xs) {
  const feed = await loadFeed().catch(() => null);
  const top = feed ? feed.items.filter((x) => !x.event.is_synthetic || S.demo).slice(0, 3) : [];
  const open = xs.filter((t) => t.status !== "done");
  const waiting = ACTIONS.reqs.filter((x) => x.status === "accepted");
  const w = window.open("", "_blank");
  if (!w) { toast("Браузер заблокировал окно печати — разрешите всплывающие окна", true); return; }
  w.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Бизнес-радар: главное для руководителя</title>
    <style>body{font:14px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#0b1f35;max-width:760px;margin:32px auto;padding:0 24px}
    h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 8px;border-bottom:1px solid #e1e5ea;padding-bottom:4px}
    .m{color:#6b7684;font-size:12px}li{margin:0 0 8px}.late{color:#d4232d}</style></head><body>
    <h1>Бизнес-радар: главное для руководителя</h1>
    <div class="m">Компания ${esc(S.companyId)} · взгляд: ${esc(S.roles[S.role] || "")} · ${new Date().toLocaleDateString("ru-RU")}</div>
    ${feed ? `<h2>Индикатор риска</h2><p>${feed.risk ? `${feed.risk.index} из 100${feed.risk.percentile != null ? ` — выше, чем у ${feed.risk.percentile}% крупных компаний` : ""}` : "—"}</p>` : ""}
    <h2>Три главных события</h2><ol>${top.map((x) => `<li><b>${esc(x.event.title)}</b><br><span class="m">${esc(IMPACT[x.impact] || "")} · значимость ${x.relevance} · ${esc(whyLine(x))}</span></li>`).join("") || "<li>Событий нет</li>"}</ol>
    <h2>Действия в работе · ${open.length}</h2>${open.length ? `<ul>${open.map((t) => `<li>${esc(t.text)}<br><span class="m">${esc(t.company_id)}${t.owner ? ` · ${esc(t.owner)}` : ""}${t.due ? ` · <span class="${ACTIONS.late(t) ? "late" : ""}">до ${esc(fmtDay(t.due))}${ACTIONS.late(t) ? ", срок прошёл" : ""}</span>` : ""}</span></li>`).join("")}</ul>` : "<p>Открытых действий нет.</p>"}
    ${waiting.length ? `<h2>Ждут ответа банка · ${waiting.length}</h2><ul>${waiting.map((x) => `<li>${esc(x.ticket)} · ${esc(x.title)}${x.product ? ` · ${esc(x.product)}` : ""}</li>`).join("")}</ul>` : ""}
    <p class="m" style="margin-top:28px">Подготовлено сервисом «Бизнес-радар» Альфа-Бизнес. Выводы AI — со ссылками на источники в разборах; не является инвестиционной рекомендацией.</p>
    <script>window.onload=()=>window.print()<\/script></body></html>`);
  w.document.close();
}

// ---------------------------------------------------------------- доска «Мои действия»
async function renderActions(view) {
  view.innerHTML = skeleton(4);
  await ACTIONS.load();
  const mine = new Set(S.me.companies.map((c) => c.id));
  const multi = new Set(ACTIONS.get().map((x) => x.company_id)).size > 1;
  if (S.actCompany && !ACTIONS.get().some((x) => x.company_id === S.actCompany)) S.actCompany = "";
  const xs = ACTIONS.get().filter((x) => !S.actCompany || x.company_id === S.actCompany);
  const owners = [...new Set([...Object.values(OWNER), ...xs.map((x) => x.owner).filter(Boolean)])];
  const card = (x) => {
    const late = ACTIONS.late(x), soon = ACTIONS.soon(x), ci = ACT_COLS.findIndex(([k]) => k === x.status);
    const d = x.due ? daysTo(x.due) : null;
    return `<article class="kcard${late ? " kcard--late" : soon ? " kcard--soon" : ""}" draggable="true" data-tid="${x.id}">
      <div class="kcard__t">${esc(x.text)}</div>
      <div class="kcard__meta">
        <label class="kcard__f" title="Исполнитель"><span aria-hidden="true">👤</span><select data-owner="${x.id}" aria-label="Исполнитель"><option value="">не назначен</option>${owners.map((o) => `<option ${o === x.owner ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>
        <label class="kcard__f" title="Срок"><span aria-hidden="true">⏱</span><input type="date" data-due="${x.id}" value="${esc(x.due || "")}" aria-label="Срок" /></label>
        ${x.status !== "done" && d != null ? `<span class="kcard__due ${late ? "bad" : soon ? "warn" : "muted"}">${late ? `срок прошёл ${-d} ${plural(-d, "день", "дня", "дней")} назад` : d === 0 ? "срок сегодня" : soon ? `через ${d} ${plural(d, "день", "дня", "дней")}` : ""}</span>` : ""}
      </div>
      ${multi || !mine.has(x.company_id) ? `<div class="small muted">Компания ${esc(x.company_id)}</div>` : ""}
      ${x.event_id || x.insight_id ? `<a class="small" href="${x.insight_id ? `#/insight/${esc(x.insight_id)}` : `#/event/${esc(x.event_id)}`}">По событию: ${esc(short(x.event_title || "открыть разбор", 70))}</a>` : ""}
      <div class="kcard__btns">${ci > 0 ? `<button class="btn btn--ghost btn--small" data-mv="${x.id}" data-to="${ACT_COLS[ci - 1][0]}" title="В «${ACT_COLS[ci - 1][1]}»" aria-label="В «${ACT_COLS[ci - 1][1]}»">←</button>` : ""}
        ${ci < 2 ? `<button class="btn btn--small" data-mv="${x.id}" data-to="${ACT_COLS[ci + 1][0]}">${ci === 0 ? "В работу" : "Готово"} →</button>` : ""}
        <button class="btn btn--ghost btn--small" data-ics="${x.id}" title="Напомнить в календаре" aria-label="Напомнить в календаре">📅</button>
        <button class="btn btn--ghost btn--small" data-del="${x.id}" title="Удалить" aria-label="Удалить">×</button></div></article>`;
  };
  const reqs = ACTIONS.reqs.filter((x) => !S.actCompany || x.company_id === S.actCompany);
  const open = xs.filter((x) => x.status !== "done");
  view.innerHTML = `<div class="page-head"><div><h1>Мои действия</h1>
      <p>Шаги из разборов, которые вы взяли в работу, с исполнителем и сроком, и обращения в банк. Видны всем пользователям компании. Добавляются кнопкой «＋ В мои действия» в разборе события.</p></div>
      <div class="page-head__btns">${open.some((x) => x.due) ? `<button class="btn btn--ghost" id="icsAll">📅 Все сроки в календарь</button>` : ""}<button class="btn btn--ghost" id="reportBtn">Отчёт для руководителя</button></div></div>
    ${multi ? `<div class="seg act-filter" role="group" aria-label="Компания"><button class="seg__btn ${S.actCompany ? "" : "is-on"}" data-ac="">Все компании</button>${[...new Set(ACTIONS.get().map((x) => x.company_id))].map((c) => `<button class="seg__btn ${S.actCompany === c ? "is-on" : ""}" data-ac="${esc(c)}">${esc(c)}</button>`).join("")}</div>` : ""}
    ${xs.length ? `<div class="kanban">${ACT_COLS.map(([k, label]) => {
      const items = xs.filter((x) => x.status === k);
      return `<section class="kanban__col" data-col="${k}"><h3>${label} <span class="muted">${items.length}</span></h3>${items.map(card).join("") || `<p class="small muted kanban__empty">${k === "done" ? "Здесь появится выполненное" : "Пусто"}</p>`}</section>`;
    }).join("")}</div>` : emptyState("Пока нет действий", "Откройте разбор события и нажмите «＋ В мои действия» у шага, который берёте в работу: он появится здесь с исполнителем и сроком.", `<a class="btn" href="#/radar">Открыть ленту</a>`)}
    <section class="panel reqs"><div class="panel__title">Мои обращения в банк · ${reqs.length}</div>
      ${reqs.length ? `<ul class="reqs__list">${reqs.map((x) => `<li><div><b>${esc(x.title)}${x.product ? ` · ${esc(x.product)}` : ""}</b>
          <div class="small muted">${esc(x.ticket)} · ${esc(new Date(x.created_at).toLocaleDateString("ru-RU", { day: "numeric", month: "short" }))} · ${esc(x.company_id)}${x.event_title ? ` · ${esc(short(x.event_title, 70))}` : ""}</div></div>
          <span class="pill pill--${REQ_CLS[x.status] || "watch"}">${esc(x.status_label)}</span>
          ${x.status === "accepted" ? `<span class="reqs__btns"><button class="btn btn--ghost btn--small" data-req="${x.id}" data-st="resolved">Решено</button><button class="btn btn--ghost btn--small" data-req="${x.id}" data-st="cancelled">Отозвать</button></span>` : ""}</li>`).join("")}</ul>`
        : `<p class="small muted">Обращений пока нет. В разборе события — «Обсудить с менеджером», «Заказать обратный звонок» или заявка на продукт банка.</p>`}
      <p class="small muted">В банке статус «менеджер связался» приходит из CRM; в демо обращение сохраняется со статусом «принято».</p>
      <button class="btn btn--ghost btn--small" data-newreq="manager">Обсудить с менеджером</button> <button class="btn btn--ghost btn--small" data-newreq="callback">Заказать обратный звонок</button></section>`;
  const redraw = () => renderActions(view);
  const run = (p) => p.then(redraw).catch((e) => toast(e.message, true));
  view.querySelectorAll("[data-ac]").forEach((b) => (b.onclick = () => { S.actCompany = b.dataset.ac; redraw(); }));
  view.querySelectorAll("[data-mv]").forEach((b) => (b.onclick = () => run(ACTIONS.patch(b.dataset.mv, { status: b.dataset.to }))));
  view.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => run(ACTIONS.drop(b.dataset.del))));
  view.querySelectorAll("[data-owner]").forEach((s) => (s.onchange = () => run(ACTIONS.patch(s.dataset.owner, { owner: s.value }).then(() => toast(s.value ? `Поручено: ${s.value}` : "Исполнитель снят")))));
  view.querySelectorAll("[data-due]").forEach((i) => (i.onchange = () => run(ACTIONS.patch(i.dataset.due, { due: i.value }))));
  view.querySelectorAll("[data-ics]").forEach((b) => (b.onclick = () => { const x = ACTIONS.get().find((z) => z.id === +b.dataset.ics); if (x) { icsFile([taskIcs(x)], "napominanie.ics"); toast("Откройте файл, чтобы добавить срок в календарь"); } }));
  view.querySelectorAll("[data-req]").forEach((b) => (b.onclick = () => run(ACTIONS.setRequest(b.dataset.req, b.dataset.st).then(() => toast(b.dataset.st === "resolved" ? "Обращение отмечено решённым" : "Обращение отозвано")))));
  view.querySelectorAll("[data-newreq]").forEach((b) => (b.onclick = () => openRequest(b.dataset.newreq)));
  const ia = $("#icsAll");
  if (ia) ia.onclick = () => { const list = open.filter((x) => x.due); icsFile(list.map(taskIcs), "moi-deystviya.ics"); toast(`${list.length} ${plural(list.length, "срок", "срока", "сроков")} — откройте файл, чтобы добавить в календарь`); };
  $("#reportBtn").onclick = () => printReport(xs);
  // перетаскивание карточек между колонками (мышью; на телефоне — кнопки ← →)
  view.querySelectorAll(".kcard").forEach((c) => (c.ondragstart = (e) => { e.dataTransfer.setData("text/plain", c.dataset.tid); c.classList.add("is-drag"); }));
  view.querySelectorAll(".kanban__col").forEach((col) => {
    col.ondragover = (e) => { e.preventDefault(); col.classList.add("is-over"); };
    col.ondragleave = () => col.classList.remove("is-over");
    col.ondrop = (e) => {
      e.preventDefault(); col.classList.remove("is-over");
      const t = ACTIONS.get().find((x) => String(x.id) === e.dataTransfer.getData("text/plain"));
      if (t && t.status !== col.dataset.col) run(ACTIONS.patch(t.id, { status: col.dataset.col }));
    };
  });
}

// ---------------------------------------------------------------- дайджест: главное за день или неделю под роль (без AI — мгновенно)
const DG_KIND = { risk: ["Риски", "#EF3124"], opportunity: ["Возможности", "#2B9A3E"], mixed: ["Риски и возможности", "#F0A000"], watch: ["Под наблюдением", "#8A96A3"] };
function dgDonut(counts) {
  const xs = Object.entries(DG_KIND).map(([k, [l, c]]) => [l, c, counts[k] || 0]).filter((x) => x[2]);
  const total = xs.reduce((a, x) => a + x[2], 0);
  if (!total) return "";
  const R = 42, C = 2 * Math.PI * R;
  let off = 0;
  const arcs = xs.map(([, c, n]) => { const len = (n / total) * C; const a = `<circle r="${R}" cx="55" cy="55" fill="none" stroke="${c}" stroke-width="14" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"/>`; off += len; return a; }).join("");
  return `<div class="dg-donut"><svg viewBox="0 0 110 110" width="110" height="110" role="img" aria-label="Распределение событий"><g transform="rotate(-90 55 55)">${arcs}</g>
      <text x="55" y="53" text-anchor="middle" class="dg-donut__n">${total}</text><text x="55" y="68" text-anchor="middle" class="dg-donut__l">${plural(total, "событие", "события", "событий")}</text></svg>
    <ul class="dg-legend">${xs.map(([l, c, n]) => `<li><i style="background:${c}"></i>${esc(l)} <b>${n}</b></li>`).join("")}</ul></div>`;
}

async function renderDigest(view) {
  if (!["day", "week"].includes(S.digestPeriod)) S.digestPeriod = "week";
  view.innerHTML = skeleton(4);
  const d = await api(`/api/v2/digest?company_id=${encodeURIComponent(S.companyId)}&period=${S.digestPeriod}&role=${S.role}&demo=${S.demo}`);
  const per = d.period === "day" ? "за день" : "за неделю";
  const c = d.counts, total = Object.values(c).reduce((a, b) => a + b, 0);
  const counts = Object.entries(DG_KIND).filter(([k]) => c[k]).map(([k, [l]]) => `${l.toLowerCase()} — ${c[k]}`).join(", ");
  const lead = d.quiet ? "За период значимых для компании событий не было — менять планы не нужно. Ниже — что остаётся в фокусе."
    : `${counts[0].toUpperCase() + counts.slice(1)}. Фокус для роли «${d.role_label}»: ${d.focus}.`;
  const comp = S.me.companies.find((x) => x.id === S.companyId) || {};
  const perm = "Notification" in window ? Notification.permission : "unsupported";
  const cell = (v, t, cls = "") => `<div class="dn ${cls}"><b>${v}</b><span>${t}</span></div>`;
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Сводка под роль</div><h1>Дайджест</h1></div>
      <div class="page-head__btns"><button class="btn btn--ghost" id="dgPdf">Скачать PDF</button>
        <div class="seg" role="group" aria-label="Период">${[["week", "Неделя"], ["day", "День"]].map(([k, v]) => `<button class="seg__btn ${S.digestPeriod === k ? "is-on" : ""}" data-dp="${k}">${v}</button>`).join("")}</div></div></div>
    <div class="dg">
      <section class="panel dg-main">
        <div class="eyebrow">${esc(d.role_label)} · ${per}</div>
        <h2 class="dg-main__h">${esc(comp.demo_label || comp.okved || S.companyId)} <span class="muted">${esc(S.companyId)}</span></h2>
        ${dgDonut(d.quiet ? d.top.reduce((m, t) => ({ ...m, [t.impact]: (m[t.impact] || 0) + 1 }), {}) : c)}
        <p class="dg-lead">${esc(lead)}</p>
        <div class="panel__title">Главное</div>
        <ul class="dg-list">${d.top.map((t) => `<li><a href="#/event/${esc(t.event_id)}">${impactTag(t.impact)} <b>${esc(t.title)}</b></a>
          <div class="small muted">${esc(fmtDate(t.published))}${t.demo ? " · демо" : ""} · ${esc(short(t.why || "", 160))}</div></li>`).join("") || `<li class="muted">Событий нет</li>`}</ul>
        ${d.stories.length ? `<div class="panel__title">Сюжеты, о которых писали несколько источников</div><ul class="dg-list">${d.stories.map((x) => `<li><a href="#/event/${esc(x.event_id)}"><b>${esc(x.title)}</b></a><div class="small muted">${esc(x.sources.join(", "))}</div></li>`).join("")}</ul>` : ""}
        <p class="small muted">Подробная AI-сводка с позицией банка и выводами — кнопка «Сводка» в <a href="#/radar">Бизнес-радаре</a>.</p>
      </section>
      <aside class="dg-side">
        <section class="dg-nums"><div class="eyebrow">${d.period === "day" ? "День" : "Неделя"} в цифрах</div>
          <div class="dn-grid">${cell(c.risk + c.mixed, plural(c.risk + c.mixed, "риск", "риска", "рисков"), "dn--risk")}${cell(c.opportunity, plural(c.opportunity, "возможность", "возможности", "возможностей"), "dn--opp")}
            ${cell(c.watch, "под наблюдением")}${cell(d.dates.length, plural(d.dates.length, "срок", "срока", "сроков"))}</div>
          <div class="small dg-nums__f">${total} ${plural(total, "событие", "события", "событий")} про компанию ${per}</div></section>
        ${d.dates.length ? `<section class="panel"><div class="panel__title">Сроки</div><ul class="dg-list">${d.dates.map((x) => `<li><a href="#/event/${esc(x.event_id)}">⏱ <b>${esc(fmtDay(x.date))}</b> — через ${x.days} ${plural(x.days, "день", "дня", "дней")}: ${esc(x.title)}</a></li>`).join("")}</ul><a class="small" href="#/calendar">Все даты в календаре →</a></section>` : ""}
        ${d.bank_revisions.length ? `<section class="panel"><div class="panel__title">Альфа-Банк пересмотрел прогнозы</div><ul class="dg-list">${d.bank_revisions.map((x) => `<li><b>${esc(x.topic)}</b><div class="small">${esc(short(x.quote, 200))}</div><div class="small muted">${esc(x.title)}, ${esc(String(x.date || "").slice(0, 10))}</div></li>`).join("")}</ul><a class="small" href="#/forecasts">Все прогнозы банка →</a></section>` : ""}
        <section class="panel dg-pdf"><div class="dg-pdf__ico" aria-hidden="true">📄</div><div><b>Дайджест для руководителя</b>
          <p class="small muted">Одна страница: главное ${per}, сроки, сюжеты и пересмотры прогнозов банка — с датой.</p>
          <button class="btn btn--small" data-dg-pdf>Скачать PDF</button></div></section>
        <section class="panel"><b>Уведомления в браузере</b>
          <p class="small muted">О новых сильных рисках и готовых отчётах, когда вкладка в фоне.</p>
          ${perm === "granted" ? `<span class="small ok">✓ Включены</span>` : perm === "default" ? `<button class="btn btn--ghost btn--small" id="dgNotif">Включить уведомления</button>` : `<span class="small muted">${perm === "denied" ? "Запрещены в настройках браузера" : "Браузер не поддерживает"}</span>`}</section>
      </aside>
    </div>`;
  view.querySelectorAll("[data-dp]").forEach((b) => (b.onclick = () => { S.digestPeriod = b.dataset.dp; renderDigest(view); }));
  const pdf = () => digestPrint(d, comp, per);
  $("#dgPdf").onclick = pdf;
  view.querySelectorAll("[data-dg-pdf]").forEach((b) => (b.onclick = pdf));
  const n = $("#dgNotif");
  if (n) n.onclick = async () => { const r = await Notification.requestPermission(); toast(r === "granted" ? "Уведомления в браузере включены" : "Браузер не разрешил уведомления"); renderDigest(view); };
}

// Дайджест на одну страницу: печать браузера или «Сохранить как PDF»
function digestPrint(d, comp, per) {
  const w = window.open("", "_blank");
  if (!w) { toast("Браузер заблокировал окно печати — разрешите всплывающие окна", true); return; }
  const li = (xs, f) => xs.length ? `<ul>${xs.map((x) => `<li>${f(x)}</li>`).join("")}</ul>` : "<p>—</p>";
  w.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Дайджест ${esc(per)}</title>
    <style>body{font:14px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#0b1f35;max-width:760px;margin:32px auto;padding:0 24px}
    h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 8px;border-bottom:1px solid #e1e5ea;padding-bottom:4px}.m{color:#6b7684;font-size:12px}li{margin:0 0 8px}</style></head><body>
    <h1>Дайджест ${esc(per)}: ${esc(comp.demo_label || S.companyId)}</h1>
    <div class="m">Компания ${esc(S.companyId)} · ${esc(d.role_label)} · ${new Date().toLocaleDateString("ru-RU")}</div>
    <h2>В цифрах</h2><p>Риски: ${d.counts.risk + d.counts.mixed} · возможности: ${d.counts.opportunity} · под наблюдением: ${d.counts.watch} · сроков: ${d.dates.length}</p>
    <h2>Главное</h2>${li(d.top, (t) => `<b>${esc(t.title)}</b><br><span class="m">${esc(IMPACT[t.impact] || "")} · ${esc(fmtDate(t.published))} · ${esc(short(t.why || "", 200))}</span>`)}
    <h2>Сроки</h2>${li(d.dates, (x) => `${esc(fmtDay(x.date))} — ${esc(x.title)}`)}
    ${d.stories.length ? `<h2>Сюжеты</h2>${li(d.stories, (x) => `${esc(x.title)} <span class="m">(${esc(x.sources.join(", "))})</span>`)}` : ""}
    ${d.bank_revisions.length ? `<h2>Альфа-Банк пересмотрел прогнозы</h2>${li(d.bank_revisions, (x) => `<b>${esc(x.topic)}</b>: ${esc(short(x.quote, 240))} <span class="m">${esc(x.title)}</span>`)}` : ""}
    <p class="m" style="margin-top:28px">Подготовлено сервисом «Бизнес-радар» Альфа-Бизнес. Не является инвестиционной рекомендацией.</p>
    <script>window.onload=()=>window.print()<\/script></body></html>`);
  w.document.close();
}

// ---------------------------------------------------------------- прогнозы банка по темам компании
async function renderForecasts(view) {
  view.innerHTML = skeleton(4);
  const f = await api(`/api/v2/forecasts?company_id=${encodeURIComponent(S.companyId)}`);
  view.innerHTML = `<div class="page-head"><div><h1>Прогнозы Альфа-Банка</h1>
      <p>Позиция Центра макроэкономических исследований по темам, к которым чувствительна компания ${esc(S.companyId)}: свежие тезисы сверху, ниже — что банк говорил раньше. Отметка «пересмотр» — в отчёте прямо сказано об изменении прогноза.</p></div></div>
    ${f.topics.length ? f.topics.map((t) => `<section class="panel fc">
      <div class="fc__head"><h2>${esc(t.short || t.label)}</h2><span class="small muted">${esc(t.direction || "")}</span></div>
      ${t.views.map((v, i) => `<div class="fc__view${i ? " fc__view--old" : ""}">
        <div class="fc__meta"><b>${esc(String(v.date || "").slice(0, 10))}</b>${v.changed ? `<span class="fc__chg">пересмотр</span>` : ""}${v.stale ? `<span class="small muted">устарел</span>` : ""}<span class="small muted">${esc(v.title)}</span></div>
        <p>«${esc(v.quote)}»</p></div>`).join("")}
      <button class="btn btn--ghost btn--small" data-fask="${esc(t.short || t.label)}">Что это значит для компании</button></section>`).join("")
      : emptyState("Нет позиции банка по темам компании", "В отчётах ЦМИ нет тезисов по главным факторам этой компании.")}`;
  view.querySelectorAll("[data-fask]").forEach((b) => (b.onclick = () => openAsk(`Что прогноз Альфа-Банка по теме «${b.dataset.fask}» означает для нашей компании?`, true)));
}

// ---------------------------------------------------------------- календарь компании
// Две сетки месяцев с перелистыванием: дни с событиями закрашены по типу, при наведении — карточка-превью,
// ниже — список по датам. Типы: заседание Банка России, норма или изменение вступает в силу, срок моего действия.
const CAL_KIND = { cbr: ["Заседание ЦБ", "ЦБ: ставка"], norm: ["Вступает в силу", "В силу"], task: ["Моё действие", "Действие"] };
const CAL_WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const calYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const calWhen = (iso) => { const n = daysTo(iso); return n === 0 ? "сегодня" : n > 0 ? `через ${n} ${plural(n, "день", "дня", "дней")}` : `${-n} ${plural(-n, "день", "дня", "дней")} назад`; };
const calHref = (x) => (x.kind === "task" ? "#/actions" : x.event_id ? `#/event/${x.event_id}` : "");
const calCls = (x) => `cal--${x.kind}${x.late ? " cal--late" : ""}`;

function calMonth(y, m, byDay, today) {
  const first = new Date(y, m, 1), last = new Date(y, m + 1, 0), lead = (first.getDay() + 6) % 7;
  const title = first.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
  let cells = Array.from({ length: lead }, () => `<span class="cg-d cg-d--empty" aria-hidden="true"></span>`).join("");
  for (let d = 1; d <= last.getDate(); d++) {
    const key = calYmd(new Date(y, m, d)), evs = byDay[key] || [], wd = (lead + d - 1) % 7;
    const cls = ["cg-d", evs.length ? `cg-d--has ${calCls(evs[0])}` : "", key === today ? "cg-d--today" : "", key < today ? "cg-d--past" : "", wd > 4 ? "cg-d--we" : ""].join(" ");
    cells += evs.length
      ? `<button class="${cls}" type="button" data-cgday="${key}" aria-label="${d} ${esc(title)}: ${esc(evs.map((e) => e.title).join("; "))}"><b>${d}</b><span class="cg-t">${esc(CAL_KIND[evs[0].kind][1])}</span>${evs.length > 1 ? `<i class="cg-n">+${evs.length - 1}</i>` : ""}</button>`
      : `<span class="${cls}"><b>${d}</b></span>`;
  }
  return `<div class="cg-month"><div class="cg-title">${esc(title[0].toUpperCase() + title.slice(1))}</div>
    <div class="cg-wd">${CAL_WD.map((w, i) => `<span class="${i > 4 ? "cg-we" : ""}">${w}</span>`).join("")}</div><div class="cg-days">${cells}</div></div>`;
}

function calGrids(box, items, today) {
  const byDay = {};
  items.forEach((x) => (byDay[x.date] = byDay[x.date] || []).push(x));
  const t = new Date(today + "T00:00:00");
  const idx = (iso) => { const d = new Date(iso + "T00:00:00"); return (d.getFullYear() - t.getFullYear()) * 12 + d.getMonth() - t.getMonth(); };
  // открываем на текущем месяце, если в нём есть даты (в том числе просроченные), иначе на месяце ближайшей; листаем до последней
  const minOff = Math.min(0, ...items.map((x) => idx(x.date)));
  const maxOff = Math.max(0, ...items.map((x) => idx(x.date) - 1));
  const next = items.find((x) => x.date >= today);
  let off = items.some((x) => idx(x.date) === 0) || !next ? 0 : Math.min(Math.max(0, idx(next.date)), maxOff);
  const draw = () => {
    const a = new Date(t.getFullYear(), t.getMonth() + off, 1), b = new Date(t.getFullYear(), t.getMonth() + off + 1, 1);
    box.innerHTML = `<div class="cg-nav"><button class="btn btn--ghost btn--small" data-cgp="-1" aria-label="Предыдущие месяцы" ${off <= minOff ? "disabled" : ""}>‹</button>
        <div class="cg-legend small">${Object.entries(CAL_KIND).map(([k, [l]]) => `<span class="cal--${k}">${l}</span>`).join("")}</div>
        <button class="btn btn--ghost btn--small" data-cgp="1" aria-label="Следующие месяцы" ${off >= maxOff ? "disabled" : ""}>›</button></div>
      <div class="cg-wrap">${calMonth(a.getFullYear(), a.getMonth(), byDay, today)}${calMonth(b.getFullYear(), b.getMonth(), byDay, today)}</div>
      <div class="cg-pop" role="tooltip" hidden></div>`;
    box.querySelectorAll("[data-cgp]").forEach((btn) => (btn.onclick = () => { off = Math.max(minOff, Math.min(maxOff, off + +btn.dataset.cgp)); draw(); }));
    const pop = box.querySelector(".cg-pop");
    let hideT = 0;
    const showPop = (el) => {
      clearTimeout(hideT);
      const key = el.dataset.cgday, d = new Date(key + "T00:00:00");
      pop.innerHTML = (byDay[key] || []).map((x) => `<div class="cp ${calCls(x)}"><div class="cp__band"></div><div class="cp__body">
          <div class="cp__top"><span class="cal-pill">${esc(CAL_KIND[x.kind][0])}</span><span class="small muted">${esc(d.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" }))} · ${calWhen(key)}</span></div>
          <b>${esc(x.title)}</b>${x.note ? `<p>${esc(short(x.note, 220))}</p>` : ""}${x.demo ? `<span class="demo-tag">Демо</span>` : ""}
          ${calHref(x) ? `<span class="cp__cta">Нажмите — ${x.kind === "task" ? "к «Моим действиям»" : "открыть разбор"} →</span>` : ""}</div></div>`).join("");
      pop.hidden = false;
      const r = el.getBoundingClientRect(), br = box.getBoundingClientRect(), pw = Math.min(340, br.width - 16);
      pop.style.width = pw + "px";
      pop.style.left = Math.max(8, Math.min(r.left - br.left + r.width / 2 - pw / 2, br.width - pw - 8)) + "px";
      pop.style.top = (r.bottom - br.top + 8) + "px";
      requestAnimationFrame(() => { if (r.bottom + pop.offsetHeight + 16 > innerHeight) pop.style.top = (r.top - br.top - pop.offsetHeight - 8) + "px"; });
    };
    const hidePop = () => { hideT = setTimeout(() => (pop.hidden = true), 120); };
    pop.onmouseenter = () => clearTimeout(hideT);
    pop.onmouseleave = hidePop;
    box.querySelectorAll("[data-cgday]").forEach((el) => {
      el.onmouseenter = () => showPop(el); el.onfocus = () => showPop(el);
      el.onmouseleave = hidePop; el.onblur = hidePop;
      el.onclick = () => {
        // на телефоне первое касание показывает превью, второе — переходит
        if (matchMedia("(pointer: coarse)").matches && pop.hidden) return showPop(el);
        const evs = byDay[el.dataset.cgday] || [], x = evs.find(calHref);
        if (x) { location.hash = calHref(x); return; }
        const li = document.querySelector(`.cal-item[data-cdate="${el.dataset.cgday}"]`);
        if (li) { li.scrollIntoView({ behavior: "smooth", block: "center" }); li.classList.add("cal-item--flash"); setTimeout(() => li.classList.remove("cal-item--flash"), 1400); }
      };
    });
  };
  draw();
}

async function renderCalendar(view) {
  view.innerHTML = skeleton(4);
  const c = await api(`/api/v2/calendar?company_id=${encodeURIComponent(S.companyId)}&days=120&demo=${S.demo}`);
  let cur = "", list = "";
  c.items.forEach((x, i) => {
    const d = new Date(x.date + "T00:00:00"), mth = d.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
    if (mth !== cur) { list += `${cur ? "</ul>" : ""}<h3 class="cal-month">${esc(mth[0].toUpperCase() + mth.slice(1))}</h3><ul class="cal-list">`; cur = mth; }
    const href = calHref(x);
    list += `<li class="cal-item ${calCls(x)}" data-cdate="${esc(x.date)}">
      <div class="cal-item__date"><b>${d.getDate()}</b><span>${esc(d.toLocaleDateString("ru-RU", { weekday: "short" }))}</span></div>
      <div class="cal-item__body"><div class="cal-item__top"><span class="cal-pill">${esc(CAL_KIND[x.kind][0])}</span><span class="small ${x.late ? "bad" : "muted"}">${x.late ? "срок прошёл · " : ""}${calWhen(x.date)}</span>${x.demo ? `<span class="demo-tag">Демо</span>` : ""}</div>
        ${href ? `<a class="cal-item__t" href="${esc(href)}">${esc(x.title)}</a>` : `<b class="cal-item__t">${esc(x.title)}</b>`}
        ${x.note ? `<div class="small muted">${esc(short(x.note, 260))}</div>` : ""}</div>
      <button class="btn btn--ghost btn--small" data-cics="${i}" title="Добавить в свой календарь" aria-label="Добавить в свой календарь">📅</button></li>`;
  });
  const counts = Object.keys(CAL_KIND).map((k) => [k, c.items.filter((x) => x.kind === k).length]);
  view.innerHTML = `<div class="page-head"><div><h1>Календарь</h1>
      <p>Ключевые даты компании ${esc(S.companyId)} на ${c.horizon_days} дней: заседания Банка России по ставке с позицией Альфа-Банка, нормы и изменения из новостей, которые вступают в силу и касаются компании, и сроки ваших действий.</p></div>
      ${c.items.length ? `<div class="page-head__btns"><button class="btn btn--ghost" id="calAll">📅 Все даты в календарь</button></div>` : ""}</div>
    ${c.items.length ? `<div class="kpis">${counts.map(([k, n]) => `<div class="kpi"><div class="kpi__v">${n}</div><div class="kpi__l">${esc(CAL_KIND[k][0])}</div></div>`).join("")}</div>
      <section class="panel cal-card"><div class="cg" id="calGrids"></div></section>
      <section class="panel"><div class="panel__title">События по датам</div>${list}</ul>
        <p class="small muted">Даты заседаний — <a href="${safeUrl(c.source_url)}" target="_blank" rel="noopener">календарь Банка России</a>. Даты вступления в силу извлекаются из текста новостей правилами (без AI) и показываются, если событие касается компании. Сроки — из «Моих действий».</p></section>`
    : emptyState("Ключевых дат нет", `В ближайшие ${c.horizon_days} дней нет заседаний ЦБ, норм, вступающих в силу, и сроков действий.`)}`;
  if (c.items.length) calGrids($("#calGrids"), c.items, c.today);
  const ics = (x) => ({ title: x.title, date: x.date, details: `${CAL_KIND[x.kind][0]}. ${x.note || ""} Бизнес-радар, Альфа-Бизнес.` });
  view.querySelectorAll("[data-cics]").forEach((b) => (b.onclick = () => { icsFile([ics(c.items[+b.dataset.cics])], "kalendar.ics"); toast("Откройте файл, чтобы добавить дату в календарь"); }));
  const all = $("#calAll");
  if (all) all.onclick = () => { const xs = c.items.filter((x) => x.date >= c.today); icsFile(xs.map(ics), "kalendar-radara.ics"); toast(`${xs.length} ${plural(xs.length, "дата", "даты", "дат")} — откройте файл, чтобы добавить в календарь`); };
}

// ---------------------------------------------------------------- источники новостей (для команды банка)
const TRUST = {
  official: ["off", "официально", "Регулятор и органы власти: событие не уходит в шум, даже если правила не нашли фактор"],
  agency: ["agency", "агентство", "Информагентства: быстро и фактологично"],
  media: ["media", "СМИ", "Деловые и отраслевые СМИ: контекст, мнения и прогнозы"],
};
const SRC_STATUS = { ok: ["ok", "работает"], error: ["bad", "нет ответа"], wait: ["muted", "ждёт опроса"], off: ["muted", "отключён"] };

async function renderSources(view) {
  const d = await api("/api/v2/sources");
  const r = d.refresh || {};
  const when = (t) => (t ? String(t).replace("T", " ").slice(5, 16) : "—");
  const num = (v) => (v == null ? "—" : v);
  const groups = Object.keys(TRUST).map((k) => [k, d.items.filter((x) => x.trust === k)]);
  const active = d.items.filter((x) => x.enabled);
  const row = (x) => {
    const [cls, label] = SRC_STATUS[x.status] || SRC_STATUS.wait;
    const note = x.status === "error" ? x.error : x.status === "off" ? x.off_reason || "не ответил при проверке" : x.ms != null ? `${x.ms} мс` : "";
    return `<tr><td>${x.home ? `<a href="${safeUrl(x.home)}" target="_blank" rel="noopener">${esc(x.title)}</a>` : esc(x.title)}${x.lang !== "ru" ? ` <span class="chip">${esc(x.lang)}</span>` : ""} <span class="small muted">${esc(x.id)}</span></td>
      <td class="${cls}">${label}${note ? `<div class="small muted">${esc(note)}</div>` : ""}</td><td>${when(x.polled_at)}</td>
      <td>${num(x.received)}</td><td>${x.events}</td><td>${x.merged}</td><td>${x.noise + (x.offtopic || 0)}</td></tr>`;
  };
  view.innerHTML = `<div class="page-head"><div><h1>Источники новостей</h1>
      <p>Живой поток из публичных RSS: регуляторы, информагентства, деловые и отраслевые СМИ. Сохраняем заголовок, лид, ссылку и дату — карточка всегда ведёт на первоисточник. Автообновление — каждые ${esc(r.interval_min ?? "—")} мин, последнее — ${esc(r.last_at ? when(r.last_at) : "ещё не было")}${r.last_error ? ` (ошибка: ${esc(r.last_error)})` : ""}.</p></div></div>
    <div class="kpis">${[[active.length, `Активных фидов из ${d.items.length}`], [active.filter((x) => x.status === "ok").length, "Ответили при последнем опросе"], [d.live_events, "Событий в ленте"], [d.merged, "Повторов склеено"], [d.noise, "Ушло в шум"], ...(d.market_events ? [[d.market_events, "Рыночных событий (ЦБ, биржа)"]] : [])].map(([v, l]) => `<div class="kpi"><div class="kpi__v">${v}</div><div class="kpi__l">${l}</div></div>`).join("")}</div>
    ${groups.map(([k, list]) => `<div class="panel"><h2>${trustTag({ trust: k })} ${esc(TRUST[k][2])}</h2>
      <table class="t"><tr><th>Источник</th><th>Статус</th><th>Опрос</th><th>Пришло</th><th>В ленте</th><th>Склеено</th><th>Шум</th></tr>${list.map(row).join("")}</table></div>`).join("")}
    <div class="panel"><h2><span class="demo-tag">Демо</span> Демо-набор</h2>
      <p class="small">${d.demo_events} синтетических событий по отраслям клиентов — чтобы сценарий проверялся без интернета. В интерфейсе помечены «Демо», в счётчики живого потока не входят.</p>
      <p class="small muted" style="margin-top:8px">«Пришло» — новостей в фиде при последнем опросе; «Шум» — не про экономику (рубрика по адресу) или правила не нашли ни фактора, ни отрасли; такие события опускаются вниз ленты. Отключённые фиды не ответили при проверке (403/503/таймаут) или ждут перевода заголовков; включить — QLEAP_ENABLED_FEEDS.</p></div>`;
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
  const role = S.role;
  const hash = location.hash;
  let i = 0;
  // Быстрая оценка (правила, без LLM) уже есть — показываем её сразу, пока агент готовит полный разбор.
  const q = S.quick[eventId] || (S.feed && S.feed.items.find((x) => x.event.id === eventId));
  const quickHtml = q ? `<div class="panel qa"><div class="qa__row"><div>${impactTag(q.impact)}<div class="qa__title">${esc(q.event.title)}</div>
      <div class="small muted">${esc(q.event.source_tag || "")} · быстрая оценка до полного разбора</div></div>${scoreBadge(q.relevance)}</div>
      <p class="item__why">${esc(whyLine(q))}</p></div>` : "";
  const paint = () => {
    view.innerHTML = `<a class="back" href="#/radar">← К ленте</a>${quickHtml}<div class="working" aria-busy="true">
      <h2>Агент готовит разбор для ${esc(S.companyId)}</h2>
      <ol>${STAGES.map((s, k) => `<li class="${k < i ? "is-done" : k === i ? "is-on" : ""}">${s}</li>`).join("")}</ol>
      <p class="small muted" style="margin-top:14px">Предварительный разбор будет готов через несколько секунд; затем AI уточнит его и проверит выводы по источникам. Готовый разбор сохраняется в истории.</p></div>`;
  };
  paint();
  const timer = setInterval(() => { if (i < STAGES.length - 1) { i++; paint(); } }, 6000);
  try {
    const res = await api("/api/v2/insights", { method: "POST", body: { company_id: S.companyId, event_id: eventId, role } });
    clearInterval(timer);
    if (location.hash !== hash) {
      // пользователь ушёл на другой экран: разбор доделается в фоне
      if (res.status === "draft") BG.add(res.id, q ? q.event.title : "");
      else toast("Разбор готов", false, { href: `#/insight/${res.id}`, label: "Открыть" });
      return;
    }
    history.replaceState(null, "", `#/insight/${res.id}`);
    await renderInsight(view, res);
  } catch (e) {
    clearInterval(timer);
    throw e;
  }
}

// Факты, повторяющие заголовок, краткое содержание или друг друга, не показываем (и в ранее сохранённых разборах)
function dedupeFacts(facts, seenTexts) {
  const words = (t) => new Set((String(t || "").toLowerCase().match(/[а-яёa-z0-9]{4,}/g) || []).map((w) => w.slice(0, 6)));
  const seen = seenTexts.filter(Boolean).map(words), out = [];
  for (const f of facts || []) {
    const w = words(f.text);
    if (!w.size || seen.some((s) => [...w].filter((x) => s.has(x)).length / w.size >= 0.7)) continue;
    out.push(f); seen.push(w);
  }
  return out;
}

function claimList(items, fallbackOrigin) {
  if (!items || !items.length) return `<p class="muted small">Нет данных.</p>`;
  return `<ul class="claims">${items.map((x) => `
    <li class="claim">${(x.origin || fallbackOrigin) !== fallbackOrigin ? originTag(x.origin) : ""}
      <div><div class="claim__text">${esc(x.text)}${refs(x.evidence, x.text)}</div>
      ${x.mechanism ? `<div class="claim__sub">Механизм: ${esc(x.mechanism)}${x.horizon ? `. Горизонт: ${esc(x.horizon)}` : ""}</div>` : ""}</div></li>`).join("")}</ul>`;
}

async function renderInsight(view, d) {
  S.insight = d;
  citeReset();
  if (d.company_id !== S.companyId) companyUi && companyUi.set(d.company_id);
  const ctx = await getCtx(d.company_id).catch(() => null);
  const ev = d.event;
  const topReason = (d.relevance.reasons || []).find((r) => r.type === "factor");
  const topCons = (d.consequences.risks[0] || d.consequences.opportunities[0] || {}).text;
  const actionsNoProduct = d.actions.filter((a) => !a.product);
  const products = d.actions.filter((a) => a.product);
  const evList = Object.entries(d.evidence).filter(([, v]) => v.used);
  const facts = dedupeFacts(d.what_happened.facts, [ev.title, d.what_happened.summary]);

  view.innerHTML = `
    ${reportBar("insights", d.id)}
    ${d.status === "draft" ? `<div class="banner" id="draftBanner" role="status"><span class="spinner"></span><div><b>Предварительный разбор на правилах.</b> AI уточняет формулировки и проверяет выводы по источникам, обычно 20–40 секунд. Страница обновится сама.</div></div>` : ""}
    <section class="ins-hero">
      <div class="ins-hero__event"><span>${esc(ev.is_synthetic ? "Синтетическое событие для демонстрации" : ev.source_tag || "")}, ${fmtDate(ev.published)}</span>${ev.is_synthetic ? `<span class="demo-tag">Демо</span>` : ""}<span>Для: ${esc(d.company.id)}, ${esc(d.role_label)}</span></div>
      <h1>${esc(d.headline)}</h1>
      <div class="ins-hero__badges">
        ${impactTag(d.impact)}
        <span class="ins-hero__meta">${esc(cap(SEV[d.severity] || ""))} · Горизонт: ${esc(String(d.horizon).replace(/\s*\(.*\)\s*$/, ""))} · <span title="${esc(d.confidence.reasons.join("\n"))}">Уверенность: ${CONF[d.confidence.level].toLowerCase()}</span></span>
      </div>
      ${ev.link ? `<a class="origin-link" href="${safeUrl(ev.link)}" target="_blank" rel="noopener">Читать оригинал новости: ${esc(ev.source_tag || "источник")} ↗</a>` : `<div class="small muted" style="margin-top:10px">${ev.is_synthetic ? "Демонстрационное событие: первоисточника нет." : "Ссылка на оригинал недоступна."}</div>`}
    </section>

    <div class="ins-grid">
      <div>
        ${impactMap(d)}
        <section class="q"><div class="q__head"><span class="q__num">1</span><h2>Что произошло</h2></div>
          <p style="margin:0 0 6px">${esc(d.what_happened.summary)}</p>
          ${facts.length || d.what_happened.unknowns.length ? `<details class="fold"><summary>${facts.length ? `Подробности из статьи (${facts.length})` : "Что неизвестно"}</summary>
            ${articleNote(d)}
            ${facts.length ? claimList(facts, "fact") : ""}
            ${d.what_happened.unknowns.length ? `<div class="note">Не известно из источника: ${d.what_happened.unknowns.map(esc).join("; ")}</div>` : ""}
          </details>` : ""}
        </section>
        <section class="q"><div class="q__head"><span class="q__num">2</span><h2>Почему это важно для ${esc(d.company.id)}</h2><span class="q__src">Вывод AI по данным компании</span></div>
          ${claimList(d.why_it_matters, "ai")}
        </section>
        <section class="q"><div class="q__head"><span class="q__num">3</span><h2>Какие последствия возможны</h2><span class="q__src">Вывод AI, проверен по источникам</span></div>
          <div class="cols">
            <div><h3 class="col-title"><span class="dot dot--risk"></span>Риски</h3>${claimList(d.consequences.risks, "ai")}</div>
            <div><h3 class="col-title"><span class="dot dot--opportunity"></span>Возможности</h3>${claimList(d.consequences.opportunities, "ai")}</div>
          </div>
          ${d.scenarios.length ? `<details class="fold"><summary>Сценарии развития (${d.scenarios.length})</summary><div class="scen">${d.scenarios.map((s) => `<div><b>${esc(s.name)}</b>${esc(s.trigger || "")}${s.effect ? `<div class="muted" style="margin-top:4px">${esc(s.effect)}</div>` : ""}</div>`).join("")}</div></details>` : ""}
        </section>
        ${whatIfHtml(d, ctx)}
        <section class="q"><div class="q__head"><span class="q__num">4</span><h2>Что можно сделать</h2><span class="q__src">Рекомендации AI</span></div>
          ${actionsNoProduct.map((a, i) => `<div class="action"><div>${(a.origin || "ai") !== "ai" ? originTag(a.origin) + " " : ""}${esc(a.text)}${refs(a.evidence, a.text)}
            <div class="action__btns"><button class="btn btn--text small" type="button" data-act="${i}">${ACTIONS.find(d.company.id, a.text) ? "✓ В моих действиях" : "＋ В мои действия"}</button><button class="btn btn--text small" type="button" data-remind="${i}">📅 Напомнить</button></div></div>
            <span class="owner">${OWNER[a.owner_role] || esc(a.owner_role || "")}${a.priority === "high" ? ", в первую очередь" : ""}</span></div>`).join("") || `<p class="muted small">Нет действий.</p>`}
          ${products.map((a) => `<div class="product"><div><div class="product__label">Предложение Альфа-Банка</div><div>${esc(a.product)}</div></div><button class="btn btn--small" data-product="${esc(a.product)}">Оставить заявку</button></div>`).join("")}
          <div class="req-row"><button class="btn btn--ghost btn--small" data-req-kind="manager">Обсудить с менеджером</button><button class="btn btn--ghost btn--small" data-req-kind="callback">Заказать обратный звонок</button></div>
          <div id="evDone" class="evdone-box"></div>
          ${d.open_questions.length ? `<details class="fold"><summary>Что стоит уточнить (${d.open_questions.length})</summary><ul>${d.open_questions.map((q) => `<li>${esc(q)}</li>`).join("")}</ul></details>` : ""}
        </section>
        <section class="q"><div class="q__head"><span class="q__num">5</span><h2>Как это оценивает Альфа-Банк</h2></div>
          ${d.bank_view.items.length ? d.bank_view.items.map((b) => {
            const src = (b.evidence || []).map((id) => d.evidence[id]).find((e) => e && e.type === "bank_research");
            return `<div class="bank-quote">${esc(b.text)}${refs(b.evidence, b.text)}<div class="bank-quote__src">${src ? `${esc(src.title)}, ${esc(src.date)}${src.stale ? " — отчёт устарел" : ""}` : "Центр макроэкономического анализа"}</div></div>`;
          }).join("") : ""}
          ${d.bank_view.note ? `<div class="note note--warn">${esc(d.bank_view.note)}</div>` : ""}
        </section>
        <section class="q"><details class="fold fold--plain"><summary><b>Источники и доказательства</b> (${evList.length})</summary>
          <ul class="evidence">${evList.slice().sort((a, b) => (CITE.map[a[0]] || 999) - (CITE.map[b[0]] || 999)).map(([id, v]) => `<li><button data-ev="${esc(id)}"><span class="evidence__id">${CITE.map[id] ? `<sup class="cite cite--${refInfo(id).cls}">${CITE.map[id]}</sup> ` : ""}${esc(refInfo(id).label)}</span><span><span class="evidence__title">${esc(v.title)}</span><br><span class="evidence__meta">${v.cross_source ? `Тот же сюжет: ${esc(v.source || "")}` : evType(v)}${v.date ? `, ${esc(v.date)}` : ""}${v.stale ? ", устарел" : ""}${v.synthetic ? ", демо" : ""}</span></span></button></li>`).join("")}</ul>
          <div class="legend">Номер у утверждения — ссылка на источник: наведите, чтобы увидеть цитату, нажмите, чтобы открыть.</div>
        </details></section>

        <section class="q ask"><div class="q__head"><h2>Уточнить</h2></div>
          <div class="ask__sugg">
            ${["Объясни проще", "Что это значит для собственника?", "Какие контрагенты затронуты?", "Что банк ожидает по этой теме?", "Покажи первоисточники"].map((s) => `<button data-q="${esc(s)}">${esc(s)}</button>`).join("")}
          </div>
          <div class="ask__log" id="askLog"></div>
          <form class="ask__form" id="askForm"><input id="askInput" maxlength="500" placeholder="Задайте вопрос по этому событию" aria-label="Вопрос" /><button class="btn">Спросить</button></form>
          <div class="fb">Разбор полезен? <button data-fb="1">Да</button><button data-fb="-1">Нет</button></div>
        </section>
      </div>

      <aside class="ins-side">
        <div class="panel">
          <div class="panel__title">Уверенность в выводе</div>
          <div class="conf"><span class="conf__level">${CONF[d.confidence.level]}</span><span class="muted">${Math.round(d.confidence.score * 100)}/100</span></div>
          <div class="small muted">${d.mode === "llm" ? "Подготовлено AI, проверено критиком" : "Подготовлено аналитиком на правилах"}${d.from_snapshot ? " · сохранённый ответ модели (режим без ключа)" : ""}</div>
          <details class="fold"><summary>На чём держится оценка</summary><ul>${d.confidence.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></details>
        </div>
        <div class="panel graph">
          <div class="panel__title">Цепочка контрагентов</div>
          ${ctx ? graphSvg(ctx, d) : `<p class="muted small">Нет данных о связях.</p>`}
          <div class="small muted">Красным выделены контрагенты и компании группы, чья отрасль затронута этим событием. ${ctx ? `Источник связей: ${ctx.counterparties.graph_source === "top3" ? "топ-контрагенты из профиля" : "платёжные данные"}.` : ""}</div>
        </div>
        <div class="panel">
          <details class="fold fold--plain"><summary><b>Как агент пришёл к выводу</b></summary>
            <ol class="timeline">${traceHtml(d.trace)}</ol>
            <div class="small muted">LLM-вызовов: ${d.usage.llm_calls.length}, стоимость ${d.usage.cost_rub} ₽, время ${d.usage.elapsed_sec} с.</div>
          </details>
        </div>
        ${d.related_events.length ? `<div class="panel"><div class="panel__title">Связанные события</div>${d.related_events.map((r) => `<p style="margin:0 0 10px"><a href="#/event/${esc(r.id)}">${esc(r.title)}</a><br><span class="small muted">Общие факторы: ${r.common_factors.map((f) => esc((S.factors[f] || {}).short || f)).join(", ")} · ${esc(IMPACT[r.impact] || "")}</span></p>`).join("")}</div>` : ""}
      </aside>
    </div>`;

  const log = $("#askLog");
  const doAsk = async (q) => {
    log.insertAdjacentHTML("beforeend", `<div class="ask__q">${esc(q)}</div><div class="ask__a" id="pending">Ищу ответ в источниках…</div>`);
    try {
      const a = await api(`/api/v2/insights/${d.id}/ask`, { method: "POST", body: { question: q } });
      $("#pending").outerHTML = `<div class="ask__a">${originTag(a.origin)}<br>${esc(a.answer)}${refs(a.evidence, a.answer)}</div>`;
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
  view.querySelectorAll("[data-product]").forEach((b) => (b.onclick = () => openRequest("application", { product: b.dataset.product, insight: d })));
  view.querySelectorAll("[data-req-kind]").forEach((b) => (b.onclick = () => openRequest(b.dataset.reqKind, { insight: d })));
  view.querySelectorAll("[data-act]").forEach((b) => (b.onclick = async () => {
    const a = actionsNoProduct[+b.dataset.act];
    b.disabled = true;
    try {
      const r = await ACTIONS.add({ company_id: d.company.id, text: a.text, owner: OWNER[a.owner_role] || a.owner_role || "",
        priority: a.priority, event_id: d.event_id, insight_id: d.id });
      b.textContent = "✓ В моих действиях";
      const t = r.task;
      toast(r.duplicate ? "Это действие уже в «Моих действиях»" : `Добавлено в «Мои действия»${t.owner ? `: ${t.owner}` : ""}, до ${fmtDay(t.due)}`, false, { href: "#/actions", label: "Открыть" });
      paintEventDone(d);
    } catch (e) { b.disabled = false; toast(`Не удалось добавить: ${e.message}`, true); }
  }));
  view.querySelectorAll("[data-remind]").forEach((b) => (b.onclick = () => { const a = actionsNoProduct[+b.dataset.remind]; icsDownload(a.text, `${d.company.id}: ${d.headline}`, a.priority === "high" ? 7 : 14); }));
  ACTIONS.ensure().then(() => paintEventDone(d));
  bindWhatIf(ctx);
  if (d.status === "draft") pollInsight(view, d.id, Date.now());
}

// Пока AI уточняет черновик, раз в 3 секунды проверяем готовность и подменяем разбор без потери позиции прокрутки.
function pollInsight(view, id, since) {
  BG.add(id, (S.insight && S.insight.headline) || "");
}

function reportBar(kind, id) {
  return `<div class="report-bar">
    <a class="back" href="#/radar">← К ленте</a>
    <span class="report-bar__sp"></span>
    <a class="btn btn--ghost btn--small" href="#/history">История</a>
    <a class="btn btn--small" href="/api/v2/${kind}/${encodeURIComponent(id)}/pdf" download>Скачать PDF</a>
  </div>`;
}

function articleNote(d) {
  const a = d.article || {};
  const link = "";  // ссылка на оригинал уже есть в шапке разбора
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
  const W = 320, H = 266, cx = 160, cy = 105;
  const nodes = [];
  const place = (arr, x, rel) => arr.forEach((n, i) => nodes.push({ ...n, x, y: 30 + (i + 0.5) * (150 / Math.max(arr.length, 1)), rel }));
  place(sup, 46, "Поставщик");
  place(cus, W - 46, "Покупатель");
  grp.forEach((n, i) => nodes.push({ ...n, x: cx - 70 + i * 70, y: 215, rel: "Группа" }));
  const line = (n) => `<line x1="${cx}" y1="${cy}" x2="${n.x}" y2="${n.y}" stroke="${hits.has(n.id) ? "var(--risk)" : "var(--line)"}" stroke-width="${hits.has(n.id) ? 2.5 : 1.5}" />`;
  const node = (n) => `<g><title>${esc(n.rel)} ${esc(n.id)}: ${esc(n.okved || "нет данных")}</title>
    <circle cx="${n.x}" cy="${n.y}" r="17" fill="${hits.has(n.id) ? "var(--risk-wash)" : "var(--bg)"}" stroke="${hits.has(n.id) ? "var(--risk)" : "var(--line)"}" stroke-width="1.5"/>
    <text x="${n.x}" y="${n.y + 4}" text-anchor="middle" font-size="9.5" fill="var(--ink-2)">${esc(n.id.replace("U_", ""))}</text>
    <text x="${n.x}" y="${n.y + 30}" text-anchor="middle" font-size="9" fill="var(--ink-3)">${esc(short(n.section_name || "нет данных", 14))}</text></g>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Граф контрагентов компании">
    <text x="46" y="14" text-anchor="middle" font-size="10" fill="var(--ink-3)">поставщики</text>
    <text x="${W - 46}" y="14" text-anchor="middle" font-size="10" fill="var(--ink-3)">покупатели</text>
    ${nodes.map(line).join("")}
    <circle cx="${cx}" cy="${cy}" r="30" fill="var(--inv)"/>
    <text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${esc(ctx.company.id)}</text>
    ${nodes.map(node).join("")}
    ${grp.length ? `<text x="${cx}" y="262" text-anchor="middle" font-size="9" fill="var(--ink-3)">компании вашей группы</text>` : ""}
  </svg>`;
}

// ---------------------------------------------------------------- evidence drawer
async function openEvidence(id, claim = "") {
  const v = S.insight && S.insight.evidence[id];
  if (!v) return;
  const hi = (text) => {
    const t = String(text || "");
    const b = claim ? bestSentence(t, claim) : "";
    const k = b ? t.indexOf(b) : -1;
    return k < 0 ? esc(t) : `${esc(t.slice(0, k))}<mark>${esc(b)}</mark>${esc(t.slice(k + b.length))}`;
  };
  let body = `<div class="small muted">${esc(id)} · ${evType(v)}${v.date ? ", " + esc(v.date) : ""}</div><h2 id="drawerTitle">${esc(v.title)}</h2>`;
  if (v.stale) body += `<div class="note note--warn">Отчёт опубликован давно — используйте вывод с осторожностью.</div>`;
  if (v.synthetic) body += `<div class="note">Синтетическое демо-событие, не реальная новость.</div>`;
  if (v.type === "bank_research") {
    if (v.view_quotes && v.view_quotes.length) body += `<p><b>Позиция банка в фрагменте:</b></p>${v.view_quotes.map((q) => `<div class="bank-quote">${esc(q)}</div>`).join("")}`;
    body += `<div class="drawer__text">${hi(v.text)}</div><p class="small muted">Фрагмент отчёта Центра макроэкономического анализа Альфа-Банка (OCR).</p>`;
  } else {
    body += `<div class="drawer__text">${hi(v.text)}</div>`;
  }
  if (v.field || v.fields) body += `<p class="small muted">Поля данных: ${esc(v.field || (v.fields || []).join(", "))}</p>`;
  if (v.link) body += `<p><a class="btn btn--ghost" href="${safeUrl(v.link)}" target="_blank" rel="noopener">Открыть первоисточник</a></p>`;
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

async function renderQuality(view) {
  view.innerHTML = skeleton(2, "skeleton-row--l");
  const [m, tools, audit, reports, prov] = await Promise.all([api("/api/v2/metrics"), api("/api/v2/agent/tools"), api("/api/v2/agent/audit?limit=25"), api("/api/v2/research/reports"), api("/api/v2/model/provenance").catch(() => null)]);
  const pct = (v) => (v == null ? "—" : Math.round(v * 100) + "%");
  const k = (v, l, h) => `<div class="kpi"><div class="kpi__v">${v}</div><div class="kpi__l">${l}</div>${h ? `<div class="kpi__h">${h}</div>` : ""}</div>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Качество и бюджет</h1><p>Бюджет моделей, метрики контента, персонализации и AI-компонентов, обратная связь пользователей, инструменты агента и журнал обращений.</p></div></div>
    ${budgetHtml(S.status && S.status.llm, m)}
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

window.closeDrawer = closeDrawer;
document.addEventListener("DOMContentLoaded", init);
