/* Виджеты главной: глобус сигналов, деньги на кону, ближайшие даты. */
// ---------------------------------------------------------------- глобус сигналов
// Страны из текста событий и ВЭД компании → точки на глобусе, дуги к компании. Canvas, без библиотек.
const GEO = {
  places: [
    [/Кита|КНР|юан|Пекин|Шанха/i, "Китай", 35, 105], [/США|Америк|Вашингтон|ФРС|Трамп/i, "США", 39, -98], [/Европ|\bЕС\b|евро(?!вид)/i, "Европа", 50, 10],
    [/Герман/i, "Германия", 51, 10], [/Турци/i, "Турция", 39, 35], [/Инди/i, "Индия", 21, 78], [/Япони/i, "Япония", 36, 138],
    [/Британ|Лондон/i, "Великобритания", 54, -2], [/Казахстан/i, "Казахстан", 48, 67], [/Беларус|Белорус/i, "Беларусь", 53, 28],
    [/ОАЭ|Эмират|Дубай/i, "ОАЭ", 24, 54], [/Иран/i, "Иран", 32, 53], [/Венесуэл/i, "Венесуэла", 7, -66], [/Испани/i, "Испания", 40, -4],
    [/Франци/i, "Франция", 46, 2], [/Бразили/i, "Бразилия", -10, -55], [/Саудов/i, "Саудовская Аравия", 24, 45], [/Коре/i, "Корея", 36, 128],
    [/Вьетнам/i, "Вьетнам", 16, 107], [/Узбекистан/i, "Узбекистан", 41, 64], [/ОПЕК|нефт/i, "Ближний Восток", 26, 50],
  ],
  home: [55.75, 37.6],
  regionHome: { "Санкт-Петербург": [59.9, 30.3], "Приморский край": [43.1, 131.9], "Свердловская область": [56.8, 60.6], "Краснодарский край": [45, 39] },
  fromItems(items, ctx) {
    const pts = new Map();
    for (const x of items) {
      const t = `${x.event.title} ${x.event.summary || ""}`;
      for (const [re, name, lat, lon] of this.places) if (re.test(t)) {
        const p = pts.get(name) || { name, lat, lon, n: 0, risk: 0 };
        p.n++; if (x.impact === "risk" || x.impact === "mixed") p.risk++;
        pts.set(name, p); break;
      }
    }
    for (const c of (ctx && ctx.company.fts_countries) || []) {
      const hit = this.places.find(([re]) => re.test(c));
      if (hit && !pts.has(hit[1])) pts.set(hit[1], { name: hit[1], lat: hit[2], lon: hit[3], n: 0, risk: 0, partner: true });
    }
    return [...pts.values()];
  },
  demoPoints() { return this.places.slice(0, 9).map(([, name, lat, lon], i) => ({ name, lat, lon, n: 1 + (i % 3), risk: i % 2 })); },
};

