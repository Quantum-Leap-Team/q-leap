import React, { useEffect, useState } from "react";
import { useAppStore } from "../../store/useAppStore";

// ---------------------------------------------------------------- Service Tour Overlay
const TOUR_STEPS = [
  {
    hash: "#/radar",
    sel: '.side-nav [data-route="radar"]',
    t: "Бизнес-радар",
    x: "Главный экран мониторинга: важные события, риски и возможности под профиль вашей компании.",
  },
  {
    hash: "#/radar",
    sel: "#companyToggle",
    t: "Переключение компаний",
    x: "Переключайтесь между компаниями в один клик. Для собственника доступен сводный режим холдинга.",
  },
  {
    hash: "#/radar",
    sel: "#radar-priorities",
    t: "Главное за период",
    x: "Сводка ключевых рисков, возможностей, кнопка готовой сводки и ближайшее важное событие из календаря.",
  },
  {
    hash: "#/radar",
    sel: ".radar-bar",
    t: "Поиск и фильтры",
    x: "Отбирайте события по ключевым словам, категории (риски, возможности, избранное) и периоду.",
  },
  {
    hash: "#/radar",
    sel: ".feed .item",
    t: "Карточка события",
    x: "Сразу видна суть влияния на бизнес. Можно добавить в избранное, уточнить у AI или открыть полный разбор.",
  },
  {
    hash: "#/actions",
    sel: ".kanban, .state",
    t: "Мои действия",
    x: "Поручения из разборов с исполнителями и сроками, перетаскивание по статусам и обращения в банк.",
  },
  {
    hash: "#/calendar",
    sel: ".cal-toolbar, .cal-page",
    t: "Деловой календарь",
    x: "Сроки вступления законов в силу, заседания ЦБ и дедлайны задач. Можно выгрузить в .ics.",
  },
  {
    hash: "#/history",
    sel: ".radar-bar, .hist",
    t: "История отчётов",
    x: "Все разборы новостей и сводки за период сохраняются автоматически — любой отчёт можно открыть снова или скачать в PDF.",
  },
  {
    hash: null,
    sel: "#fab",
    t: "AI-ассистент",
    x: "Задавайте любые вопросы по компании и новостям со ссылками на источники; история — в разделе «Чаты».",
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
    let activeEl: Element | null = null;
    const syncRect = () => {
      if (!activeEl || cancelled) return;
      const r = activeEl.getBoundingClientRect();
      setRect({
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height,
      });
    };
    const locate = async () => {
      if (st.hash) {
        await new Promise((r) => setTimeout(r, 80));
      }
      let el: Element | null = null;
      for (let k = 0; k < 25; k++) {
        const candidate = document.querySelector(st.sel);
        if (candidate) {
          const cr = candidate.getBoundingClientRect();
          if (cr.width > 0 && cr.height > 0) {
            el = candidate;
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 120));
      }
      if (cancelled) return;
      if (el) {
        activeEl = el;
        el.scrollIntoView({ block: "center", behavior: "auto" });
        requestAnimationFrame(syncRect);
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
    window.addEventListener("scroll", syncRect, true);
    window.addEventListener("resize", syncRect);
    return () => {
      cancelled = true;
      window.removeEventListener("scroll", syncRect, true);
      window.removeEventListener("resize", syncRect);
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
