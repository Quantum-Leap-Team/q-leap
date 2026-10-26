/* Дайджест и прогнозы банка. */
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
  const pdfHref = `/api/v2/digest/pdf?company_id=${encodeURIComponent(S.companyId)}&period=${encodeURIComponent(S.digestPeriod)}&role=${encodeURIComponent(S.role)}&demo=${S.demo}`;
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Сводка под роль</div><h1>Дайджест</h1></div>
      <div class="page-head__btns"><a class="btn btn--ghost" href="${pdfHref}" download>Скачать PDF</a>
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
          <p class="small muted">PDF сразу на диск: диаграмма, главное ${per}, сроки, сюжеты и пересмотры прогнозов банка.</p>
          <a class="btn btn--small" href="${pdfHref}" download>Скачать PDF</a></div></section>
        <section class="panel"><b>Уведомления в браузере</b>
          <p class="small muted">О новых сильных рисках и готовых отчётах, когда вкладка в фоне.</p>
          ${perm === "granted" ? `<span class="small ok">✓ Включены</span>` : perm === "default" ? `<button class="btn btn--ghost btn--small" id="dgNotif">Включить уведомления</button>` : `<span class="small muted">${perm === "denied" ? "Запрещены в настройках браузера" : "Браузер не поддерживает"}</span>`}</section>
      </aside>
    </div>`;
  view.querySelectorAll("[data-dp]").forEach((b) => (b.onclick = () => { S.digestPeriod = b.dataset.dp; renderDigest(view); }));
  const n = $("#dgNotif");
  if (n) n.onclick = async () => { const r = await Notification.requestPermission(); if (r === "granted") track("notify_on"); toast(r === "granted" ? "Уведомления в браузере включены" : "Браузер не разрешил уведомления"); renderDigest(view); };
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

