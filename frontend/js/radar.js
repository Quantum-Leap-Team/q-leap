/* Виджеты радара, позиция банка, строка компаний, «Все мои компании». */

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
// Сводная лента и Матрица рисков холдинга (AlphaSense Generative Grid / Hebbia Matrix style).
async function loadPfMatrix() {
  const key = `${S.period}:${S.demo}`;
  if (S.pfMatrix && S.pfMatrix.key === key) return S.pfMatrix.data;
  const data = await api(`/api/v2/portfolio/matrix?period=${S.period}&demo=${S.demo}`);
  S.pfMatrix = { key, data };
  return data;
}

function renderMatrixHtml(m, mode) {
  const comps = m.companies || [];
  if (!comps.length) return emptyState("Нет компаний в портфеле", "Добавьте компании или переключите период.");
  const fmtRub = (v) => (v && v > 0 ? `−${Number(v).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млн ₽` : "");
  if (mode === "factors") {
    const facs = m.factors || [];
    if (!facs.length) return emptyState("Нет активных факторов за период", "Выберите более широкий период.");
    return `<div class="hx-wrap"><table class="hx-matrix">
      <thead><tr><th class="hx-sticky">Компания</th>${facs.map((f) => `<th title="${esc(f.label)}">${esc(f.short)}${f.total_at_risk_rub_m ? `<small>до ${fmtRub(f.total_at_risk_rub_m)}</small>` : ""}</th>`).join("")}<th>Под риском</th></tr></thead>
      <tbody>${comps.map((c) => {
        const row = (m.factor_cells || {})[c.id] || {};
        return `<tr>
          <td class="hx-sticky"><button class="hx-co" type="button" data-go="${esc(c.id)}"><span class="dot dot--${esc(c.risk_level)}"></span><span><b>${esc(short(c.label, 28))}</b><small>${esc(c.id)} · ${esc(c.revenue_fmt)}</small></span></button></td>
          ${facs.map((f) => {
            const cell = row[f.factor] || { impact: "none", total_events: 0 };
            const active = cell.total_events > 0;
            const cls = active ? `hx-cell--${cell.impact}` : "hx-cell--none";
            return `<td><button class="hx-cell ${cls}" type="button" data-go="${esc(c.id)}" ${cell.top_event_id ? `data-ev="${esc(cell.top_event_id)}"` : ""} title="${esc(c.label)} × ${esc(f.label)}: событий ${cell.total_events}, риск ${cell.risk_events || 0}${cell.est_rub_m ? `, оценка до ${fmtRub(cell.est_rub_m)}` : ""}">
              ${active ? `<b>${cell.max_relevance}</b><small>${cell.est_rub_m ? fmtRub(cell.est_rub_m) : `${cell.total_events} соб.`}</small>` : `<span class="muted">—</span>`}
            </button></td>`;
          }).join("")}
          <td class="hx-total">${c.total_at_risk_rub_m ? `<b>${fmtRub(c.total_at_risk_rub_m)}</b>` : `<span class="muted">0 ₽</span>`}</td>
        </tr>`;
      }).join("")}</tbody></table></div>
      <div class="hx-foot small muted">Оценка «под риском» — годовой стресс-эффект по чувствительности факторов к выручке и продуктам компании; нажмите на любую ячейку для перехода к разбору.</div>`;
  }
  const evs = m.events || [];
  if (!evs.length) return emptyState("Нет событий для матрицы", "Выберите более широкий период.");
  return `<div class="hx-wrap"><table class="hx-matrix hx-matrix--events">
    <thead><tr><th class="hx-sticky">Компания</th>${evs.map((e) => `<th title="${esc(e.title)}">${esc(short(e.title, 34))}<small>${esc(e.source_tag || "")} · ${e.strong} комп.</small></th>`).join("")}</tr></thead>
    <tbody>${comps.map((c) => {
      const row = (m.event_cells || {})[c.id] || {};
      return `<tr>
        <td class="hx-sticky"><button class="hx-co" type="button" data-go="${esc(c.id)}"><span class="dot dot--${esc(c.risk_level)}"></span><span><b>${esc(short(c.label, 28))}</b><small>${esc(c.id)}</small></span></button></td>
        ${evs.map((e) => {
          const cell = row[e.id];
          if (!cell) return `<td><span class="hx-cell hx-cell--none muted">—</span></td>`;
          return `<td><button class="hx-cell hx-cell--${esc(cell.impact)}" type="button" data-go="${esc(c.id)}" data-ev="${esc(e.id)}" title="${esc(cell.why || e.title)}">
            <b>${cell.relevance}</b><small>${cell.est_rub_m ? fmtRub(cell.est_rub_m) : esc(IMPACT[cell.impact] || "")}</small>
          </button></td>`;
        }).join("")}
      </tr>`;
    }).join("")}</tbody></table></div>
    <div class="hx-foot small muted">Нажмите на ячейку, чтобы открыть AI-разбор этого события для выбранной компании холдинга.</div>`;
}

