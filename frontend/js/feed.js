/* Бизнес-радар: лента событий, сохранённые и скрытые, карточки. */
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
	["Собственник", (ctx.features || []).some(f => f.key === "key_owner") ? "банк располагает достоверными даннми" : "данные отсутствуют"],
  ];
  const lastAt = S.status && S.status.news_refresh && S.status.news_refresh.last_at;
  const nBy = (imp) => count((x) => (imp === "risk" ? x.impact === "risk" || x.impact === "mixed" : x.impact === imp));
  const categories = [["all", "Все", all.length], ["risk", "Риски", nBy("risk")], ["opportunity", "Возможности", nBy("opportunity")],
    ["watch", "Под наблюдением", nBy("watch")], ...(S.seenPrev && nNew ? [["new", "Новое", nNew]] : []), ["saved", "Избранное", nSaved]];
  if (!categories.some(([k]) => k === S.filter)) S.filter = "all";
  const lead = all[0];
  const asOf = S.status && S.status.news_as_of;  // нет свежих новостей: периоды отсчитываются от последней новости архива
  view.innerHTML = `
    ${asOf ? `<div class="note" role="status">Нет связи с источниками новостей — показан собранный архив на ${esc(fmtDate(asOf))}. Периоды «час / сутки / неделя / месяц» отсчитываются от этой даты.</div>` : ""}
    <div class="actions">
      <button class="act act--primary" id="briefBtn" type="button">${ico("brief")}${briefBtnText()}</button>
      <button class="act" id="ownToggle" type="button" aria-expanded="${S.ownOpen}">${ico("check")}Проверить свою новость</button>
      <button class="act" id="scenarioBtn" type="button">${ico("chart")}Сценарий для эксперта</button>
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
        track("hide", { event_id: x.event.id });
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
  $("#scenarioBtn").onclick = () => SCENARIO.open();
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

// Оценка модели (agent/triage.py): уровень важности и опоры — фрагмент новости и факт о компании
const MODEL_LEVEL = { high: "высокая", medium: "средняя", low: "низкая" };
function modelChip(x) {
  const m = x.model_importance;
  if (!m) return "";
  const why = `${m.reason}\n\nНовость: «${m.evidence[0].quote}»\nКомпания: ${m.evidence[1].quote}`;
  return `<span class="chip chip--model chip--${esc(m.level)}" title="${esc(why)}">Модель: важность ${MODEL_LEVEL[m.level]}</span>`;
}
function modelBlock(x) {
  const m = x.model_importance, t = x.event.triage;
  if (t && !t.business_relevant) return `<div class="preview__block"><div class="preview__label">Проверка моделью</div><p>Новость не про бизнес${t.evidence[0] ? `: «${esc(short(t.evidence[0], 160))}»` : ""}</p></div>`;
  if (!m) return "";
  return `<div class="preview__block"><div class="preview__label">Важность по оценке модели — ${MODEL_LEVEL[m.level]}</div><p>${esc(m.reason)}</p>
    <p class="small muted">Новость: «${esc(short(m.evidence[0].quote, 200))}»<br>Компания: ${esc(short(m.evidence[1].quote, 200))}</p></div>`;
}
function feedItem(x) {
  const ev = x.event;
  const cls = ["risk", "opportunity", "mixed"].includes(x.impact) ? x.impact : "watch";
  const also = (ev.also_reported_by || []).length;
  const alsoTitle = also ? ` title="Тот же сюжет: ${esc([...new Set(ev.also_reported_by.map((a) => a.source_tag))].join(", "))}"` : "";
  const chips = modelChip(x) + (ev.factors || []).slice(0, 3).map((f) => `<span class="chip"${f.by_model ? ' title="Тема определена моделью"' : ""}>${esc(f.label)}</span>`).join("");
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
    ${modelBlock(x)}
    ${sum ? `<div class="preview__block"><div class="preview__label">Суть</div><p>${esc(short(sum, 460))}</p></div>` : ""}
    ${(ev.factors || []).length ? `<div class="chips">${ev.factors.slice(0, 5).map((f) => `<span class="chip">${esc(f.label)}</span>`).join("")}</div>` : ""}
    <div class="preview__actions"><a class="btn" href="#/event/${esc(ev.id)}">Полный разбор</a>
      <button class="btn btn--ghost" data-save="${esc(ev.id)}">${saved ? "★ В избранном" : "☆ В избранное"}</button></div>`;
}

