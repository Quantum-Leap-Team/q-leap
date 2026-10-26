/* Календарь компании и источники новостей. */
// ---------------------------------------------------------------- календарь компании
// Две сетки месяцев с перелистыванием: дни с событиями закрашены по типу, при наведении — карточка-превью,
// ниже — список по датам. Типы: заседание Банка России, норма или изменение вступает в силу, срок моего действия.
const CAL_KIND = { cbr: ["Заседание ЦБ", "ЦБ: ставка"], norm: ["Вступает в силу", "В силу"], task: ["Моё действие", "Действие"], remind: ["Напоминание", "Напомнить"] };
const CAL_WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const calYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const calWhen = (iso) => { const n = daysTo(iso); return n === 0 ? "сегодня" : n > 0 ? `через ${n} ${plural(n, "день", "дня", "дней")}` : `${-n} ${plural(-n, "день", "дня", "дней")} назад`; };
const calHref = (x) => (x.kind === "task" ? "#/actions" : x.event_id ? `#/event/${x.event_id}` : x.kind === "remind" ? "#/calendar" : "");
const calCls = (x) => `cal--${x.kind}${x.late ? " cal--late" : ""}`;

function calMonth(y, m, byDay, today) {
  const first = new Date(y, m, 1), last = new Date(y, m + 1, 0), lead = (first.getDay() + 6) % 7;
  const title = first.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
  let cells = Array.from({ length: lead }, () => `<span class="cg-d cg-d--empty" aria-hidden="true"></span>`).join("");
  for (let d = 1; d <= last.getDate(); d++) {
    const key = calYmd(new Date(y, m, d)), evs = byDay[key] || [], wd = (lead + d - 1) % 7;
    const cls = ["cg-d", evs.length ? `cg-d--has ${calCls(evs[0])}` : "", key === today ? "cg-d--today" : "", key < today ? "cg-d--past" : "", wd > 4 ? "cg-d--we" : ""].join(" ");
    cells += evs.length
      ? `<button class="${cls}" type="button" data-cgday="${key}" aria-label="${d} ${esc(title)}: ${esc(evs.map((e) => e.title).join("; "))}"><b>${d}</b><span class="cg-t">${esc(CAL_KIND[evs[0].kind][1])}</span>${evs.length > 1 ? `<i class="cg-n">+${evs.length - 1}</i>` : ""}</button>`
      : `<span class="${cls}"><b>${d}</b></span>`;
  }
  return `<div class="cg-month"><div class="cg-title">${esc(title[0].toUpperCase() + title.slice(1))}</div>
    <div class="cg-wd">${CAL_WD.map((w, i) => `<span class="${i > 4 ? "cg-we" : ""}">${w}</span>`).join("")}</div><div class="cg-days">${cells}</div></div>`;
}

