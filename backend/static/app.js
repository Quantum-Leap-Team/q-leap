/* Frontend: Альфа-Бизнес · Новостная аналитика
   Single-page vanilla JS. Зависимости: никаких.
*/

const API_BASE = ""; // относительные URL, т.к. фронт и API на одном хосте

let selectedCompany = null;
let selectedNewsText = null;

// ---------------- Toast ----------------

function toast(msg, isError = false) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.className = "toast toast--show" + (isError ? " toast--error" : "");
  setTimeout(() => { el.className = "toast"; }, 3500);
}

// ---------------- Companies ----------------

async function loadCompanies(query = "", sizeBand = "large") {
  const list = document.getElementById("companyList");
  list.innerHTML = "<div class='company-item__meta'>Загрузка...</div>";
  try {
    const params = new URLSearchParams({ limit: "30" });
    if (sizeBand) params.set("size_band", sizeBand);
    const r = await fetch(`${API_BASE}/api/companies?${params}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    if (!data.items || data.items.length === 0) {
      list.innerHTML = "<div class='company-item__meta'>Ничего не найдено</div>";
      return;
    }
    let items = data.items;
    if (query) {
      const q = query.toLowerCase();
      items = items.filter(it =>
        it.synthetic_u.toLowerCase().includes(q) ||
        (it.okved_name || "").toLowerCase().includes(q) ||
        (it.sector || "").toLowerCase().includes(q) ||
        (it.region || "").toLowerCase().includes(q)
      );
    }
    list.innerHTML = items.map(it => `
      <div class="company-item" data-uid="${it.synthetic_u}">
        <div class="company-item__id">${it.synthetic_u}</div>
        <div class="company-item__meta">
          ${(it.sector || "?").replace(/^[A-Z]\.\s*/, "")} · ${it.size_band} · ${it.region || ""}
        </div>
      </div>
    `).join("");
    list.querySelectorAll(".company-item").forEach(el => {
      el.addEventListener("click", () => selectCompany(el.dataset.uid));
    });
  } catch (e) {
    list.innerHTML = `<div class='company-item__meta'>Ошибка: ${e.message}</div>`;
  }
}

async function selectCompany(uid) {
  // Подсветка в списке
  document.querySelectorAll(".company-item").forEach(el => {
    el.classList.toggle("company-item--active", el.dataset.uid === uid);
  });

  try {
    const r = await fetch(`${API_BASE}/api/companies/${uid}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    selectedCompany = data;
    renderCompanyDetails(data);
    document.getElementById("companyBadge").textContent =
      `${data.SYNTHETIC_U} · ${(data.sector || "?").replace(/^[A-Z]\.\s*/, "")} · ${data.size_band || "?"}`;
    updateGenerateButton();
  } catch (e) {
    toast(`Ошибка загрузки профиля: ${e.message}`, true);
  }
}

function renderCompanyDetails(c) {
  const el = document.getElementById("companyDetails");
  const products = (c.alpha_products || []).map(p => `<span class="product-tag">${p}</span>`).join("");
  el.innerHTML = `
    <div class="details__title">${c.SYNTHETIC_U}</div>
    <div class="detail-row"><span class="detail-row__label">Тип клиента</span>
      <span class="detail-row__value">${c.CL_TYPE || "—"}</span></div>
    <div class="detail-row"><span class="detail-row__label">Сектор</span>
      <span class="detail-row__value">${c.sector || "—"}</span></div>
    <div class="detail-row"><span class="detail-row__label">Размер</span>
      <span class="detail-row__value">${c.size_band || "—"}</span></div>
    <div class="detail-row"><span class="detail-row__label">ОКВЭД</span>
      <span class="detail-row__value">${c.MAINOKVED_NAME || "—"}</span></div>
    <div class="detail-row"><span class="detail-row__label">Регион</span>
      <span class="detail-row__value">${c.REGION || "—"}, ${c.CITY || ""}</span></div>
    <div class="detail-row"><span class="detail-row__label">Выручка</span>
      <span class="detail-row__value">${c.REVENUE_COMPANY ? Number(c.REVENUE_COMPANY).toLocaleString("ru-RU") + " ₽" : "—"}</span></div>
    <div class="detail-row"><span class="detail-row__label">Сотрудники (ФНС)</span>
      <span class="detail-row__value">${c.AMOUNT_WORKERS_FNS_GRADATION || "—"}</span></div>

    <div class="details__section">
      <div class="details__section-title">Продукты Альфа-Банка</div>
      <div>${products || "<span style='color:#999'>нет</span>"}</div>
    </div>

    <div class="details__section">
      <div class="details__section-title">Платежи</div>
      <div class="detail-row"><span class="detail-row__label">Входящие</span>
        <span class="detail-row__value">${c.incoming_total_amt ? Number(c.incoming_total_amt).toLocaleString("ru-RU", {maximumFractionDigits:0}) + " ₽" : "—"}</span></div>
      <div class="detail-row"><span class="detail-row__label">Исходящие</span>
        <span class="detail-row__value">${c.outgoing_total_amt ? Number(c.outgoing_total_amt).toLocaleString("ru-RU", {maximumFractionDigits:0}) + " ₽" : "—"}</span></div>
      <div class="detail-row"><span class="detail-row__label">Контрагентов</span>
        <span class="detail-row__value">${(c.outgoing_unique_beneficiaries || 0) + (c.incoming_unique_payers || 0)}</span></div>
    </div>

    <div class="details__section">
      <div class="details__section-title">Связанные физлица</div>
      <div class="detail-row"><span class="detail-row__label">Всего</span>
        <span class="detail-row__value">${c.persons_count || 0}</span></div>
    </div>
  `;
}

// ---------------- News ----------------

async function loadNews() {
  const el = document.getElementById("newsList");
  el.innerHTML = "Загрузка RSS...";
  try {
    const r = await fetch(`${API_BASE}/api/news?limit=15`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    if (!data.items || data.items.length === 0) {
      el.innerHTML = "<div class='news-item__source'>Нет новостей. Запустите RSS-парсер.</div>";
      return;
    }
    el.innerHTML = data.items.map(it => `
      <div class="news-item" data-text="${escapeHtml(it.title + ". " + (it.summary || "").slice(0, 300))}">
        <div class="news-item__source">${it.source_tag} · ${it.published || ""}</div>
        ${it.title}
      </div>
    `).join("");
    el.querySelectorAll(".news-item").forEach(n => {
      n.addEventListener("click", () => {
        document.getElementById("eventText").value = n.dataset.text;
        selectedNewsText = n.dataset.text;
        toast("Событие выбрано");
      });
    });
  } catch (e) {
    el.innerHTML = `<div class='news-item__source'>Ошибка: ${e.message}</div>`;
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

// ---------------- Generate insight ----------------

function updateGenerateButton() {
  const btn = document.getElementById("generateBtn");
  btn.disabled = !selectedCompany;
}

async function generateInsight() {
  if (!selectedCompany) {
    toast("Выберите компанию", true);
    return;
  }
  const eventText = document.getElementById("eventText").value.trim();
  const btn = document.getElementById("generateBtn");
  const panel = document.getElementById("insightPanel");

  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span>Генерация...';

  panel.innerHTML = `
    <div class="insight-empty">
      <div class="insight-empty__icon">⏳</div>
      <div class="insight-empty__text">
        Пайплайн работает: retrieval → filter → LLM-генерация → проверка → подбор продукта.<br>
        Это может занять 30–60 секунд.
      </div>
    </div>
  `;

  try {
    const r = await fetch(`${API_BASE}/api/insights`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company_id: selectedCompany.SYNTHETIC_U,
        event_text: eventText || null,
      }),
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw new Error(err.detail || `HTTP ${r.status}`);
    }
    const data = await r.json();
    renderInsight(data);
    toast(`Готово за ${data.total_elapsed_sec} сек · ${data.total_cost_rub} ₽`);
  } catch (e) {
    panel.innerHTML = `
      <div class="insight-empty">
        <div class="insight-empty__icon">⚠️</div>
        <div class="insight-empty__text">Ошибка: ${escapeHtml(e.message)}</div>
      </div>
    `;
    toast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.innerHTML = "Сгенерировать инсайт";
  }
}

function renderInsight(data) {
  const panel = document.getElementById("insightPanel");
  const v = data.verification || {};
  const p = data.recommended_product || {};
  const llmInfo = (data.llm_calls || []).map(c =>
    `${c.node}: ${c.mock ? "mock" : "real"}${c.cached ? " (cached)" : ""} ${c.cost_rub_est}₽`
  ).join(" · ");

  const verificationHtml = Object.keys(v).length ? `
    <div class="verification ${v.is_consistent === false ? "verification--warn" : ""}">
      <div class="verification__icon">${v.is_consistent === false ? "⚠️" : "✓"}</div>
      <div>
        <div class="verification__title">
          ${v.is_consistent === false ? "Найдено противоречие с аналитикой банка" : "Согласуется с аналитикой банка"}
        </div>
        <div class="verification__detail">
          Уверенность: ${v.confidence || "—"}
          ${v.contradiction_text ? "<br>Противоречие: " + escapeHtml(v.contradiction_text) : ""}
          ${v.age_warning ? "<br>" + escapeHtml(v.age_warning) : ""}
        </div>
      </div>
    </div>
  ` : "";

  const productHtml = Object.keys(p).length ? `
    <div class="product-card">
      <div class="product-card__icon">🏦</div>
      <div class="product-card__body">
        <div class="product-card__name">${escapeHtml(p.product || "—")}</div>
        <div class="product-card__reason">${escapeHtml(p.reason || "")}</div>
        <span class="product-card__priority product-card__priority--${p.priority || "medium"}">
          ${p.priority || "medium"}${p.cross_sell ? " · cross-sell" : ""}
        </span>
      </div>
    </div>
  ` : "";

  panel.innerHTML = `
    <div class="insight-card">
      <div class="insight-card__header">
        <div class="insight-card__title">Инсайт для ${data.company_id}</div>
        <span class="insight-card__badge">${data.event_text ? "событие" : "профиль"}</span>
      </div>
      <div class="insight-card__body">${escapeHtml(data.insight || "(пусто)")}</div>
      <div class="insight-card__meta">
        <div class="insight-card__meta-item">
          <span class="insight-card__meta-label">Время</span>
          <span class="insight-card__meta-value">${data.total_elapsed_sec || "?"} сек</span>
        </div>
        <div class="insight-card__meta-item">
          <span class="insight-card__meta-label">Стоимость</span>
          <span class="insight-card__meta-value">${data.total_cost_rub || 0} ₽</span>
        </div>
        <div class="insight-card__meta-item">
          <span class="insight-card__meta-label">LLM</span>
          <span class="insight-card__meta-value">${(data.llm_calls || []).length} вызовов</span>
        </div>
        ${data.errors && data.errors.length ? `
        <div class="insight-card__meta-item">
          <span class="insight-card__meta-label">Ошибки</span>
          <span class="insight-card__meta-value">${data.errors.length}</span>
        </div>` : ""}
      </div>
      ${llmInfo ? `<div style="margin-top:8px;font-size:11px;color:#999;">${escapeHtml(llmInfo)}</div>` : ""}
    </div>

    ${verificationHtml}
    ${productHtml}

    ${data.event_text ? `
    <div style="background:#F8F8F8;border-radius:8px;padding:12px;font-size:12px;color:#666;">
      <strong>Событие:</strong> ${escapeHtml(data.event_text)}
    </div>` : ""}
  `;
}

// ---------------- Init ----------------

document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("generateBtn").addEventListener("click", generateInsight);
  document.getElementById("companySearch").addEventListener("input", e => {
    const size = document.getElementById("companySize").value;
    loadCompanies(e.target.value, size);
  });
  document.getElementById("companySize").addEventListener("change", e => {
    const q = document.getElementById("companySearch").value;
    loadCompanies(q, e.target.value);
  });

  loadCompanies("", "large");
  loadNews();
});
