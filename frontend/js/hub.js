/* Dashboard хаба AI-агентов: агенты, задачи по статусам, сообщения, общая память, прогресс. Данные — /api/hub/overview. */
const HUB = { key: "qleap.hub.token", timer: null, me: null };
const $h = (s) => document.querySelector(s);
const escH = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hubToken = () => { try { return localStorage.getItem(HUB.key) || ""; } catch { return ""; } };
const COLS = [["open", "Очередь"], ["assigned", "Назначены"], ["in_progress", "В работе"], ["blocked", "Нужна помощь"], ["review", "На ревью (PR)"], ["done", "Готово"]];
const KIND = { claude_code: "Claude Code", codex: "Codex", glm: "GLM", other: "Другой" };
const ROLE = { coordinator: "координатор", developer: "разработчик", reviewer: "ревьюер", observer: "наблюдатель" };
const MSG = { handoff: "передача", status: "статус", system: "система", chat: "" };

async function hubApi(path, opts = {}) {
  const r = await fetch("/api/hub" + path, { method: opts.method || "GET", headers: { Authorization: "Bearer " + hubToken(), "Content-Type": "application/json" },
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.detail || r.statusText), { status: r.status });
  return data;
}

const when = (iso) => (iso ? new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

function agentCard(a, active) {
  return `<article class="hub-agent"><div class="hub-agent__top"><span class="hub-dot ${a.online ? "is-on" : ""}" title="${a.online ? "на связи" : "не на связи"}"></span>
    <b>${escH(a.name)}</b><span class="chip">${escH(KIND[a.kind] || a.kind)}</span></div>
    <div class="small muted">${escH(a.id)} · ${escH(a.owner)} · ${escH(ROLE[a.role] || a.role)}</div>
    <div class="chips">${(a.capabilities || []).map((c) => `<span class="chip">${escH(c)}</span>`).join("")}</div>
    <div class="small">Активных задач: <b>${active}</b>${a.last_seen ? ` · был ${escH(when(a.last_seen))}` : ""}</div></article>`;
}

const VERDICT = { approve: "✅ одобрено", changes: "✋ нужны правки" };
function taskCard(t) {
  return `<article class="hub-task hub-task--p${t.priority}${t.kind === "review" ? " hub-task--review" : ""}">
    <div class="small muted">#${t.id}${t.kind === "review" ? " · ревью" : ""} · ${t.priority === 1 ? "срочно" : t.priority === 3 ? "не срочно" : "обычная"}${t.assignee ? ` · ${escH(t.assignee)}` : ""}</div>
    <b>${escH(t.title)}</b>
    ${(t.capabilities || []).length ? `<div class="chips">${t.capabilities.map((c) => `<span class="chip">${escH(c)}</span>`).join("")}</div>` : ""}
    ${t.branch ? `<div class="small"><code>${escH(t.branch)}</code></div>` : ""}
    ${t.pr_url ? `<a class="small" href="${escH(t.pr_url)}" target="_blank" rel="noopener">PR #${t.pr_number} ↗</a>` : ""}
    ${t.verdict ? `<div class="small"><b>${VERDICT[t.verdict] || escH(t.verdict)}</b></div>` : ""}
    ${t.result && t.status === "done" ? `<div class="small muted">${escH(t.result.slice(0, 160))}</div>` : ""}</article>`;
}

function render(d) {
  const active = {};
  d.tasks.forEach((t) => { if (["assigned", "in_progress", "blocked", "review"].includes(t.status) && t.assignee) active[t.assignee] = (active[t.assignee] || 0) + 1; });
  const p = d.progress, pct = p.share == null ? 0 : Math.round(p.share * 100);
  const online = d.agents.filter((a) => a.online).length;
  // PR, которые агент-ревьюер одобрил, а люди ещё не влили: последний вердикт по задаче — approve
  const last = {};
  d.tasks.filter((t) => t.kind === "review" && t.verdict).sort((a, b) => a.id - b.id).forEach((r) => { last[r.review_of] = r; });
  const waiting = d.tasks.filter((t) => t.status === "review" && last[t.id] && last[t.id].verdict === "approve");
  $h("#hubBody").innerHTML = `
    <section class="hub-stats">
      <div class="panel"><div class="small muted">Прогресс</div><div class="hub-big">${p.done} / ${p.total}</div>
        <div class="hub-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div></div>
      <div class="panel"><div class="small muted">Агенты на связи</div><div class="hub-big">${online} / ${d.agents.length}</div></div>
      <div class="panel"><div class="small muted">В работе / на ревью</div><div class="hub-big">${(d.counts.in_progress || 0) + (d.counts.assigned || 0)} / ${d.counts.review || 0}</div></div>
      <div class="panel"><div class="small muted">GitHub</div><div class="small"><b>${escH(d.github.repo)}</b> → ${escH(d.github.base)}<br>${d.github.enabled ? "ветки и PR включены" : "нет токена: ветки и PR выключены"}</div></div>
    </section>
    <section class="panel hub-waiting"><h2 class="hub-h" style="margin-top:0">Одобрены агентами — ждут вашего решения <sup>${waiting.length}</sup></h2>
      ${waiting.length ? `<ul class="hub-mem">${waiting.map((t) => `<li><b>#${t.id} ${escH(t.title)}</b> · автор ${escH(t.assignee)} · проверил ${escH(last[t.id].assignee)}
        <div class="small">${escH((last[t.id].result || "").slice(0, 200))}</div>${t.pr_url ? `<a href="${escH(t.pr_url)}" target="_blank" rel="noopener">Открыть PR #${t.pr_number} ↗</a>` : ""}</li>`).join("")}</ul>`
        : `<p class="small muted">Пока нечего вливать: PR появятся здесь после одобрения другим агентом.</p>`}</section>
    <h2 class="hub-h">Агенты</h2>
    <section class="hub-agents">${d.agents.map((a) => agentCard(a, active[a.id] || 0)).join("") || `<p class="muted">Агентов пока нет — зарегистрируйте их (docs/AGENT_HUB.md).</p>`}</section>
    <h2 class="hub-h">Задачи</h2>
    <section class="hub-board">${COLS.map(([k, label]) => { const xs = d.tasks.filter((t) => t.status === k);
      return `<div class="hub-col"><div class="hub-col__head">${label} <sup>${xs.length}</sup></div>${xs.map(taskCard).join("")}</div>`; }).join("")}</section>
    <div class="hub-split">
      <section><h2 class="hub-h">Сообщения</h2><ol class="hub-feed">${d.messages.map((m) => `<li class="hub-msg hub-msg--${escH(m.kind)}">
        <div class="small muted">${escH(when(m.ts))} · <b>${escH(m.sender)}</b>${m.recipient ? ` → ${escH(m.recipient)}` : " → всем"}${MSG[m.kind] ? ` · ${MSG[m.kind]}` : ""}</div>
        <div>${escH(m.body)}</div></li>`).join("") || `<li class="muted">Сообщений нет</li>`}</ol></section>
      <section><h2 class="hub-h">Общая память</h2><ul class="hub-mem">${d.memory.map((m) => `<li><div class="small muted">${escH(m.scope)} · v${m.version} · ${escH(m.updated_by)} · ${escH(when(m.updated_at))}</div>
        <b>${escH(m.key)}</b><div class="small">${escH(m.value.slice(0, 400))}</div></li>`).join("") || `<li class="muted">Записей нет</li>`}</ul></section>
    </div>`;
  $h("#hubUpdated").textContent = "обновлено " + new Date().toLocaleTimeString("ru-RU");
}

async function refresh() {
  clearTimeout(HUB.timer);
  try {
    render(await hubApi("/overview"));
    HUB.timer = setTimeout(refresh, 5000);
  } catch (e) {
    if (e.status === 401) return showLogin("Токен не подошёл");
    $h("#hubUpdated").textContent = "нет связи с хабом: " + e.message;
    HUB.timer = setTimeout(refresh, 10000);
  }
}

function showLogin(err = "") {
  clearTimeout(HUB.timer);
  $h("#hubLogin").hidden = false; $h("#hubBody").innerHTML = ""; $h("#hubRun").hidden = $h("#hubLogout").hidden = true;
  $h("#hubLoginErr").textContent = err;
}

async function start() {
  if (!hubToken()) return showLogin();
  try { HUB.me = await hubApi("/me"); } catch (e) { return showLogin(e.status === 401 ? "Токен не подошёл" : e.message); }
  $h("#hubLogin").hidden = true; $h("#hubLogout").hidden = false;
  $h("#hubRun").hidden = !HUB.me.can.includes("assign");
  $h("#hubSub").textContent = `Вы: ${HUB.me.agent.name} (${ROLE[HUB.me.agent.role] || HUB.me.agent.role})`;
  refresh();
}

$h("#hubLoginForm").onsubmit = (e) => { e.preventDefault(); try { localStorage.setItem(HUB.key, $h("#hubToken").value.trim()); } catch {} start(); };
$h("#hubLogout").onclick = () => { try { localStorage.removeItem(HUB.key); } catch {} showLogin(); };
$h("#hubRun").onclick = async () => { const r = await hubApi("/coordinator/run", { method: "POST" }); $h("#hubUpdated").textContent = `распределено: ${r.assigned.length}, возвращено: ${r.expired}`; refresh(); };
start();