function calGrids(box, items, today) {
  const byDay = {};
  items.forEach((x) => (byDay[x.date] = byDay[x.date] || []).push(x));
  const t = new Date(today + "T00:00:00");
  const idx = (iso) => { const d = new Date(iso + "T00:00:00"); return (d.getFullYear() - t.getFullYear()) * 12 + d.getMonth() - t.getMonth(); };
  // открываем на текущем месяце, если в нём есть даты (в том числе просроченные), иначе на месяце ближайшей; листаем до последней
  const minOff = Math.min(0, ...items.map((x) => idx(x.date)));
  const maxOff = Math.max(0, ...items.map((x) => idx(x.date) - 1));
  const next = items.find((x) => x.date >= today);
  let off = items.some((x) => idx(x.date) === 0) || !next ? 0 : Math.min(Math.max(0, idx(next.date)), maxOff);
  const draw = () => {
    const a = new Date(t.getFullYear(), t.getMonth() + off, 1), b = new Date(t.getFullYear(), t.getMonth() + off + 1, 1);
    box.innerHTML = `<div class="cg-nav"><button class="btn btn--ghost btn--small" data-cgp="-1" aria-label="Предыдущие месяцы" ${off <= minOff ? "disabled" : ""}>‹</button>
        <div class="cg-legend small">${Object.entries(CAL_KIND).map(([k, [l]]) => `<span class="cal--${k}">${l}</span>`).join("")}</div>
        <button class="btn btn--ghost btn--small" data-cgp="1" aria-label="Следующие месяцы" ${off >= maxOff ? "disabled" : ""}>›</button></div>
      <div class="cg-wrap">${calMonth(a.getFullYear(), a.getMonth(), byDay, today)}${calMonth(b.getFullYear(), b.getMonth(), byDay, today)}</div>
      <div class="cg-pop" role="tooltip" hidden></div>`;
    box.querySelectorAll("[data-cgp]").forEach((btn) => (btn.onclick = () => { off = Math.max(minOff, Math.min(maxOff, off + +btn.dataset.cgp)); draw(); }));
    const pop = box.querySelector(".cg-pop");
    let hideT = 0;
    const showPop = (el) => {
      clearTimeout(hideT);
      const key = el.dataset.cgday, d = new Date(key + "T00:00:00");
      pop.innerHTML = (byDay[key] || []).map((x) => `<div class="cp ${calCls(x)}"><div class="cp__band"></div><div class="cp__body">
          <div class="cp__top"><span class="cal-pill">${esc(CAL_KIND[x.kind][0])}</span><span class="small muted">${esc(d.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" }))} · ${calWhen(key)}</span></div>
          <b>${esc(x.title)}</b>${x.note ? `<p>${esc(short(x.note, 220))}</p>` : ""}${x.demo ? `<span class="demo-tag">Демо</span>` : ""}
          ${calHref(x) ? `<span class="cp__cta">Нажмите — ${x.kind === "task" ? "к «Моим действиям»" : "открыть разбор"} →</span>` : ""}</div></div>`).join("");
      pop.hidden = false;
      const r = el.getBoundingClientRect(), br = box.getBoundingClientRect(), pw = Math.min(340, br.width - 16);
      pop.style.width = pw + "px";
      pop.style.left = Math.max(8, Math.min(r.left - br.left + r.width / 2 - pw / 2, br.width - pw - 8)) + "px";
      pop.style.top = (r.bottom - br.top + 8) + "px";
      requestAnimationFrame(() => { if (r.bottom + pop.offsetHeight + 16 > innerHeight) pop.style.top = (r.top - br.top - pop.offsetHeight - 8) + "px"; });
    };
    const hidePop = () => { hideT = setTimeout(() => (pop.hidden = true), 120); };
    pop.onmouseenter = () => clearTimeout(hideT);
    pop.onmouseleave = hidePop;
    box.querySelectorAll("[data-cgday]").forEach((el) => {
      el.onmouseenter = () => showPop(el); el.onfocus = () => showPop(el);
      el.onmouseleave = hidePop; el.onblur = hidePop;
      el.onclick = () => {
        // на телефоне первое касание показывает превью, второе — переходит
        if (matchMedia("(pointer: coarse)").matches && pop.hidden) return showPop(el);
        const evs = byDay[el.dataset.cgday] || [], x = evs.find(calHref);
        if (x) { location.hash = calHref(x); return; }
        const li = document.querySelector(`.cal-item[data-cdate="${el.dataset.cgday}"]`);
        if (li) { li.scrollIntoView({ behavior: "smooth", block: "center" }); li.classList.add("cal-item--flash"); setTimeout(() => li.classList.remove("cal-item--flash"), 1400); }
      };
    });
  };
  draw();
}

async function renderCalendar(view) {
  view.innerHTML = skeleton(4);
  const c = await api(`/api/v2/calendar?company_id=${encodeURIComponent(S.companyId)}&days=120&demo=${S.demo}`);
  let cur = "", list = "";
  c.items.forEach((x) => {
    const d = new Date(x.date + "T00:00:00"), mth = d.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
    if (mth !== cur) { list += `${cur ? "</ul>" : ""}<h3 class="cal-month">${esc(mth[0].toUpperCase() + mth.slice(1))}</h3><ul class="cal-list">`; cur = mth; }
    const href = calHref(x);
    list += `<li class="cal-item ${calCls(x)}" data-cdate="${esc(x.date)}">
      <div class="cal-item__date"><b>${d.getDate()}</b><span>${esc(d.toLocaleDateString("ru-RU", { weekday: "short" }))}</span></div>
      <div class="cal-item__body"><div class="cal-item__top"><span class="cal-pill">${esc(CAL_KIND[x.kind][0])}</span><span class="small ${x.late ? "bad" : "muted"}">${x.late ? "срок прошёл · " : ""}${calWhen(x.date)}</span>${x.demo ? `<span class="demo-tag">Демо</span>` : ""}</div>
        ${href ? `<a class="cal-item__t" href="${esc(href)}">${esc(x.title)}</a>` : `<b class="cal-item__t">${esc(x.title)}</b>`}
        ${x.note ? `<div class="small muted">${esc(short(x.note, 260))}</div>` : ""}</div></li>`;
  });
  const counts = Object.keys(CAL_KIND).map((k) => [k, c.items.filter((x) => x.kind === k).length]);
  view.innerHTML = `<div class="page-head"><div><h1>Календарь</h1>
      <p>Ключевые даты компании ${esc(S.companyId)} на ${c.horizon_days} дней: заседания Банка России по ставке с позицией Альфа-Банка, нормы и изменения из новостей, которые вступают в силу и касаются компании, сроки ваших действий и напоминания из разборов.</p></div></div>
    ${c.items.length ? `<div class="kpis">${counts.map(([k, n]) => `<div class="kpi"><div class="kpi__v">${n}</div><div class="kpi__l">${esc(CAL_KIND[k][0])}</div></div>`).join("")}</div>
      <section class="panel cal-card"><div class="cg" id="calGrids"></div></section>
      <section class="panel"><div class="panel__title">События по датам</div>${list}</ul>
        <p class="small muted">Даты заседаний — <a href="${safeUrl(c.source_url)}" target="_blank" rel="noopener">календарь Банка России</a>. Даты вступления в силу извлекаются из текста новостей правилами (без AI) и показываются, если событие касается компании. Сроки — из «Моих действий». Напоминания — кнопка «Напомнить» в разборе события.</p></section>`
    : emptyState("Ключевых дат нет", `В ближайшие ${c.horizon_days} дней нет заседаний ЦБ, норм, вступающих в силу, и сроков действий.`)}`;
  if (c.items.length) calGrids($("#calGrids"), c.items, c.today);
}