function drawGlobe(canvas, points, home = GEO.home) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d"), W = canvas.width, H = canvas.height, R = Math.min(W, H) / 2 - 8, cx = W / 2, cy = H / 2;
  const rad = Math.PI / 180, tilt = 20 * rad;
  let rot = -home[1] * rad + 0.6;
  const proj = (lat, lon) => {
    const la = lat * rad, lo = lon * rad + rot;
    const x = Math.cos(la) * Math.sin(lo), y0 = Math.sin(la), z0 = Math.cos(la) * Math.cos(lo);
    const y = y0 * Math.cos(tilt) - z0 * Math.sin(tilt), z = y0 * Math.sin(tilt) + z0 * Math.cos(tilt);
    return [cx + R * x, cy - R * y, z];
  };
  const css = getComputedStyle(document.documentElement);
  const frame = () => {
    if (!canvas.isConnected) return;
    const dark = css.getPropertyValue("color-scheme").trim() === "dark" || canvas.closest(".login, .hero");
    ctx.clearRect(0, 0, W, H);
    const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.4, R * 0.1, cx, cy, R);
    g.addColorStop(0, dark ? "#2a3240" : "#ffffff"); g.addColorStop(1, dark ? "#11151b" : "#e7eaef");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill();
    ctx.strokeStyle = dark ? "rgba(255,255,255,0.08)" : "rgba(11,31,53,0.08)"; ctx.lineWidth = 1;
    for (let lat = -60; lat <= 60; lat += 30) { ctx.beginPath(); let on = false; for (let lon = -180; lon <= 180; lon += 4) { const [x, y, z] = proj(lat, lon); if (z > 0) { on ? ctx.lineTo(x, y) : ctx.moveTo(x, y); on = true; } else on = false; } ctx.stroke(); }
    for (let lon = -180; lon < 180; lon += 30) { ctx.beginPath(); let on = false; for (let lat = -88; lat <= 88; lat += 4) { const [x, y, z] = proj(lat, lon); if (z > 0) { on ? ctx.lineTo(x, y) : ctx.moveTo(x, y); on = true; } else on = false; } ctx.stroke(); }
    const [hx, hy, hz] = proj(home[0], home[1]);
    for (const p of points) {
      const col = p.partner ? "#2F80ED" : p.risk ? "#EF3124" : "#F0A000";
      ctx.strokeStyle = col + "AA"; ctx.lineWidth = 1.5; ctx.beginPath(); let on = false;
      for (let t = 0; t <= 1.0001; t += 0.04) { // дуга по большому кругу с подъёмом над поверхностью
        const lat = p.lat + (home[0] - p.lat) * t, lon = p.lon + (home[1] - p.lon) * t;
        const [x, y, z] = proj(lat, lon), lift = 1 + 0.18 * Math.sin(Math.PI * t);
        const X = cx + (x - cx) * lift, Y = cy + (y - cy) * lift;
        if (z > -0.05) { on ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); on = true; } else on = false;
      }
      ctx.stroke();
      const [x, y, z] = proj(p.lat, p.lon);
      if (z > 0) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, 3 + Math.min(p.n, 5), 0, 7); ctx.fill();
        ctx.fillStyle = dark ? "#E8ECF1" : "#0B1F35"; ctx.font = "11px system-ui"; ctx.fillText(p.name, x + 8, y - 6); }
    }
    if (hz > 0) { ctx.fillStyle = "#EF3124"; ctx.beginPath(); ctx.arc(hx, hy, 6, 0, 7); ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke(); }
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) rot += 0.0025;
    requestAnimationFrame(frame);
  };
  frame();
}

function globeWidget(items, ctx) {
  const pts = GEO.fromItems(items, ctx);
  return `<section class="w globe"><div class="w__head"><h3>Глобус сигналов</h3><button class="info-btn" type="button" data-globeinfo aria-label="Что на глобусе">i</button></div>
    <canvas id="globeCanvas" width="300" height="300" aria-label="Страны, о которых события ленты: ${esc(pts.map((p) => p.name).join(", ") || "нет")}"></canvas>
    <div class="globe__legend small muted"><span><i style="background:#EF3124"></i>риск</span><span><i style="background:#F0A000"></i>наблюдение</span><span><i style="background:#2F80ED"></i>партнёры ВЭД</span></div>
    <div class="gauge__info" hidden>Страны, о которых идут события ленты, и страны ВЭД компании (данные ФТС). Дуги ведут к вашей компании; размер точки — число событий.</div></section>`;
}

