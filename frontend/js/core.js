/* Альфа-Бизнес · Бизнес-радар — SPA без сборки (vanilla JS). Файлы подключаются по порядку в index.html и делят общую область видимости.
   core: состояние S, утилиты, вызов API, уведомления, иконки, тема. */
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
  histQ: "",
  histKind: "all",
  histImpact: "all",
  histMode: "all",
  histDays: "",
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

// Журнал использования для продуктовых метрик (docs/METRICS.md): тип события, страница, компания, позиция в ленте.
// Без текста; ошибки не мешают работе.
function track(kind, extra = {}) {
  if (!store.get("qleap.token")) return;
  api("/api/v2/track", { method: "POST", body: { kind, company_id: S.companyId || undefined, ...extra }, keepalive: true }).catch(() => {});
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
  const on = $("#notifOn"); if (on) on.onclick = async () => { const r = await Notification.requestPermission(); if (r === "granted") track("notify_on"); toast(r === "granted" ? "Уведомления в браузере включены" : "Браузер не разрешил уведомления"); openNotes(); };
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
