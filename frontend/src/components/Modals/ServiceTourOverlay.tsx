import React, { useEffect, useState } from "react";
import { useAppStore } from "../../store/useAppStore";

// ---------------------------------------------------------------- Service Tour Overlay
const TOUR_STEPS = [
  {
    hash: "#/home",
    sel: '.side-nav [data-route="radar"]',
    t: "Точка входа",
    x: "Бизнес-радар — пункт меню интернет-банка Альфа-Бизнес с пометкой «Новое» и числом важных событий.",
  },
  {
    hash: "#/home",
    sel: ".hero",
    t: "Главная",
    x: "Выручка компании и группы, что требует внимания и промо радара.",
  },
  {
    hash: "#/radar",
    sel: "#strip",
    t: "Ваши компании",
    x: "Пользователь — физлицо с доступом к нескольким компаниям. Переключение в один клик, у каждой — уровень риска.",
  },
  {
    hash: "#/radar",
    sel: ".hero .todo",
    t: "Требует внимания",
    x: "Только сильные события (значимость от 60): по замерам 1–4 риска в неделю на компанию.",
  },
  {
    hash: "#/radar",
    sel: ".feed .item",
    t: "Почему это про вас",
    x: "Оценка связи с компанией, тип источника и объяснение: какой фактор и через какой признак компании. «×» — не про мой бизнес: похожие опустятся ниже.",
  },
  {
    hash: "#/radar",
    sel: ".gauge",
    t: "Индикатор риска",
    x: "Накопленный риск за период относительно крупных компаний. Кнопка «i» объясняет расчёт.",
  },
  {
    hash: "#/radar",
    sel: "#briefBtn",
    t: "Сводка за период",
    x: "Черновик за секунду, AI-синтез с позицией банка — в фоне. Можно скачать PDF.",
  },
  {
    hash: "#/portfolio",
    sel: ".hits",
    t: "Все компании",
    x: "Одно событие — один раз, с влиянием на каждую компанию группы.",
  },
  {
    hash: "#/actions",
    sel: ".kanban, .state",
    t: "Мои действия",
    x: "Сроки, поручения ролям, перетаскивание, все сроки в календарь одним кликом, отчёт для руководителя и статусы обращений в банк.",
  },
  {
    hash: null,
    sel: "#fab",
    t: "AI-ассистент",
    x: "Вопросы о компании со ссылками на источники; история — в разделе «Чаты».",
  },
];

export const ServiceTourOverlay: React.FC = () => {
  const tourActive = useAppStore((s) => s.tourActive);
  const tourStep = useAppStore((s) => s.tourStep);
  const setTourStep = useAppStore((s) => s.setTourStep);
  const stopTour = useAppStore((s) => s.stopTour);

  const [autoPlay, setAutoPlay] = useState(false);
  const [rect, setRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  }>({ left: 300, top: 200, width: 200, height: 80 });

  useEffect(() => {
    if (!tourActive) {
      setAutoPlay(false);
      return;
    }
    const st = TOUR_STEPS[tourStep];
    if (!st) {
      stopTour();
      return;
    }
    if (st.hash && window.location.hash !== st.hash) {
      window.location.hash = st.hash;
    }
    let cancelled = false;
    const locate = async () => {
      let el: Element | null = null;
      for (let k = 0; k < 25; k++) {
        el = document.querySelector(st.sel);
        if (el) break;
        await new Promise((r) => setTimeout(r, 150));
      }
      if (cancelled) return;
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        await new Promise((r) => setTimeout(r, 250));
        if (cancelled) return;
        const r = el.getBoundingClientRect();
        setRect({
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height,
        });
      } else {
        setRect({
          left: window.innerWidth / 2 - 100,
          top: window.innerHeight / 2 - 40,
          width: 200,
          height: 80,
        });
      }
    };
    locate();
    return () => {
      cancelled = true;
    };
  }, [tourActive, tourStep, stopTour]);

  useEffect(() => {
    if (!tourActive || !autoPlay) return;
    const timer = setInterval(() => {
      setTourStep(tourStep + 1);
    }, 4500);
    return () => clearInterval(timer);
  }, [tourActive, autoPlay, tourStep, setTourStep]);

  if (!tourActive) return null;
  const st = TOUR_STEPS[tourStep];
  if (!st) return null;

  const below = rect.top + rect.height + 190 < window.innerHeight;

  return (
    <div id="tour" className="tour">
      <div
        className="tour__hole"
        style={{
          left: rect.left - 6,
          top: rect.top - 6,
          width: rect.width + 12,
          height: rect.height + 12,
        }}
      />
      <div
        className="tour__pop"
        style={{
          left: Math.max(12, Math.min(rect.left, window.innerWidth - 372)),
          top: below ? rect.top + rect.height + 14 : Math.max(12, rect.top - 184),
        }}
      >
        <div className="small muted">
          Шаг {tourStep + 1} из {TOUR_STEPS.length}
        </div>
        <b>{st.t}</b>
        <p>{st.x}</p>
        <div className="tour__btns">
          <button className="btn btn--ghost btn--small" type="button" onClick={stopTour}>
            Закрыть
          </button>
          <span style={{ flex: 1 }} />
          {tourStep > 0 && (
            <button
              className="btn btn--ghost btn--small"
              type="button"
              onClick={() => setTourStep(tourStep - 1)}
            >
              ←
            </button>
          )}
          <button
            className="btn btn--ghost btn--small"
            type="button"
            onClick={() => setAutoPlay(!autoPlay)}
          >
            {autoPlay ? "❚❚ Пауза" : "▶ Авто"}
          </button>
          <button
            className="btn btn--small"
            type="button"
            onClick={() =>
              tourStep === TOUR_STEPS.length - 1 ? stopTour() : setTourStep(tourStep + 1)
            }
          >
            {tourStep === TOUR_STEPS.length - 1 ? "Готово" : "Далее →"}
          </button>
        </div>
      </div>
    </div>
  );
};
