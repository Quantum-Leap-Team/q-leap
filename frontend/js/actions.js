/* Разбор: карта влияния, «что если»; «Мои действия», обращения в банк, печать. */
// ---------------------------------------------------------------- разбор: карта влияния, «что если», мои действия
const CHANNEL = { sector: "Отрасль компании", product: "Продукт банка", group: "Компания группы", fts: "ВЭД (данные ФТС)", counterparty: "Контрагент", region: "Регион" };
// Карта влияния: событие → фактор → признак компании → эффект
function impactMap(d) {
  const rs = (d.relevance.reasons || []).filter((r) => r.type === "factor").slice(0, 3);
  if (!rs.length) return "";
  const eff = (r) => IMPACT[r.impact] || (r.impact === "uncertain" ? "Направление уточняется" : "Под наблюдением");
  const feat = (r) => { const t = String(r.text || ""); const i = t.indexOf(":"); return short(i > 0 ? t.slice(i + 1).trim() : t, 90); };
  return `<section class="q imap"><div class="q__head"><h2>Карта влияния</h2><span class="q__src">событие → фактор → признак компании → эффект</span></div>
    <div class="imap__wrap"><div class="imap__node imap__node--event"><small>Событие</small>${esc(short(d.event.title, 110))}</div><span class="imap__arr" aria-hidden="true">→</span>
    <div class="imap__grid">${rs.map((r) => `<div class="imap__row">
      <div class="imap__node"><small>Фактор</small>${esc(r.label)}${r.event_signal && r.event_signal !== "направление не определено" ? `<small>${esc(r.event_signal)}</small>` : ""}</div><span class="imap__arr" aria-hidden="true">→</span>
      <div class="imap__node"><small>${esc(CHANNEL[r.channel_kind] || "Признак компании")}</small>${esc(feat(r))}</div><span class="imap__arr" aria-hidden="true">→</span>
      <div class="imap__node imap__node--${esc(["risk", "opportunity", "mixed"].includes(r.impact) ? r.impact : "watch")}"><small>Эффект</small>${esc(eff(r))}</div>
    </div>`).join("")}</div></div></section>`;
}