// ---------------------------------------------------------------- деньги на кону: чувствительность по рычагам
function moneyWidget(items, ctx) {
  if (!ctx) return "";
  const c = ctx.company, rev = c.revenue || 0;
  if (!rev) return "";
  const mln = (v) => (v / 1e6).toLocaleString("ru-RU", { maximumFractionDigits: v >= 1e9 ? 0 : 1 });
  const credit = (c.products || []).some((p) => /кредит|лизинг|овердрафт|гарант/i.test(p)), fts = (c.fts_countries || []).length > 0;
  const cnt = (re) => items.filter((x) => (x.reasons || []).some((r) => r.type === "factor" && re.test(r.factor)) && (x.impact === "risk" || x.impact === "mixed")).length;
  const rows = [];
  if (credit) rows.push(["Ставка +1 п.п.", -rev * 0.15 * 0.01, "долг ≈15% выручки", cnt(/key_rate|bond/)]);
  if (fts) rows.push(["Рубль слабее на 10%", -rev * 0.2 * 0.1, "импорт ≈20% выручки", cnt(/fx_|import/)]);
  rows.push(["Спрос −5%", -rev * 0.05 * 0.1, "маржа ≈10%", cnt(/demand|growth/)]);
  return `<section class="w money"><div class="w__head"><h3>Деньги на кону</h3><button class="info-btn" type="button" data-moneyinfo aria-label="Как считается">i</button></div>
    <ul class="money__list">${rows.map(([k, v, a, n]) => `<li><div><b>${k}</b><small>${a}${n ? ` · рисков в ленте: ${n}` : ""}</small></div><span class="money__v">−${mln(Math.abs(v))} млн ₽</span></li>`).join("")}</ul>
    <div class="gauge__info" hidden>Чувствительность прибыли компании за год к типовым сдвигам. Долг, импорт и маржа — допущения от выручки (в данных кейса их нет); подставьте свои цифры в калькуляторе «Что если» в разборе события.</div></section>`;
}

// ---------------------------------------------------------------- ближайшие даты на главной
async function calendarWidget() {
  let d;
  try { d = await api(`/api/v2/calendar?company_id=${encodeURIComponent(S.companyId)}&days=90&demo=${S.demo}`); } catch { return ""; }
  const xs = d.items.filter((x) => x.date >= d.today || x.late).slice(0, 5);
  if (!xs.length) return "";
  return `<section class="w cal"><div class="w__head"><h3>Ближайшие даты</h3><a href="#/calendar" aria-label="Календарь">›</a></div>
    <ul class="w__list">${xs.map((x) => `<li><div class="cal__row ${calCls(x)}"><span class="cal__date">${esc(fmtDay(x.date))}<small class="${x.late ? "bad" : ""}">${x.late ? "срок прошёл" : calWhen(x.date)}</small></span>
      <span><span class="cal-pill">${esc(CAL_KIND[x.kind][0])}</span> ${calHref(x) ? `<a href="${esc(calHref(x))}">${esc(short(x.title, 90))}</a>` : `<b>${esc(short(x.title, 90))}</b>`}</span></div></li>`).join("")}</ul></section>`;
}

// ---------------------------------------------------------------- отраслевой бенчмарк (Moody's / СберАналитика style)
async function benchmarkWidget() {
  let d;
  try { d = await api(`/api/v2/companies/${encodeURIComponent(S.companyId)}/benchmark`); } catch { return ""; }
  if (!d || !d.peer_count) return "";
  const prods = (d.product_benchmarks || []).slice(0, 5);
  return `<section class="w bench">
    <div class="w__head"><h3>Пульс отрасли</h3><span class="small muted">${d.peer_count.toLocaleString("ru-RU")} аналогов</span></div>
    <div class="bench__sub small muted">${esc(short(d.section_name, 54))} · ${esc(d.size_band)}</div>
    <div class="bench__rev">
      <div class="bench__row"><span>Выручка выше <b>${d.revenue_percentile}%</b> отрасли</span><span class="small muted">медиана ${esc(d.median_revenue_fmt)}</span></div>
      <div class="bench__track"><span class="bench__fill" style="width:${Math.max(4, Math.min(100, d.revenue_percentile))}%"></span></div>
    </div>
    ${prods.length ? `<div class="bench__prods"><div class="small muted" style="margin-bottom:6px">Инструменты у аналогов в отрасли</div>
      ${prods.map((p) => `<div class="bench__prod">
        <div class="bench__prod-top">
          <span>${esc(short(p.product, 34))}</span>
          <span class="bench__prod-r"><b>${Math.round(p.adoption_pct)}%</b>${p.company_has
            ? `<span class="bench__has" title="Подключено у вашей компании">✓</span>`
            : `<button class="bench__ask" type="button" data-bench-prod="${esc(p.product)}">Обсудить</button>`}</span>
        </div>
        <div class="bench__track bench__track--sm"><span class="bench__fill ${p.company_has ? "bench__fill--ok" : ""}" style="width:${Math.max(5, Math.min(100, p.adoption_pct))}%"></span></div>
      </div>`).join("")}</div>` : ""}
  </section>`;
}

