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
  const mine = S.me.companies;
  const mineIds = new Set(mine.map((c) => c.id));
  if (S.histCompany && !mineIds.has(S.histCompany)) S.histCompany = "";
  const when = (iso) => (iso ? new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
  const modeTag = (m) => (m === "llm" ? `<span class="hist__mode hist__mode--ai">AI</span>` : m === "deterministic" ? `<span class="hist__mode">Правила</span>` : "");
  const hasFilters = () => !!(S.histCompany || (S.histQ || "").trim() || (S.histKind && S.histKind !== "all") || (S.histImpact && S.histImpact !== "all") || (S.histMode && S.histMode !== "all") || S.histDays);

  view.innerHTML = `
    <div class="page-head"><div><h1>История отчётов</h1>
      <p>Разборы новостей и сводки за период сохраняются автоматически. Любой отчёт можно открыть и скачать в PDF.</p></div></div>
    <div class="filters hist-filters" id="histCompanies" role="group" aria-label="Компания">
      <button class="filter ${S.histCompany ? "" : "is-on"}" type="button" data-hc="">Все мои компании · ${mine.length}</button>${mine.map((c) => `<button class="filter ${S.histCompany === c.id ? "is-on" : ""}" type="button" data-hc="${esc(c.id)}" title="${esc(c.okved || "")}">${esc(c.demo_label || c.id)}</button>`).join("")}
    </div>
    <div class="panel hist-bar">
      <div class="hist-bar__top">
        <div class="hist-search">
          <input class="alfa-input" id="histSearch" type="search" placeholder="Поиск по заголовку, новости, источнику, компании, роли…" aria-label="Поиск по истории отчётов" value="${esc(S.histQ || "")}" />
        </div>
        <div class="seg hist-tabs" id="histTabs" role="tablist" aria-label="Тип отчёта">
          <button class="seg__btn ${(S.histKind || "all") === "all" ? "is-on" : ""}" type="button" role="tab" data-hk="all">Все <span class="hist-cnt" data-cnt="all"></span></button>
          <button class="seg__btn ${S.histKind === "insight" ? "is-on" : ""}" type="button" role="tab" data-hk="insight">Разборы <span class="hist-cnt" data-cnt="insight"></span></button>
          <button class="seg__btn ${S.histKind === "brief" ? "is-on" : ""}" type="button" role="tab" data-hk="brief">Сводки <span class="hist-cnt" data-cnt="brief"></span></button>
        </div>
      </div>
      <div class="hist-bar__filters">
        <select class="alfa-input hist-select" id="histImpact" aria-label="Фильтр по влиянию">
          <option value="all"${(S.histImpact || "all") === "all" ? " selected" : ""}>Любое влияние</option>
          <option value="risk"${S.histImpact === "risk" ? " selected" : ""}>Риски</option>
          <option value="opportunity"${S.histImpact === "opportunity" ? " selected" : ""}>Возможности</option>
          <option value="watch"${S.histImpact === "watch" ? " selected" : ""}>Под наблюдением</option>
        </select>
        <select class="alfa-input hist-select" id="histMode" aria-label="Фильтр по режиму">
          <option value="all"${(S.histMode || "all") === "all" ? " selected" : ""}>Любой режим</option>
          <option value="llm"${S.histMode === "llm" ? " selected" : ""}>AI (LLM)</option>
          <option value="deterministic"${S.histMode === "deterministic" ? " selected" : ""}>По правилам</option>
        </select>
        <select class="alfa-input hist-select" id="histDays" aria-label="Фильтр по периоду">
          <option value=""${!S.histDays ? " selected" : ""}>За всё время</option>
          <option value="7"${S.histDays === "7" ? " selected" : ""}>За 7 дней</option>
          <option value="30"${S.histDays === "30" ? " selected" : ""}>За 30 дней</option>
        </select>
        <button class="btn btn--ghost btn--small" id="histReset" type="button" ${hasFilters() ? "" : "hidden"}>Сбросить</button>
      </div>
    </div>
    <div class="hist-meta small muted" id="histMeta"></div>
    <div class="hist" id="histResults">${skeleton(4)}</div>`;

  let reqSeq = 0;
  const syncControls = () => {
    view.querySelectorAll("#histCompanies [data-hc]").forEach((b) => b.classList.toggle("is-on", b.dataset.hc === (S.histCompany || "")));
    view.querySelectorAll("#histTabs [data-hk]").forEach((b) => {
      const on = b.dataset.hk === (S.histKind || "all");
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-selected", String(on));
    });
    const imp = $("#histImpact"); if (imp) imp.value = S.histImpact || "all";
    const mod = $("#histMode"); if (mod) mod.value = S.histMode || "all";
    const day = $("#histDays"); if (day) day.value = S.histDays || "";
    const rst = $("#histReset"); if (rst) rst.hidden = !hasFilters();
  };

  const resetAll = () => {
    S.histCompany = ""; S.histQ = ""; S.histKind = "all"; S.histImpact = "all"; S.histMode = "all"; S.histDays = "";
    const inp = $("#histSearch"); if (inp) inp.value = "";
    syncControls();
    load();
  };

  const load = async () => {
    const seq = ++reqSeq;
    const out = $("#histResults");
    const meta = $("#histMeta");
    if (!out) return;
    const params = new URLSearchParams({ limit: "150" });
    if (S.histCompany) params.set("company_id", S.histCompany);
    const q = (S.histQ || "").trim();
    if (q) params.set("q", q);
    if (S.histKind && S.histKind !== "all") params.set("kind", S.histKind);
    if (S.histImpact && S.histImpact !== "all") params.set("impact", S.histImpact);
    if (S.histMode && S.histMode !== "all") params.set("mode", S.histMode);
    if (S.histDays) params.set("days", S.histDays);

    try {
      const h = await api(`/api/v2/history?${params.toString()}`);
      if (seq !== reqSeq || !$("#histResults")) return;
      // и в демо-режиме «все компании базы» — только компании пользователя
      const rawLen = h.items.length;
      const items = h.items.filter((x) => mineIds.has(x.company_id));
      const trimmed = items.length !== rawLen;
      const counts = trimmed ? null : (h.counts || null);
      view.querySelectorAll("#histTabs [data-cnt]").forEach((el) => {
        const k = el.dataset.cnt;
        el.textContent = counts && counts[k] != null ? `· ${counts[k]}` : "";
      });
      const totalAll = trimmed ? items.length : (h.total_all ?? items.length);
      if (meta) {
        meta.textContent = hasFilters()
          ? `Найдено: ${items.length}${totalAll ? ` из ${totalAll}` : ""}`
          : items.length ? `Всего отчётов: ${items.length}` : "";
      }
      const hi = (t) => (q ? hiTerms(t, q) : esc(t));
      if (!items.length) {
        if (hasFilters() && totalAll > 0) {
          out.innerHTML = emptyState("По фильтрам ничего не найдено", "Попробуйте изменить поисковый запрос или сбросить фильтры.", `<button class="btn btn--ghost" type="button" id="histEmptyReset">Сбросить фильтры</button>`);
          const b = $("#histEmptyReset"); if (b) b.onclick = resetAll;
        } else {
          out.innerHTML = emptyState("Пока пусто", "Откройте разбор новости или соберите сводку за период в Бизнес-радаре: отчёты появятся здесь.", `<a class="btn" href="#/radar">Перейти в радар</a>`);
        }
        return;
      }
      out.innerHTML = items.map((x) => `
        <a class="panel hist__item" href="#/${x.type === "brief" ? "brief" : "insight"}/${esc(x.id)}">
          <div class="hist__row">
            <span class="hist__type hist__type--${x.type}">${x.type === "brief" ? `Сводка: ${esc((x.period_label || "").toLowerCase())}` : "Разбор новости"}</span>
            ${x.impact ? impactTag(x.impact) : ""}
            ${modeTag(x.mode)}
            <span class="small muted">${hi(x.company_id)}${x.role_label ? ` · ${hi(x.role_label)}` : ""} · ${esc(when(x.created_at))}</span>
          </div>
          <div class="hist__title">${hi(x.title || x.event_title || "")}</div>
          <div class="small muted">${x.type === "brief" ? `Событий в сводке: ${x.events}` : `${hi(x.source_tag || "")}${x.event_title ? `: ${hi(short(x.event_title, 110))}` : ""}`}</div>
        </a>`).join("");
    } catch (e) {
      if (seq !== reqSeq || !$("#histResults")) return;
      out.innerHTML = errorState(e.message);
      const r = out.querySelector("[data-retry]"); if (r) r.onclick = load;
    }
  };

  view.querySelectorAll("#histCompanies [data-hc]").forEach((b) => (b.onclick = () => {
    S.histCompany = b.dataset.hc; syncControls(); load();
  }));
  view.querySelectorAll("#histTabs [data-hk]").forEach((b) => (b.onclick = () => {
    S.histKind = b.dataset.hk; syncControls(); load();
  }));
  let searchTimer;
  $("#histSearch").oninput = (e) => {
    S.histQ = e.target.value;
    const rst = $("#histReset"); if (rst) rst.hidden = !hasFilters();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(load, 220);
  };
  $("#histImpact").onchange = (e) => { S.histImpact = e.target.value; syncControls(); load(); };
  $("#histMode").onchange = (e) => { S.histMode = e.target.value; syncControls(); load(); };
  $("#histDays").onchange = (e) => { S.histDays = e.target.value; syncControls(); load(); };
  $("#histReset").onclick = resetAll;
  load();
}

async function renderBriefPage(view, id) {
  const d = await api(`/api/v2/briefs/${encodeURIComponent(id)}`);
  if (d.company_id !== S.companyId) companyUi && companyUi.set(d.company_id);
  view.innerHTML = `${reportBar("briefs", d.id)}<div id="briefBox"></div>`;
  renderBrief(d);
  if (d.status === "draft") setTimeout(() => { if (location.hash === `#/brief/${id}`) route(); }, 4000);
}

