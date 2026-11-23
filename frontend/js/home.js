/* Главная и сводка за период. */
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
      <aside class="widgets">${gaugeHtml(feed.risk)}${moneyWidget(items, ctx)}<div id="benchBox"></div>${globeWidget(items, ctx)}<div id="calBox"></div><div id="storiesBox">${storiesHtml(null)}</div></aside>
    </div>`;
  bindGoCat(view);
  $("#homeBrief").onclick = () => { S.autoBrief = true; location.hash = "#/radar"; };
  view.querySelectorAll("[data-setperiod]").forEach((b) => (b.onclick = () => {
    S.period = b.dataset.setperiod; store.set("qleap.period", S.period); S.feed = null; renderHome(view);
  }));
  fillStories(ctx);
  drawGlobe($("#globeCanvas"), GEO.fromItems(items, ctx));
  calendarWidget().then((h) => { const b = $("#calBox"); if (b) b.innerHTML = h; });
  benchmarkWidget().then((h) => {
    const b = $("#benchBox");
    if (!b) return;
    b.innerHTML = h;
    b.querySelectorAll("[data-bench-prod]").forEach((btn) => (btn.onclick = () => openRequest("application", { product: btn.dataset.benchProd })));
  });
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

