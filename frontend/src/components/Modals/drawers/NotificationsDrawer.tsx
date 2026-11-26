import { Mail } from "lucide-react";
import { track } from "../../../api/client";
import { daysTo, fmtDateTime, plural, short } from "../../../utils/format";
import { useAppStore } from "../../../store/useAppStore";

export function NotificationsDrawer() {
  const deliveryPrefs = useAppStore((state) => state.deliveryPrefs);
  const openDrawer = useAppStore((state) => state.openDrawer);
  const showToast = useAppStore((state) => state.showToast);
  const notes = useAppStore((state) => state.notes);
  const clearNotes = useAppStore((state) => state.clearNotes);
  const tasks = useAppStore((state) => state.tasks);
  const pendingInsights = useAppStore((state) => state.pendingInsights);
  const closeDrawer = useAppStore((state) => state.closeDrawer);

  const pendingList = Object.values(pendingInsights);
  const perm = "Notification" in window ? Notification.permission : "unsupported";
  const due = tasks
    .filter((x) => x.status !== "done" && x.due && daysTo(x.due) <= 3)
    .slice(0, 5);
  const delivActive = deliveryPrefs.telegramEnabled || deliveryPrefs.emailEnabled;

  return (
    <div>
      <div className="small muted">Альфа-Бизнес</div>
      <h2 id="drawerTitle">Уведомления</h2>
      <div className="deliv__banner">
        <div>
          <b>Telegram и почта (демо)</b>
          <div className="small muted">
            {delivActive
              ? `Утренняя сводка в ${deliveryPrefs.briefTime}${
                  deliveryPrefs.telegramEnabled
                    ? `, Telegram ${deliveryPrefs.telegramHandle}`
                    : ""
                }`
              : "Настройте утренний брифинг и срочные риски"}
          </div>
        </div>
        <button
          className="btn btn--ghost btn--small"
          type="button"
          onClick={() =>
            openDrawer({
              kind: "delivery",
              title: "Telegram и почта",
            })
          }
        >
          <Mail size={14} aria-hidden="true" />
          <span>Настроить</span>
        </button>
      </div>
      {perm === "default" && (
        <p>
          <button
            className="btn btn--ghost btn--small"
            type="button"
            onClick={async () => {
              const r = await Notification.requestPermission();
              if (r === "granted") track("notify_on");
              showToast(
                r === "granted"
                  ? "Уведомления в браузере включены"
                  : "Браузер не разрешил уведомления"
              );
            }}
          >
            🔔 Включить уведомления в браузере
          </button>{" "}
          <span className="small muted">о готовых отчётах и новых сильных рисках</span>
        </p>
      )}
      {perm === "granted" && (
        <p className="small muted">
          Уведомления в браузере включены: придут, когда вкладка в фоне.{" "}
          <button
            className="btn btn--text small"
            type="button"
            onClick={() => {
              try {
                new Notification("Бизнес-радар", {
                  body: "Тестовое уведомление: всё работает",
                });
              } catch {
                showToast("Браузер не показал уведомление", true);
              }
            }}
          >
            Отправить тестовое
          </button>
        </p>
      )}

      {pendingList.length > 0 && (
        <div className="banner">
          <span className="spinner" />
          <div>
            AI готовит {pendingList.length > 1 ? `отчёты: ${pendingList.length}` : "разбор"}
            . Можно продолжать работу: сообщим, когда будет готово.
          </div>
        </div>
      )}

      {due.length > 0 && (
        <>
          <div className="panel__title">Сроки по моим действиям</div>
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
                    <div className={`small ${isLate ? "bad" : "muted"}`}>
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
          <div className="panel__title">Уведомления</div>
        </>
      )}

      {notes.length > 0 ? (
        <>
          <p className="notes-clear">
            <button
              className="btn btn--text small"
              type="button"
              onClick={() => {
                clearNotes();
                showToast("Уведомления очищены");
              }}
            >
              Очистить уведомления
            </button>
          </p>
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
                  <div className="small muted">{fmtDateTime(x.t)}</div>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="muted">
          Пока ничего нет. Когда AI закончит разбор или сводку в фоне, уведомление появится
          здесь.
        </p>
      )}
    </div>
  );
}