// «Что если» + «Цена бездействия vs продукт Альфа-Банка» (Kyriba TAI / S&P ChatIQ style)
function whatIfHtml(d, ctx) {
  const fs = new Set((d.relevance.reasons || []).filter((r) => r.type === "factor").map((r) => r.factor));
  const rate = fs.has("key_rate") || fs.has("bond_market"), fx = fs.has("fx_rub") || fs.has("fx_cny") || fs.has("import_costs");
  if (!rate && !fx) return "";
  const rev = (ctx && ctx.company.revenue) || 0, mln = (v) => Math.round(v / 1e6);
  const hasCredit = ctx && (ctx.company.products || []).some((p) => /кредит|лизинг|овердрафт/i.test(p));
  const debt0 = hasCredit ? mln(rev * 0.15) : (rate ? Math.max(50, mln(rev * 0.1)) : 0);
  const imp0 = ctx && (ctx.company.fts_countries || []).length ? mln(rev * 0.2) : (fx ? Math.max(40, mln(rev * 0.12)) : 0);
  const prod = rate && fx ? "Комплексное хеджирование ставки (IRS) и курса (форвард)"
    : rate ? "Процентный своп (IRS) / кэп по ставке"
    : "Валютный форвард / опцион Альфа-Банка";
  return `<section class="q whatif" data-wi-product="${esc(prod)}"><div class="q__head"><h2>Что если · цена бездействия</h2><span class="q__src">стресс-симулятор с защитой Альфа-Банка</span></div>
    <div class="whatif__grid">
      ${rate ? `<label>Долг с плавающей ставкой, млн ₽<input class="alfa-input" type="number" min="0" step="10" id="wiDebt" value="${debt0}"></label>
      <label>Изменение ставки, п.п. <b id="wiRateV">+1</b><input type="range" min="-3" max="3" step="0.25" value="1" id="wiRate"></label>` : ""}
      ${fx ? `<label>Импортные закупки в год, млн ₽<input class="alfa-input" type="number" min="0" step="10" id="wiImp" value="${imp0}"></label>
      <label>Изменение курса, % <b id="wiFxV">+10%</b><input type="range" min="-20" max="20" step="1" value="10" id="wiFx"></label>` : ""}
      <label class="wi-cov">Доля хеджирования (Альфа-Банк), % <b id="wiCovV">60%</b><input type="range" min="0" max="100" step="10" value="60" id="wiCov"></label>
    </div>
    <div class="whatif__out" id="wiOut"></div>
    <div class="wi-compare" id="wiCompare"></div>
    <p class="small muted">Начальные значения — ориентир от выручки компании${hasCredit ? " (есть кредитные продукты)" : ""}; подставьте свои цифры. Расчёт за 12 месяцев до налогов, не является офертой.</p></section>`;
}
function bindWhatIf(ctx, d) {
  const out = $("#wiOut"), cmp = $("#wiCompare");
  if (!out) return;
  const sec = out.closest(".whatif");
  const product = (sec && sec.dataset.wiProduct) || "Хеджирование рисков Альфа-Банка";
  const rev = (ctx && ctx.company.revenue) || 0;
  const v = (id) => { const el = $(id); return el ? parseFloat(el.value) || 0 : 0; };
  const fmt = (m) => `${m >= 0 ? "−" : "+"}${Math.abs(m).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млн ₽`;
  const fmtAbs = (m) => `${Math.abs(m).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млн ₽`;
  let lastSummary = "";
  const calc = () => {
    const dr = v("#wiRate"), fxp = v("#wiFx"), cov = v("#wiCov") / 100;
    const debt = v("#wiDebt"), imp = v("#wiImp");
    if ($("#wiRateV")) $("#wiRateV").textContent = `${dr > 0 ? "+" : ""}${dr}`;
    if ($("#wiFxV")) $("#wiFxV").textContent = `${fxp > 0 ? "+" : ""}${fxp}%`;
    if ($("#wiCovV")) $("#wiCovV").textContent = `${Math.round(cov * 100)}%`;
    const rateCost = debt * dr / 100, fxCost = imp * fxp / 100, total = rateCost + fxCost;
    const share = rev ? ` · ${(total * 1e6 / rev * 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 })}% выручки` : "";
    out.innerHTML = `${$("#wiDebt") ? `<div><span>Проценты по долгу</span><b>${fmt(rateCost)}</b></div>` : ""}${$("#wiImp") ? `<div><span>Себестоимость импорта</span><b>${fmt(fxCost)}</b></div>` : ""}
      <div class="whatif__total"><span>Без защиты (итого для прибыли)</span><b>${fmt(total)}${share}</b></div>`;
    if (!cmp) return;
    if (total > 0.05 && cov > 0) {
      // Индикативная стоимость инструмента: ~12% от защищаемого эффекта (ориентир спреда/премии)
      const grossProtected = total * cov;
      const hedgeFee = Math.round(grossProtected * 0.12 * 10) / 10;
      const netSaved = Math.max(0, grossProtected - hedgeFee);
      const residual = Math.max(0, total - netSaved);
      const resPct = Math.max(6, Math.round((residual / total) * 100));
      const parts = [];
      if ($("#wiDebt") && debt > 0) parts.push(`долг ${debt} млн ₽ при сдвиге ставки ${dr > 0 ? "+" : ""}${dr} п.п.`);
      if ($("#wiImp") && imp > 0) parts.push(`импорт ${imp} млн ₽ при сдвиге курса ${fxp > 0 ? "+" : ""}${fxp}%`);
      lastSummary = `По расчёту симулятора (${parts.join(", ")}): открытый риск без действий ≈ ${fmtAbs(total)}/год. При хеджировании ${Math.round(cov * 100)}% через «${product}» защищённый денежный поток ≈ ${fmtAbs(netSaved)}/год. Просим подготовить индикативные условия.`;
      cmp.innerHTML = `
        <div class="wi-bars">
          <div class="wi-bar">
            <div class="wi-bar__head"><span>Бездействовать (открытый риск)</span><b class="wi-bar__bad">−${fmtAbs(total)}</b></div>
            <div class="wi-bar__track"><span class="wi-bar__fill wi-bar__fill--bad" style="width:100%"></span></div>
          </div>
          <div class="wi-bar">
            <div class="wi-bar__head"><span>С защитой «${esc(product)}» (${Math.round(cov * 100)}%)</span><b class="wi-bar__ok">−${fmtAbs(residual)}</b></div>
            <div class="wi-bar__track"><span class="wi-bar__fill wi-bar__fill--ok" style="width:${resPct}%"></span></div>
          </div>
        </div>
        <div class="wi-cta">
          <div class="wi-save"><span>Защищённый денежный поток</span><b>+${fmtAbs(netSaved)} / год</b><small>с учётом индикативной стоимости защиты ≈ ${fmtAbs(hedgeFee)}</small></div>
          <button class="btn btn--small" id="wiApplyBtn" type="button">Зафиксировать условия</button>
        </div>`;
      const btn = $("#wiApplyBtn");
      if (btn) btn.onclick = () => {
        openRequest("application", { product, insight: d || null });
        const ta = $("#reqText");
        if (ta && lastSummary) { ta.value = lastSummary; ta.dispatchEvent(new Event("input")); }
      };
    } else if (total <= 0) {
      cmp.innerHTML = `<div class="small muted wi-neutral">При благоприятном или нулевом сдвиге защитный инструмент не требуется — зафиксировать риск стоит при росте ставки или ослаблении рубля.</div>`;
    } else {
      cmp.innerHTML = `<div class="small muted wi-neutral">Увеличьте долю хеджирования выше 0%, чтобы сравнить открытый риск с защитой Альфа-Банка.</div>`;
    }
  };
  ["#wiDebt", "#wiRate", "#wiImp", "#wiFx", "#wiCov"].forEach((id) => { const el = $(id); if (el) el.oninput = calc; });
  calc();
}