// ---------------------------------------------------------------- источники новостей (для команды банка)
const TRUST = {
  official: ["off", "официально", "Регулятор и органы власти: событие не уходит в шум, даже если правила не нашли фактор"],
  agency: ["agency", "агентство", "Информагентства: быстро и фактологично"],
  media: ["media", "СМИ", "Деловые и отраслевые СМИ: контекст, мнения и прогнозы"],
};
const SRC_STATUS = { ok: ["ok", "работает"], error: ["bad", "нет ответа"], wait: ["muted", "ждёт опроса"], off: ["muted", "отключён"] };

async function renderSources(view) {
  const d = await api("/api/v2/sources");
  const r = d.refresh || {};
  const when = (t) => (t ? String(t).replace("T", " ").slice(5, 16) : "—");
  const num = (v) => (v == null ? "—" : v);
  const groups = Object.keys(TRUST).map((k) => [k, d.items.filter((x) => x.trust === k)]);
  const active = d.items.filter((x) => x.enabled);
  const row = (x) => {
    const [cls, label] = SRC_STATUS[x.status] || SRC_STATUS.wait;
    const note = x.status === "error" ? x.error : x.status === "off" ? x.off_reason || "не ответил при проверке" : x.ms != null ? `${x.ms} мс` : "";
    return `<tr><td>${x.home ? `<a href="${safeUrl(x.home)}" target="_blank" rel="noopener">${esc(x.title)}</a>` : esc(x.title)}${x.lang !== "ru" ? ` <span class="chip">${esc(x.lang)}</span>` : ""} <span class="small muted">${esc(x.id)}</span></td>
      <td class="${cls}">${label}${note ? `<div class="small muted">${esc(note)}</div>` : ""}</td><td>${when(x.polled_at)}</td>
      <td>${num(x.received)}</td><td>${x.events}</td><td>${x.merged}</td><td>${x.noise + (x.offtopic || 0)}</td></tr>`;
  };
  view.innerHTML = `<div class="page-head"><div><h1>Источники новостей</h1>
      <p>Живой поток из публичных RSS: регуляторы, информагентства, деловые и отраслевые СМИ. Сохраняем заголовок, лид, ссылку и дату — карточка всегда ведёт на первоисточник. Автообновление — каждые ${esc(r.interval_min ?? "—")} мин, последнее — ${esc(r.last_at ? when(r.last_at) : "ещё не было")}${r.last_error ? ` (ошибка: ${esc(r.last_error)})` : ""}.</p></div></div>
    <div class="kpis">${[[active.length, `Активных фидов из ${d.items.length}`], [active.filter((x) => x.status === "ok").length, "Ответили при последнем опросе"], [d.live_events, "Событий в ленте"], [d.merged, "Повторов склеено"], [d.noise, "Ушло в шум"], ...(d.market_events ? [[d.market_events, "Рыночных событий (ЦБ, биржа)"]] : [])].map(([v, l]) => `<div class="kpi"><div class="kpi__v">${v}</div><div class="kpi__l">${l}</div></div>`).join("")}</div>
    ${groups.map(([k, list]) => `<div class="panel"><h2>${trustTag({ trust: k })} ${esc(TRUST[k][2])}</h2>
      <table class="t"><tr><th>Источник</th><th>Статус</th><th>Опрос</th><th>Пришло</th><th>В ленте</th><th>Склеено</th><th>Шум</th></tr>${list.map(row).join("")}</table></div>`).join("")}
    <div class="panel"><h2><span class="demo-tag">Демо</span> Демо-набор</h2>
      <p class="small">${d.demo_events} синтетических событий по отраслям клиентов — чтобы сценарий проверялся без интернета. В интерфейсе помечены «Демо», в счётчики живого потока не входят.</p>
      <p class="small muted" style="margin-top:8px">«Пришло» — новостей в фиде при последнем опросе; «Шум» — не про экономику (рубрика по адресу) или правила не нашли ни фактора, ни отрасли; такие события опускаются вниз ленты. Отключённые фиды не ответили при проверке (403/503/таймаут) или ждут перевода заголовков; включить — QLEAP_ENABLED_FEEDS.</p></div>`;
}

