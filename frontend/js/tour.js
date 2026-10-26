/* Тур по сервису для жюри. */
// ---------------------------------------------------------------- тур по сервису для жюри
// Подсвечивает элемент и объясняет его; «Авто» листает шаги сам.
const TOUR = {
  steps: [
    { hash: "#/home", sel: '.side-nav [data-route="radar"]', t: "Точка входа", x: "Бизнес-радар — пункт меню интернет-банка Альфа-Бизнес с пометкой «Новое» и числом важных событий." },
    { hash: "#/home", sel: ".hero", t: "Главная", x: "Выручка компании и группы, что требует внимания и промо радара." },
    { hash: "#/radar", sel: "#strip", t: "Ваши компании", x: "Пользователь — физлицо с доступом к нескольким компаниям. Переключение в один клик, у каждой — уровень риска." },
    { hash: "#/radar", sel: ".hero .todo", t: "Требует внимания", x: "Только сильные события (значимость от 60): по замерам 1–4 риска в неделю на компанию." },
    { hash: "#/radar", sel: ".feed .item", t: "Почему это про вас", x: "Оценка связи с компанией, тип источника и объяснение: какой фактор и через какой признак компании. «×» — не про мой бизнес: похожие опустятся ниже." },
    { hash: "#/radar", sel: ".gauge", t: "Индикатор риска", x: "Накопленный риск за период относительно крупных компаний. Кнопка «i» объясняет расчёт." },
    { hash: "#/radar", sel: "#briefBtn", t: "Сводка за период", x: "Черновик за секунду, AI-синтез с позицией банка — в фоне. Можно скачать PDF." },
    { hash: "#/portfolio", sel: ".hits", t: "Все компании", x: "Одно событие — один раз, с влиянием на каждую компанию группы." },
    { hash: "event", sel: ".imap", t: "Карта влияния", x: "Событие → фактор → признак компании → эффект: как новость доходит до бизнеса." },
    { hash: "event", sel: ".whatif", t: "Что если", x: "Калькулятор допущений: двигайте ставку и курс, подставьте свой долг и импорт — эффект в рублях." },
    { hash: "event", sel: "[data-act]", t: "Мои действия", x: "Любой шаг из разбора — в доску «сделать → в работе → готово» с исполнителем и сроком; обращение к менеджеру с сообщением по разбору." },
    { hash: "#/actions", sel: ".kanban, .state", t: "Мои действия", x: "Сроки, поручения ролям, перетаскивание, все сроки в календарь одним файлом, отчёт для руководителя и статусы обращений в банк." },
    { hash: "event", sel: ".ins-side", t: "Трассировка", x: "Уверенность, цепочка контрагентов и «Как агент пришёл к выводу»: план, инструменты, критик." },
    { hash: null, sel: "#fab", t: "AI-ассистент", x: "Вопросы о компании со ссылками на источники; история — в разделе «Чаты»." },
  ],
  i: 0, timer: null,
  start() { this.i = 0; this.show(); },
  stop() { clearInterval(this.timer); this.timer = null; const o = $("#tour"); if (o) o.remove(); },
  async show() {
    const st = this.steps[this.i];
    if (!st) return this.stop();
    if (st.hash === "event") {
      const first = S.feed && S.feed.items[0];
      if (first && !location.hash.startsWith("#/event/") && !location.hash.startsWith("#/insight/")) location.hash = `#/event/${first.event.id}`;
    } else if (st.hash && location.hash !== st.hash) location.hash = st.hash;
    let el = null;
    for (let k = 0; k < 40 && !(el = document.querySelector(st.sel)); k++) await new Promise((r) => setTimeout(r, 200));
    let o = $("#tour");
    if (!o) { o = document.createElement("div"); o.id = "tour"; o.className = "tour"; document.body.appendChild(o); }
    if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
    await new Promise((r) => setTimeout(r, 350));
    const r = el ? el.getBoundingClientRect() : { left: innerWidth / 2 - 100, top: innerHeight / 2 - 40, width: 200, height: 80 };
    const below = r.top + r.height + 190 < innerHeight;
    o.innerHTML = `<div class="tour__hole" style="left:${r.left - 6}px;top:${r.top - 6}px;width:${r.width + 12}px;height:${r.height + 12}px"></div>
      <div class="tour__pop" style="left:${Math.max(12, Math.min(r.left, innerWidth - 372))}px;top:${below ? r.top + r.height + 14 : Math.max(12, r.top - 184)}px">
        <div class="small muted">Шаг ${this.i + 1} из ${this.steps.length}</div><b>${esc(st.t)}</b><p>${esc(st.x)}</p>
        <div class="tour__btns"><button class="btn btn--ghost btn--small" data-t="stop">Закрыть</button><span style="flex:1"></span>
          ${this.i ? `<button class="btn btn--ghost btn--small" data-t="prev">←</button>` : ""}
          <button class="btn btn--ghost btn--small" data-t="auto">${this.timer ? "❚❚ Пауза" : "▶ Авто"}</button>
          <button class="btn btn--small" data-t="next">${this.i === this.steps.length - 1 ? "Готово" : "Далее →"}</button></div></div>`;
    o.querySelectorAll("[data-t]").forEach((b) => (b.onclick = () => {
      const a = b.dataset.t;
      if (a === "stop") this.stop();
      else if (a === "prev") { this.i--; this.show(); }
      else if (a === "next") { this.i++; this.show(); }
      else if (a === "auto") { if (this.timer) { clearInterval(this.timer); this.timer = null; } else this.timer = setInterval(() => { this.i++; this.show(); }, 5000); this.show(); }
    }));
  },
};