// «Мои действия»: шаги из разборов, взятые в работу, и обращения в банк. Хранятся на сервере и видны
// всем пользователям компании, как задачи в интернет-банке.
const ACT_COLS = [["todo", "Сделать"], ["doing", "В работе"], ["done", "Готово"]];
const REQ_KIND = { manager: "Обсудить с менеджером", callback: "Заказать обратный звонок", application: "Оставить заявку" };
const REQ_CLS = { accepted: "watch", contacted: "opportunity", resolved: "opportunity", cancelled: "muted" };
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const daysTo = (iso) => Math.round((new Date(iso + "T00:00:00") - new Date(todayIso() + "T00:00:00")) / 864e5);
const fmtDay = (iso) => (iso ? new Date(iso + "T00:00:00").toLocaleDateString("ru-RU", { day: "numeric", month: "short" }) : "");

const ACTIONS = {
  tasks: [], reqs: [], reqStatus: {}, ready: null,
  load() {
    this.ready = Promise.all([api("/api/v2/tasks"), api("/api/v2/requests")])
      .then(([t, r]) => { this.tasks = t.tasks; this.reqs = r.items; this.reqStatus = r.statuses; this.paint(); return this; })
      .catch(() => this);
    return this.ready;
  },
  ensure() { return this.ready || this.load(); },
  get() { return this.tasks; },
  open() { return this.tasks.filter((x) => x.status !== "done"); },
  find(companyId, text) { return this.tasks.find((x) => x.company_id === companyId && x.text === text && x.status !== "done"); },
  late(x) { return x.status !== "done" && x.due && daysTo(x.due) < 0; },
  soon(x) { return x.status !== "done" && x.due && daysTo(x.due) >= 0 && daysTo(x.due) <= 3; },
  async add(body) { const r = await api("/api/v2/tasks", { method: "POST", body }); await this.load(); return r; },
  async patch(id, body) { await api(`/api/v2/tasks/${id}`, { method: "PATCH", body }); await this.load(); },
  async drop(id) { await api(`/api/v2/tasks/${id}`, { method: "DELETE" }); await this.load(); },
  async request(body) { const r = await api("/api/v2/requests", { method: "POST", body }); await this.load(); return r; },
  async setRequest(id, status) { await api(`/api/v2/requests/${id}`, { method: "PATCH", body: { status } }); await this.load(); },
  paint() {
    const open = this.open(), late = open.filter((x) => this.late(x)).length, el = $("#actCount");
    if (!el) return;
    el.textContent = open.length || "";
    el.classList.toggle("side-nav__count--late", late > 0);
    el.title = late ? `Открытых: ${open.length}, срок прошёл: ${late}` : `Открытых: ${open.length}`;
  },
};

