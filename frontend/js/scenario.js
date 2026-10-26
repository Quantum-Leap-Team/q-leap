/* Сценарий для эксперта: живой поток тестовых новостей через настоящий конвейер (POST /api/v2/scenario/start). */
const SCENARIO = {
  timer: null, seen: -1,
  status: { waiting: ["Ожидает", "muted"], processing: ["Обрабатывается", "watch"], ready: ["Разбор готов", "opportunity"],
    merged: ["Повтор — склеен", "muted"], noise: ["Не про бизнес", "muted"], error: ["Ошибка", "risk"] },

  async open() {
    openDrawer(`<h2>Сценарий для эксперта</h2>
      <p class="small">За ~30 секунд в систему поступят тестовые новости, составленные под темы ваших компаний,
      новость не про бизнес и повтор первой новости из другого источника. Каждая проходит тот же путь, что новость из RSS:
      классификация → склейка повторов → значимость для каждой компании → разбор. Важность и выводы не заданы заранее —
      их считает система; журнал шагов показан ниже, лента обновляется сама.</p>
      <p class="small muted">Новости помечены «Тестовый источник» и видны, пока включены демо-события.</p>
      <div class="actions"><button class="btn" id="scStart" type="button">Запустить сценарий</button>
        <button class="act" id="scStop" type="button" hidden>Завершить</button></div>
      <div id="scBox" aria-live="polite"></div>`);
    $("#scStart").onclick = () => this.start();
    $("#scStop").onclick = () => this.stop();
    this.paint((await api("/api/v2/scenario")).session);
    this.poll();
  },

  async start() {
    S.demo = true;  // тестовые новости — демо-события
    this.seen = -1;
    this.paint(await api("/api/v2/scenario/start", { method: "POST", body: { role: S.role } }));
    this.poll();
  },

  async stop() {
    await api("/api/v2/scenario/stop", { method: "POST", body: {} });
    this.paint(null); this.refreshFeed();
  },

  poll() {
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      if (!$("#scBox")) return;  // окно закрыто — опрос не нужен
      const s = (await api("/api/v2/scenario")).session;
      this.paint(s);
      if (s && s.running) this.poll();
    }, 1500);
  },

  refreshFeed() {
    S.feed = null;
    if ((location.hash || "").startsWith("#/radar")) route();
  },

  paint(s) {
    const box = $("#scBox");
    if (!box) return;
    $("#scStart").textContent = s ? "Повторить сценарий" : "Запустить сценарий";
    $("#scStop").hidden = !s;
    if (!s) { box.innerHTML = ""; return; }
    if (s.arrived !== this.seen) { this.seen = s.arrived; this.refreshFeed(); }
    box.innerHTML = `<p class="small"><b>${s.arrived} из ${s.total}</b> новостей поступило${s.running ? " · идёт обработка…" : " · сценарий завершён"}</p>
      <ol class="sc-list">${s.items.map((it) => {
        const [label, cls] = this.status[it.status] || [it.status, "muted"];
        const link = it.insight_id ? `<a href="#/insight/${esc(it.insight_id)}" data-close>Открыть разбор</a>` : "";
        return `<li class="sc-item sc-item--${esc(it.status)}">
          <div class="sc-item__head"><span class="impact impact--${cls}">${esc(label)}</span><b>${esc(it.title)}</b></div>
          ${it.steps.length ? `<ul class="sc-steps">${it.steps.map((st) => `<li class="${st.ok ? "" : "risk"}"><span class="muted">${esc(st.t)}</span> ${esc(st.text)}</li>`).join("")}</ul>` : `<div class="small muted">поступит через ${Math.max(0, Math.round(it.due_sec - s.elapsed_sec))} с</div>`}
          ${link}</li>`;
      }).join("")}</ol>`;
    box.querySelectorAll("[data-close]").forEach((a) => (a.onclick = closeDrawer));
  },
};
