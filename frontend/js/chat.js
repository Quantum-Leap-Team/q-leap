/* Чат с AI-ассистентом: окно в углу и страница #/chat. */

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
    track("ask");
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