// Напоминание и срок действия попадают в календарь на сайте, файл для внешнего календаря не скачивается.
const plusDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
async function addSiteReminder(body) {
  const r = await api("/api/v2/reminders", { method: "POST", body });
  const when = fmtDay(r.reminder.due);
  toast(r.duplicate ? `Уже в календаре на ${when}` : `Напоминание на ${when} добавлено в календарь`, false, { href: "#/calendar", label: "Открыть" });
  return r;
}

// ---------------------------------------------------------------- обращение в банк: сообщение по разбору и предпросмотр
function requestDraft(kind, product, d) {
  const lines = [];
  if (d) {
    lines.push(`По событию: «${d.headline}».`);
    const risk = ((d.consequences || {}).risks || [])[0];
    if (risk) lines.push(`Главный риск по разбору: ${risk.text.replace(/\.$/, "")}.`);
  }
  // какой продукт и насколько снизит риск, сервис не обещает — это решает менеджер; в письме только факты разбора
  if (kind === "application" && product) lines.push(`Хотим обсудить продукт «${product}» в связи с этим.`);
  else if (product) lines.push(`Хотим обсудить раздел «${product}».`);
  else if (kind === "manager") lines.push("Хотим обсудить, что из продуктов банка поможет.");
  else if (kind === "callback") lines.push("Перезвоните, пожалуйста, в удобное время.");
  return lines.join(" ");
}
function openRequest(kind, { product = "", insight = null } = {}) {
  const company = (S.me.companies.find((c) => c.id === (insight ? insight.company.id : S.companyId)) || {});
  const cid = insight ? insight.company.id : S.companyId;
  openDrawer(`<div class="small muted">Обращение в Альфа-Банк</div><h2 id="drawerTitle">${esc(REQ_KIND[kind])}${product ? `: ${esc(product)}` : ""}</h2>
    <label class="small muted" for="reqText">Сообщение менеджеру — заполнено по разбору, поправьте как удобно</label>
    <textarea id="reqText" class="alfa-input req-text" rows="5" maxlength="1000" placeholder="Удобное время, вопрос, сумма…">${esc(requestDraft(kind, product, insight))}</textarea>
    <div class="req-prev"><div class="panel__title">Что увидит менеджер</div><dl>
      <dt>Компания</dt><dd>${esc(cid)}${company.demo_label ? ` · ${esc(company.demo_label)}` : ""} · ${esc(S.roles[S.role] || "")}</dd>
      <dt>Обращение</dt><dd>${esc(REQ_KIND[kind])}${product ? ` · ${esc(product)}` : ""}</dd>
      ${insight ? `<dt>Событие</dt><dd>${esc(insight.headline)}</dd>` : ""}
      <dt>Сообщение</dt><dd id="reqPrev"></dd></dl></div>
    <p class="small muted">В банке обращение уходит в CRM вашему персональному менеджеру; в демо сохраняется со статусом «принято». Статус — в «Моих действиях».</p>
    <div class="req-btns"><button class="btn btn--ghost" id="reqCancel" type="button">Отмена</button><button class="btn" id="reqSend" type="button">Отправить</button></div>`);
  const sync = () => { $("#reqPrev").textContent = $("#reqText").value.trim() || "без комментария"; };
  $("#reqText").oninput = sync; sync();
  $("#reqCancel").onclick = closeDrawer;
  $("#reqSend").onclick = async () => {
    $("#reqSend").disabled = true;
    try {
      const r = await ACTIONS.request({ company_id: cid, kind, product, comment: $("#reqText").value.trim(), event_id: insight ? insight.event_id : null });
      closeDrawer();
      toast(`${r.request.title}: обращение ${r.request.ticket} принято`, false, { href: "#/actions", label: "Статус" });
      if (insight) paintEventDone(insight);
    } catch (e) { $("#reqSend").disabled = false; toast(`Не удалось отправить: ${e.message}`, true); }
  };
}

