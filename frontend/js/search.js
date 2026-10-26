/* Поиск и вопросы, история отчётов. */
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

