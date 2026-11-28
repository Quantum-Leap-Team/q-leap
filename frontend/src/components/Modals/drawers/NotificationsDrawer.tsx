import { Mail, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { daysTo, fmtDateTime, plural, short } from "../../../utils/format";
import { useAppStore } from "../../../store/useAppStore";

// Компактный тёмный поповер уведомлений: ~треть экрана внизу справа,
// без модального фона — ленту под ним можно листать и кликать как обычно.
export function NotificationsPopover() {
  const deliveryPrefs = useAppStore((state) => state.deliveryPrefs);
  const openDrawer = useAppStore((state) => state.openDrawer);
  const showToast = useAppStore((state) => state.showToast);
  const notes = useAppStore((state) => state.notes);
  const clearNotes = useAppStore((state) => state.clearNotes);
  const tasks = useAppStore((state) => state.tasks);
  const pendingInsights = useAppStore((state) => state.pendingInsights);
  const closeDrawer = useAppStore((state) => state.closeDrawer);
  const popRef = useRef<HTMLDivElement>(null);

  // Привязка к колокольчику: поповер «падает» из кнопки, как AI-тултип
  useEffect(() => {
    const align = () => {
      const el = popRef.current;
      const bell = document.getElementById("bellBtn");
      if (!el) return;
      if (bell) {
        const r = bell.getBoundingClientRect();
        el.style.top = `${Math.round(r.bottom + 6)}px`;
        // левый край панели — у левого края колокольчика, раскрывается вправо
        const w = el.offsetWidth;
        el.style.left = `${Math.max(
          8,
          Math.min(Math.round(r.left), Math.round(window.innerWidth - w - 8))
        )}px`;
        el.style.bottom = "auto";
        el.style.right = "auto";
      }
    };
    align();
    window.addEventListener("resize", align);
    return () => window.removeEventListener("resize", align);
  }, []);

  // Клик мимо поповера (и мимо колокольчика) закрывает его
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (popRef.current?.contains(t) || t.closest("#bellBtn")) return;
      closeDrawer();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [closeDrawer]);

  const pendingList = Object.entries(pendingInsights);
  const due = tasks
    .filter((x) => x.status !== "done" && x.due && daysTo(x.due) <= 3)
    .slice(0, 5);
  const delivActive = deliveryPrefs.telegramEnabled || deliveryPrefs.emailEnabled;

  return (
    <div className="notes-pop" ref={popRef} role="dialog" aria-label="Уведомления">
      <div className="notes-pop__head">
        <b>Уведомления</b>
        <button
          className="notes-pop__close"
          type="button"
          aria-label="Закрыть"
          onClick={closeDrawer}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      <div className="notes-pop__row">
        <span className="notes-pop__row-text">
          {delivActive
            ? `Утренняя сводка в ${deliveryPrefs.briefTime}${
                deliveryPrefs.telegramEnabled
                  ? ` · Telegram ${deliveryPrefs.telegramHandle}`
                  : ""
              }`
            : "Утренний брифинг и срочные риски — Telegram и почта"}
        </span>
        <button
          className="btn btn--text small notes-pop__link"
          type="button"
          onClick={() => openDrawer({ kind: "delivery", title: "Telegram и почта" })}
        >
          <Mail size={13} aria-hidden="true" />
          <span>Настроить</span>
        </button>
      </div>

      {pendingList.length > 0 && (
        <>
          <div className="notes-pop__label">AI готовит разбор</div>
          <ul className="notes">
            {pendingList.map(([id, p]) => (
              <li key={id} className="is-new">
                <span className="spinner" />
                <div>
                  <div className="notes__t">
                    <a href={`#/insight/${id}`}>
                      {p.title ? short(p.title, 90) : "Открыть разбор"}
                    </a>
                  </div>
                  <div className="small notes-pop__muted">
                    страница обновится, когда отчёт будет готов
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {due.length > 0 && (
        <>
          <div className="notes-pop__label">Сроки по моим действиям</div>
          <ul className="notes">
            {due.map((x) => {
              const n = daysTo(x.due);
              const isLate = n < 0;
              return (
                <li key={x.id} className={isLate ? "is-new" : ""}>
                  <span className="notes__dot" />
                  <div>
                    <div className="notes__t">
                      <a href="#/actions" onClick={closeDrawer}>
                        {short(x.text, 100)}
                      </a>
                    </div>
                    <div className="small notes-pop__muted">
                      {n < 0
                        ? `срок прошёл ${-n} ${plural(-n, "день", "дня", "дней")} назад`
                        : n === 0
                          ? "срок сегодня"
                          : `через ${n} ${plural(n, "день", "дня", "дней")}`}
                      {x.owner ? `, ${x.owner}` : ""}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <div className="notes-pop__label">
        <span>Уведомления</span>
        {notes.length > 0 && (
          <button
            className="btn btn--text small notes-pop__link"
            type="button"
            onClick={() => {
              clearNotes();
              showToast("Уведомления очищены");
            }}
          >
            Очистить
          </button>
        )}
      </div>

      {notes.length > 0 ? (
        <ul className="notes">
          {notes.map((x, i) => (
            <li key={i} className={x.unread ? "is-new" : ""}>
              <span className="notes__dot" />
              <div>
                <div className="notes__t">
                  <a href={x.href} onClick={closeDrawer}>
                    {x.title}
                  </a>
                </div>
                <div className="small notes-pop__muted">{fmtDateTime(x.t)}</div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small notes-pop__muted">
          Пока ничего нет — когда AI закончит разбор или сводку в фоне,
          уведомление появится здесь.
        </p>
      )}
    </div>
  );
}