// ---------------------------------------------------------------- что уже сделано по событию (в разборе)
function paintEventDone(d) {
  const box = $("#evDone");
  if (!box) return;
  const st = { todo: "сделать", doing: "в работе", done: "готово" };
  const tasks = ACTIONS.get().filter((t) => t.company_id === d.company.id && t.event_id === d.event_id);
  const reqs = ACTIONS.reqs.filter((x) => x.company_id === d.company.id && x.event_id === d.event_id);
  box.innerHTML = tasks.length || reqs.length ? `<div class="panel__title">Что уже сделано по событию</div><ul class="evdone">
    ${tasks.map((t) => `<li class="evdone--${t.status}">${t.status === "done" ? "✓" : "○"} ${esc(t.text)} <span class="small muted">· ${st[t.status]}${t.owner ? `, ${esc(t.owner)}` : ""}${t.due && t.status !== "done" ? `, до ${esc(fmtDay(t.due))}` : ""}</span></li>`).join("")}
    ${reqs.map((x) => `<li>✉ ${esc(x.title)}${x.product ? ` · ${esc(x.product)}` : ""} <span class="small muted">· ${esc(x.ticket)}, ${esc(x.status_label)}</span></li>`).join("")}</ul>
    <a class="small" href="#/actions">Все действия →</a>` : "";
}