async function renderPortfolio(view) {
  if (S.period === "all") S.period = "week";
  paintStrip("all");
  view.innerHTML = skeleton(1, "skeleton-row--l") + skeleton(4);
  const pfMode = S.pfView || "factors";
  const [d, matrix] = await Promise.all([loadPf(), loadPfMatrix().catch(() => null)]);
  const filt = S.pfFilter || "all";
  const items = d.items.filter((x) => filt === "all" || (filt === "multi" ? x.strong >= 2 : isRisk(x)));
  const lead = d.items.find((x) => x.strong >= 2) || d.items[0];
  const totalRisks = d.items.filter(isRisk).length;
  const totalAtRisk = matrix ? (matrix.companies || []).reduce((acc, c) => acc + (c.total_at_risk_rub_m || 0), 0) : 0;
  const goCompany = (id, ev) => { companyUi.set(id); location.hash = ev ? `#/event/${ev}` : "#/radar"; };
  view.innerHTML = `
    <section class="hero">
      <div class="hero__card">
        <div class="hero__kicker">Все мои компании · ${esc(S.me.user.short)} · за ${esc(PERIOD_GEN[S.period])}</div>
        <div class="hero__big">${d.total} ${plural(d.total, "событие", "события", "событий")}</div>
        <div class="hero__sub">по ${d.companies.length} компаниям · ${d.multi} ${plural(d.multi, "затрагивает", "затрагивают", "затрагивают")} сразу несколько${totalAtRisk > 0 ? ` · под риском до ${totalAtRisk.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млн ₽/год` : ""}</div>
        ${lead ? `<div class="hero__top"><div class="hero__row">${impactTag(lead.impact)}<span>Затрагивает ${lead.strong || 1} из ${d.companies.length} компаний</span></div>
          <a class="hero__top-title" href="#/event/${esc(lead.event.id)}" data-go="${esc(lead.companies[0].id)}">${esc(short(lead.event.title, 140))}</a></div>` : ""}
      </div>
      <div class="hero__card todo"><h3>Требует внимания</h3>
        ${d.companies.map((c) => `<button class="pf-row" type="button" data-go="${esc(c.id)}"><span class="pf-row__name">${esc(c.label)}</span>
          <span class="pf-idx" title="Индикатор риска">${RISK_LVL[c.risk.level][0].replace(" риск", "").toLowerCase()}</span><span class="todo__n${c.risks ? "" : " todo__n--grey"}">${c.risks}</span></button>`).join("")}
      </div>
      <div class="hero__card promo">
        <span class="badge-new promo__tag">Матрица</span>
        <div><h3>Матрица рисков холдинга</h3>
        <p>Тепловая карта «Компании × Макрофакторы» и «Компании × События» с денежной оценкой уязвимости в млн ₽.</p></div>
        <button class="btn btn--small" type="button" data-pfview="${pfMode === "feed" ? "factors" : "feed"}">${pfMode === "feed" ? "Открыть матрицу" : "Перейти к ленте"}</button>
      </div>
    </section>
    <div class="tabs">
      <div class="tabs__list">
        <button class="tab ${pfMode === "factors" ? "is-on" : ""}" type="button" data-pfview="factors">Матрица факторов</button>
        <button class="tab ${pfMode === "events" ? "is-on" : ""}" type="button" data-pfview="events">Матрица событий</button>
        <button class="tab ${pfMode === "feed" ? "is-on" : ""}" type="button" data-pfview="feed">Лента<sup>${d.items.length}</sup></button>
      </div>
      <div class="tabs__tools">
        ${pfMode === "feed" ? `<div class="seg" role="group" aria-label="Фильтр">${[["all", "Все"], ["multi", "Группа"], ["risk", `Риски (${totalRisks})`]]
          .map(([k, v]) => `<button class="seg__btn ${filt === k ? "is-on" : ""}" type="button" data-pf="${k}">${v}</button>`).join("")}</div>` : ""}
        <div class="seg" role="group" aria-label="Период">${["day", "week", "month"].map((k) =>
          `<button class="seg__btn ${S.period === k ? "is-on" : ""}" data-period="${k}">${PERIOD_LABEL[k]}</button>`).join("")}</div>
      </div>
    </div>
    ${pfMode !== "feed" && matrix
      ? `<section class="panel hx-panel">${renderMatrixHtml(matrix, pfMode)}</section>`
      : `<div class="board">
          <div class="feed">${items.length ? items.slice(0, 40).map((x) => {
            const ev = x.event, cls = ["risk", "opportunity", "mixed"].includes(x.impact) ? x.impact : "watch";
            return `<article class="item item--${cls}">
              <div class="item__top">${impactTag(x.impact)}${x.strong >= 2 ? `<span class="multi">${x.strong} ${plural(x.strong, "компания", "компании", "компаний")}</span>` : ""}<span>${esc(ev.is_synthetic ? "Демо" : ev.source_tag || "")}</span><span>${fmtDate(ev.published)}</span><span class="item__right">${scoreBadge(x.relevance)}</span></div>
              <a class="item__title" href="#/event/${esc(ev.id)}" data-go="${esc(x.companies[0].id)}">${esc(ev.title)}</a>
              <div class="hits">${x.companies.slice(0, 7).map((c) => `<a class="hit" href="#/event/${esc(ev.id)}" data-go="${esc(c.id)}" title="Значимость ${c.relevance}/100, ${esc(IMPACT[c.impact] || "")}"><span class="dot dot--${esc(c.impact)}"></span>${esc(c.label)} <b>${c.relevance}</b></a>`).join("")}</div>
            </article>`;
          }).join("") : emptyState("Событий нет", "Выберите другой период или вкладку.")}</div>
          <aside class="widgets">${gaugeHtml(d.risk)}</aside>
        </div>`}`;
  view.querySelectorAll("[data-go]").forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    const evm = a.getAttribute("href") && a.getAttribute("href").match(/#\/event\/(.+)$/);
    goCompany(a.dataset.go, a.dataset.ev || (evm ? evm[1] : null));
  }));
  view.querySelectorAll("[data-pfview]").forEach((b) => (b.onclick = () => { S.pfView = b.dataset.pfview; renderPortfolio(view); }));
  view.querySelectorAll("[data-pf]").forEach((b) => (b.onclick = () => { S.pfFilter = b.dataset.pf; renderPortfolio(view); }));
  view.querySelectorAll("[data-period]").forEach((b) => (b.onclick = () => { S.period = b.dataset.period; store.set("qleap.period", S.period); S.feed = null; S.pfMatrix = null; renderPortfolio(view); }));
  view.querySelectorAll("[data-gocat]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); S.pfView = "feed"; S.pfFilter = "risk"; renderPortfolio(view); }));
}

