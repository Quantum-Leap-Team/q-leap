/* Разбор события: этапы агента, блоки, трасса, граф, панель доказательств. */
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
    <div class="report-bar"><a class="back" href="#/radar">← К ленте</a></div>
    ${d.status === "draft" ? `<div class="banner" id="draftBanner" role="status"><span class="spinner"></span><div><b>Предварительный разбор на правилах.</b> AI уточняет формулировки и проверяет выводы по источникам, обычно 20–40 секунд. Страница обновится сама.</div></div>` : ""}
    <section class="ins-hero">
      <div class="ins-hero__event"><span>${esc(ev.is_synthetic ? "Синтетическое событие для демонстрации" : ev.source_tag || "")}, ${fmtDate(ev.published)}</span>${ev.is_synthetic ? `<span class="demo-tag">Демо</span>` : ""}<span>Для: ${esc(d.company.id)}, ${esc(d.role_label)}</span></div>
      <h1>${esc(d.headline)}</h1>
      <div class="ins-hero__badges">
        ${impactTag(d.impact)}
        <span class="ins-hero__meta">${esc(cap(SEV[d.severity] || ""))} · Горизонт: ${esc(String(d.horizon).replace(/\s*\(.*\)\s*$/, ""))} · <span title="${esc(d.confidence.reasons.join("\n"))}">Уверенность: ${CONF[d.confidence.level].toLowerCase()}</span></span>
      </div>
      ${ev.link ? `<a class="origin-link" href="${safeUrl(ev.link)}" target="_blank" rel="noopener">Читать оригинал новости: ${esc(ev.source_tag || "источник")} ↗</a>` : `<div class="small muted" style="margin-top:10px">${ev.is_synthetic ? "Демонстрационное событие: первоисточника нет." : "Ссылка на оригинал недоступна."}</div>`}
      <div class="ins-hero__actions">
        <a class="btn" href="/api/v2/insights/${encodeURIComponent(d.id)}/pdf" download>${ico("pdf")}Скачать PDF</a>
        <a class="btn btn--ghost" href="#/history">История отчётов</a>
      </div>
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
          ${(d.historical_precedents || []).length ? `<details class="fold hist-prec"><summary>Исторический ориентир из архива ЦМИ (${d.historical_precedents.length})</summary>
            <div class="hist-prec__list">${d.historical_precedents.map((hp) => `<div class="hist-prec__item">
              <div class="hist-prec__top"><b>${esc(hp.title)}</b><span class="small muted">${esc(hp.date || "")}${hp.stale ? " · архив" : ""}</span></div>
              <p>${esc(hp.excerpt)}</p>
              ${(hp.factors || []).length ? `<div class="hist-prec__tags">${hp.factors.map((f) => `<span class="chip">${esc(f)}</span>`).join("")}</div>` : ""}
            </div>`).join("")}</div>
          </details>` : ""}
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
          <div class="small muted">${d.mode === "llm" ? "Подготовлено AI, проверено критиком" : "Подготовлено аналитиком на правилах"}</div>
          <details class="fold"><summary>На чём держится оценка</summary><ul>${d.confidence.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></details>
        </div>
        <div class="panel graph">
          <div class="panel__title">Цепочка контрагентов</div>
          ${ctx ? graphSvg(ctx, d) : `<p class="muted small">Нет данных о связях.</p>`}
          <div class="small muted">Красным выделены контрагенты и компании группы, чья отрасль затронута этим событием. Нажмите на узел, чтобы открыть карточку уязвимости. ${ctx ? `Источник связей: ${ctx.counterparties.graph_source === "top3" ? "топ-контрагенты из профиля" : "платёжные данные"}.` : ""}</div>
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
  view.querySelectorAll("[data-remind]").forEach((b) => (b.onclick = async () => {
    const a = actionsNoProduct[+b.dataset.remind];
    b.disabled = true;
    try {
      await addSiteReminder({ company_id: d.company.id, title: a.text, due: plusDays(a.priority === "high" ? 7 : 14),
        note: short(d.headline || "", 180), event_id: d.event_id, insight_id: d.id, priority: a.priority || "" });
      b.textContent = "✓ В календаре";
    } catch (e) { b.disabled = false; toast(`Не удалось добавить: ${e.message}`, true); }
  }));
  ACTIONS.ensure().then(() => paintEventDone(d));
  bindWhatIf(ctx, d);
  view.querySelectorAll(".cp-node[data-cp]").forEach((el) => {
    const open = () => openCounterparty(d.company.id, el.dataset.cp, d);
    el.onclick = open;
    el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
  });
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
  const node = (n) => `<g class="cp-node" data-cp="${esc(n.id)}" tabindex="0" role="button" aria-label="${esc(n.rel)} ${esc(n.id)}"><title>${esc(n.rel)} ${esc(n.id)}: ${esc(n.okved || "нет данных")} — нажмите для карточки уязвимости</title>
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

// Карточка уязвимости контрагента (Prewave / Resilinc / СПАРК style)
async function openCounterparty(companyId, cpId, insight) {
  openDrawer(`<div class="small muted">Карточка контрагента</div><h2 id="drawerTitle">${esc(cpId)}</h2>${skeleton(3)}`);
  let cp;
  try {
    cp = await api(`/api/v2/companies/${encodeURIComponent(companyId)}/counterparty/${encodeURIComponent(cpId)}?period=${S.period}&demo=${S.demo}`);
  } catch (e) {
    $("#drawerBody").innerHTML = errorState(`Не удалось загрузить данные контрагента: ${e.message}`);
    return;
  }
  const concMap = { high: ["Высокая концентрация", "risk"], medium: ["Заметная доля", "mixed"], normal: ["Диверсифицировано", "opportunity"] };
  const [concLabel, concCls] = concMap[cp.concentration] || concMap.normal;
  const taskText = `Проверить устойчивость контрагента ${cp.id} (${cp.relation}, ${short(cp.section_name, 40)}) и согласовать резервные условия расчётов`;
  openDrawer(`
    <div class="small muted">Цепочка контрагентов · ${esc(cp.relation)}</div>
    <h2 id="drawerTitle">${esc(cp.id)}</h2>
    <div class="cp-badges">
      <span class="tag tag--${concCls}">${esc(concLabel)}${cp.share_pct != null ? ` · ${cp.share_pct}% платежей` : ""}</span>
      <span class="chip">${esc(cp.section_name)}</span>
    </div>
    <ul class="facts-list facts-list--one" style="margin:12px 0">
      <li><span class="k">Отрасль (ОКВЭД)</span><span>${esc(cp.okved_code ? `${cp.okved_code} ` : "")}${esc(cp.okved)}</span></li>
      <li><span class="k">Роль в цепочке</span><span>${esc(cp.relation)}</span></li>
      ${cp.share_pct != null ? `<li><span class="k">Доля в обороте</span><span>${cp.share_pct}% расчётов</span></li>` : ""}
    </ul>
    ${(cp.exposed_factors || []).length ? `<div class="panel__title">Ключевые факторы уязвимости</div>
      <div class="cp-factors">${cp.exposed_factors.map((f) => `<span class="chip" title="${esc(f.label)}">${esc(f.short)}</span>`).join("")}</div>` : ""}
    <div class="panel__title" style="margin-top:14px">Актуальные события по отрасли (${(cp.recent_events || []).length})</div>
    ${(cp.recent_events || []).length ? `<ul class="cp-events">${cp.recent_events.map((e) => `<li>
      <a href="#/event/${esc(e.id)}" data-cp-close>${esc(short(e.title, 110))}</a>
      <div class="small muted">${esc(e.source_tag || "")} · ${fmtDate(e.published)}${(e.common_factors || []).length ? ` · ${e.common_factors.map(esc).join(", ")}` : ""}</div>
    </li>`).join("")}</ul>` : `<p class="small muted">Значимых событий по отрасли контрагента за период не найдено.</p>`}
    <div class="req-btns" style="margin-top:16px">
      <button class="btn btn--small" id="cpAddTask" type="button">＋ В мои действия</button>
      <button class="btn btn--ghost btn--small" id="cpAskBank" type="button">Обсудить факторинг / гарантию</button>
    </div>`);
  $("#drawerBody").querySelectorAll("[data-cp-close]").forEach((a) => (a.onclick = () => closeDrawer()));
  $("#cpAddTask").onclick = async () => {
    const b = $("#cpAddTask"); b.disabled = true;
    try {
      const r = await ACTIONS.add({ company_id: companyId, text: taskText, owner: "Казначейство", priority: cp.concentration === "high" ? "high" : "medium", event_id: insight ? insight.event_id : null, insight_id: insight ? insight.id : null });
      b.textContent = "✓ В моих действиях";
      toast(r.duplicate ? "Задача уже в «Моих действиях»" : "Задача по контрагенту добавлена", false, { href: "#/actions", label: "Открыть" });
      if (insight) paintEventDone(insight);
    } catch (e) { b.disabled = false; toast(e.message, true); }
  };
  $("#cpAskBank").onclick = () => openRequest("application", { product: cp.relation === "покупатель" ? "Факторинг / страхование дебиторки" : "Банковская гарантия / аккредитив", insight: insight || null });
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