// ---------------------------------------------------------------- отчёт для руководителя: одна страница на печать / в PDF
async function printReport(xs) {
  const feed = await loadFeed().catch(() => null);
  const top = feed ? feed.items.filter((x) => !x.event.is_synthetic || S.demo).slice(0, 3) : [];
  const open = xs.filter((t) => t.status !== "done");
  const waiting = ACTIONS.reqs.filter((x) => x.status === "accepted");
  const w = window.open("", "_blank");
  if (!w) { toast("Браузер заблокировал окно печати — разрешите всплывающие окна", true); return; }
  w.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Бизнес-радар: главное для руководителя</title>
    <style>body{font:14px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#0b1f35;max-width:760px;margin:32px auto;padding:0 24px}
    h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 8px;border-bottom:1px solid #e1e5ea;padding-bottom:4px}
    .m{color:#6b7684;font-size:12px}li{margin:0 0 8px}.late{color:#d4232d}</style></head><body>
    <h1>Бизнес-радар: главное для руководителя</h1>
    <div class="m">Компания ${esc(S.companyId)} · взгляд: ${esc(S.roles[S.role] || "")} · ${new Date().toLocaleDateString("ru-RU")}</div>
    ${feed ? `<h2>Индикатор риска</h2><p>${feed.risk ? `${feed.risk.index} из 100${feed.risk.percentile != null ? ` — выше, чем у ${feed.risk.percentile}% крупных компаний` : ""}` : "—"}</p>` : ""}
    <h2>Три главных события</h2><ol>${top.map((x) => `<li><b>${esc(x.event.title)}</b><br><span class="m">${esc(IMPACT[x.impact] || "")} · значимость ${x.relevance} · ${esc(whyLine(x))}</span></li>`).join("") || "<li>Событий нет</li>"}</ol>
    <h2>Действия в работе · ${open.length}</h2>${open.length ? `<ul>${open.map((t) => `<li>${esc(t.text)}<br><span class="m">${esc(t.company_id)}${t.owner ? ` · ${esc(t.owner)}` : ""}${t.due ? ` · <span class="${ACTIONS.late(t) ? "late" : ""}">до ${esc(fmtDay(t.due))}${ACTIONS.late(t) ? ", срок прошёл" : ""}</span>` : ""}</span></li>`).join("")}</ul>` : "<p>Открытых действий нет.</p>"}
    ${waiting.length ? `<h2>Ждут ответа банка · ${waiting.length}</h2><ul>${waiting.map((x) => `<li>${esc(x.ticket)} · ${esc(x.title)}${x.product ? ` · ${esc(x.product)}` : ""}</li>`).join("")}</ul>` : ""}
    <p class="m" style="margin-top:28px">Подготовлено сервисом «Бизнес-радар» Альфа-Бизнес. Выводы AI — со ссылками на источники в разборах; не является инвестиционной рекомендацией.</p>
    <script>window.onload=()=>window.print()<\/script></body></html>`);
  w.document.close();
}

// ---------------------------------------------------------------- доска «Мои действия»
async function renderActions(view) {
  view.innerHTML = skeleton(4);
  await ACTIONS.load();
  const mine = new Set(S.me.companies.map((c) => c.id));
  const multi = new Set(ACTIONS.get().map((x) => x.company_id)).size > 1;
  if (S.actCompany && !ACTIONS.get().some((x) => x.company_id === S.actCompany)) S.actCompany = "";
  const xs = ACTIONS.get().filter((x) => !S.actCompany || x.company_id === S.actCompany);
  const owners = [...new Set([...Object.values(OWNER), ...xs.map((x) => x.owner).filter(Boolean)])];
  const card = (x) => {
    const late = ACTIONS.late(x), soon = ACTIONS.soon(x), ci = ACT_COLS.findIndex(([k]) => k === x.status);
    const d = x.due ? daysTo(x.due) : null;
    return `<article class="kcard${late ? " kcard--late" : soon ? " kcard--soon" : ""}" draggable="true" data-tid="${x.id}">
      <div class="kcard__t">${esc(x.text)}</div>
      <div class="kcard__meta">
        <label class="kcard__f" title="Исполнитель"><span aria-hidden="true">👤</span><select data-owner="${x.id}" aria-label="Исполнитель"><option value="">не назначен</option>${owners.map((o) => `<option ${o === x.owner ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>
        <label class="kcard__f" title="Срок"><span aria-hidden="true">⏱</span><input type="date" data-due="${x.id}" value="${esc(x.due || "")}" aria-label="Срок" /></label>
        ${x.status !== "done" && d != null ? `<span class="kcard__due ${late ? "bad" : soon ? "warn" : "muted"}">${late ? `срок прошёл ${-d} ${plural(-d, "день", "дня", "дней")} назад` : d === 0 ? "срок сегодня" : soon ? `через ${d} ${plural(d, "день", "дня", "дней")}` : ""}</span>` : ""}
      </div>
      ${multi || !mine.has(x.company_id) ? `<div class="small muted">Компания ${esc(x.company_id)}</div>` : ""}
      ${x.event_id || x.insight_id ? `<a class="small" href="${x.insight_id ? `#/insight/${esc(x.insight_id)}` : `#/event/${esc(x.event_id)}`}">По событию: ${esc(short(x.event_title || "открыть разбор", 70))}</a>` : ""}
      <div class="kcard__btns">${ci > 0 ? `<button class="btn btn--ghost btn--small" data-mv="${x.id}" data-to="${ACT_COLS[ci - 1][0]}" title="В «${ACT_COLS[ci - 1][1]}»" aria-label="В «${ACT_COLS[ci - 1][1]}»">←</button>` : ""}
        ${ci < 2 ? `<button class="btn btn--small" data-mv="${x.id}" data-to="${ACT_COLS[ci + 1][0]}">${ci === 0 ? "В работу" : "Готово"} →</button>` : ""}
        <button class="btn btn--ghost btn--small" data-ics="${x.id}" title="Срок в календаре на сайте" aria-label="Срок в календаре на сайте">📅</button>
        <button class="btn btn--ghost btn--small" data-del="${x.id}" title="Удалить" aria-label="Удалить">×</button></div></article>`;
  };
  const reqs = ACTIONS.reqs.filter((x) => !S.actCompany || x.company_id === S.actCompany);
  const open = xs.filter((x) => x.status !== "done");
  view.innerHTML = `<div class="page-head"><div><h1>Мои действия</h1>
      <p>Шаги из разборов, которые вы взяли в работу, с исполнителем и сроком, и обращения в банк. Видны всем пользователям компании. Добавляются кнопкой «＋ В мои действия» в разборе события.</p></div>
      <div class="page-head__btns">${open.some((x) => x.due) ? `<button class="btn btn--ghost" id="icsAll">📅 Все сроки в календарь</button>` : ""}<button class="btn btn--ghost" id="reportBtn">Отчёт для руководителя</button></div></div>
    ${multi ? `<div class="seg act-filter" role="group" aria-label="Компания"><button class="seg__btn ${S.actCompany ? "" : "is-on"}" data-ac="">Все компании</button>${[...new Set(ACTIONS.get().map((x) => x.company_id))].map((c) => `<button class="seg__btn ${S.actCompany === c ? "is-on" : ""}" data-ac="${esc(c)}">${esc(c)}</button>`).join("")}</div>` : ""}
    ${xs.length ? `<div class="kanban">${ACT_COLS.map(([k, label]) => {
      const items = xs.filter((x) => x.status === k);
      return `<section class="kanban__col" data-col="${k}"><h3>${label} <span class="muted">${items.length}</span></h3>${items.map(card).join("") || `<p class="small muted kanban__empty">${k === "done" ? "Здесь появится выполненное" : "Пусто"}</p>`}</section>`;
    }).join("")}</div>` : emptyState("Пока нет действий", "Откройте разбор события и нажмите «＋ В мои действия» у шага, который берёте в работу: он появится здесь с исполнителем и сроком.", `<a class="btn" href="#/radar">Открыть ленту</a>`)}
    <section class="panel reqs"><div class="panel__title">Мои обращения в банк · ${reqs.length}</div>
      ${reqs.length ? `<ul class="reqs__list">${reqs.map((x) => `<li><div><b>${esc(x.title)}${x.product ? ` · ${esc(x.product)}` : ""}</b>
          <div class="small muted">${esc(x.ticket)} · ${esc(new Date(x.created_at).toLocaleDateString("ru-RU", { day: "numeric", month: "short" }))} · ${esc(x.company_id)}${x.event_title ? ` · ${esc(short(x.event_title, 70))}` : ""}</div></div>
          <span class="pill pill--${REQ_CLS[x.status] || "watch"}">${esc(x.status_label)}</span>
          ${x.status === "accepted" ? `<span class="reqs__btns"><button class="btn btn--ghost btn--small" data-req="${x.id}" data-st="resolved">Решено</button><button class="btn btn--ghost btn--small" data-req="${x.id}" data-st="cancelled">Отозвать</button></span>` : ""}</li>`).join("")}</ul>`
        : `<p class="small muted">Обращений пока нет. В разборе события — «Обсудить с менеджером», «Заказать обратный звонок» или заявка на продукт банка.</p>`}
      <p class="small muted">В банке статус «менеджер связался» приходит из CRM; в демо обращение сохраняется со статусом «принято».</p>
      <button class="btn btn--ghost btn--small" data-newreq="manager">Обсудить с менеджером</button> <button class="btn btn--ghost btn--small" data-newreq="callback">Заказать обратный звонок</button></section>`;
  const redraw = () => renderActions(view);
  const run = (p) => p.then(redraw).catch((e) => toast(e.message, true));
  view.querySelectorAll("[data-ac]").forEach((b) => (b.onclick = () => { S.actCompany = b.dataset.ac; redraw(); }));
  view.querySelectorAll("[data-mv]").forEach((b) => (b.onclick = () => run(ACTIONS.patch(b.dataset.mv, { status: b.dataset.to }))));
  view.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => run(ACTIONS.drop(b.dataset.del))));
  view.querySelectorAll("[data-owner]").forEach((s) => (s.onchange = () => run(ACTIONS.patch(s.dataset.owner, { owner: s.value }).then(() => toast(s.value ? `Поручено: ${s.value}` : "Исполнитель снят")))));
  view.querySelectorAll("[data-due]").forEach((i) => (i.onchange = () => run(ACTIONS.patch(i.dataset.due, { due: i.value }))));
  view.querySelectorAll("[data-ics]").forEach((b) => (b.onclick = () => {
    const x = ACTIONS.get().find((z) => z.id === +b.dataset.ics);
    if (!x) return;
    if (x.due) { toast(`Срок ${fmtDay(x.due)} уже в календаре`, false, { href: "#/calendar", label: "Открыть" }); return; }
    const due = plusDays(7);
    run(ACTIONS.patch(x.id, { due }).then(() => toast(`Срок ${fmtDay(due)} добавлен в календарь`, false, { href: "#/calendar", label: "Открыть" })));
  }));
  view.querySelectorAll("[data-req]").forEach((b) => (b.onclick = () => run(ACTIONS.setRequest(b.dataset.req, b.dataset.st).then(() => toast(b.dataset.st === "resolved" ? "Обращение отмечено решённым" : "Обращение отозвано")))));
  view.querySelectorAll("[data-newreq]").forEach((b) => (b.onclick = () => openRequest(b.dataset.newreq)));
  const ia = $("#icsAll");
  if (ia) ia.onclick = async () => {
    const missing = open.filter((x) => !x.due);
    if (!missing.length) { toast("Все сроки уже в календаре", false, { href: "#/calendar", label: "Открыть" }); return; }
    const due = plusDays(7);
    try {
      for (const x of missing) await ACTIONS.patch(x.id, { due });
      toast(`${missing.length} ${plural(missing.length, "срок", "срока", "сроков")} добавлено в календарь`, false, { href: "#/calendar", label: "Открыть" });
      renderActions(view);
    } catch (e) { toast(e.message, true); }
  };
  $("#reportBtn").onclick = () => printReport(xs);
  // перетаскивание карточек между колонками (мышью; на телефоне — кнопки ← →)
  view.querySelectorAll(".kcard").forEach((c) => (c.ondragstart = (e) => { e.dataTransfer.setData("text/plain", c.dataset.tid); c.classList.add("is-drag"); }));
  view.querySelectorAll(".kanban__col").forEach((col) => {
    col.ondragover = (e) => { e.preventDefault(); col.classList.add("is-over"); };
    col.ondragleave = () => col.classList.remove("is-over");
    col.ondrop = (e) => {
      e.preventDefault(); col.classList.remove("is-over");
      const t = ACTIONS.get().find((x) => String(x.id) === e.dataTransfer.getData("text/plain"));
      if (t && t.status !== col.dataset.col) run(ACTIONS.patch(t.id, { status: col.dataset.col }));
    };
  });
}

