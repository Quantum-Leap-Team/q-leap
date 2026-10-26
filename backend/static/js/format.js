/* Фоновые отчёты, форматирование, сноски-цитаты, состояния загрузки и ошибок. */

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

