import { Calendar as CalendarIcon, Check, Copy, Link2 } from "lucide-react";
import { CAL_KIND } from "../../utils/format";
import type { Dispatch, SetStateAction } from "react";
import {
  PROVIDERS,
  type ProviderId,
  type CalendarSyncPrefs,
  type CalKindKey,
} from "./calendarSync";

interface CalendarSyncCardProps {
  syncConfigOpen: boolean;
  setSyncConfigOpen: Dispatch<SetStateAction<boolean>>;
  syncPrefs: CalendarSyncPrefs;
  toggleProvider: (provider: ProviderId) => void;
  toggleLayer: (layer: CalKindKey) => void;
  updateSyncPrefs: (prefs: CalendarSyncPrefs) => void;
  webcalUrl: string;
  handleCopyWebcal: () => Promise<void>;
  copiedFeed: boolean;
}

export function CalendarSyncCard({
  syncConfigOpen,
  setSyncConfigOpen,
  syncPrefs,
  toggleProvider,
  toggleLayer,
  updateSyncPrefs,
  webcalUrl,
  handleCopyWebcal,
  copiedFeed,
}: CalendarSyncCardProps) {
  return (
    <section className="panel cal-sync-card">
      <div className="cal-sync-card__top">
        <div className="cal-sync-card__title">
          <span className="cal-sync-card__ico" aria-hidden="true">
            <CalendarIcon size={17} />
          </span>
          <div>
            <div className="cal-sync-card__h">
              <b>Интеграция с внешними календарями</b>
              <span className="demo-tag">Демо + экспорт .ics</span>
            </div>
            <p className="small muted">
              Подключите рабочий календарь руководителя или скачайте файл событий в формате
              iCalendar
            </p>
          </div>
        </div>

        <button
          type="button"
          className="btn btn--ghost btn--small"
          onClick={() => setSyncConfigOpen((v) => !v)}
        >
          <Link2 size={14} aria-hidden="true" />
          <span>{syncConfigOpen ? "Скрыть параметры" : "Ссылка iCal и слои"}</span>
        </button>
      </div>

      <div className="cal-prov-grid">
        {PROVIDERS.map((p) => {
          const isOn = syncPrefs.providers[p.id];
          return (
            <div key={p.id} className={`cal-prov ${isOn ? "is-connected" : ""}`}>
              <div className="cal-prov__head">
                <span
                  className="cal-prov__ava"
                  style={{
                    background: `color-mix(in srgb, ${p.accent} 16%, var(--surface))`,
                    color: p.accent,
                    borderColor: `color-mix(in srgb, ${p.accent} 32%, var(--line))`,
                  }}
                >
                  {p.badge}
                </span>
                <div className="cal-prov__meta">
                  <b>{p.name}</b>
                  <span>{p.sub}</span>
                </div>
              </div>
              <button
                type="button"
                className={`cal-prov__btn ${isOn ? "is-on" : ""}`}
                onClick={() => toggleProvider(p.id)}
              >
                {isOn ? (
                  <>
                    <Check size={14} aria-hidden="true" />
                    <span>Подключено</span>
                  </>
                ) : (
                  <span>Подключить</span>
                )}
              </button>
            </div>
          );
        })}
      </div>

      {syncConfigOpen && (
        <div className="cal-sync-drawer">
          <div className="cal-sync-drawer__col">
            <div className="cal-sync-lbl">Какие события передавать</div>
            <div className="cal-layer-checks">
              {(Object.keys(CAL_KIND) as CalKindKey[]).map((k) => (
                <label key={k} className="cal-layer-chk">
                  <input
                    type="checkbox"
                    checked={syncPrefs.layers[k]}
                    onChange={() => toggleLayer(k)}
                  />
                  <span>{CAL_KIND[k][0]}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="cal-sync-drawer__col">
            <div className="cal-sync-lbl">Уведомление в календаре</div>
            <div className="seg">
              {(
                [
                  ["1d", "За 1 день"],
                  ["3d", "За 3 дня"],
                  ["same", "В 09:00 в день"],
                ] as const
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  className={`seg__btn ${syncPrefs.alertBefore === val ? "is-on" : ""}`}
                  onClick={() => updateSyncPrefs({ ...syncPrefs, alertBefore: val })}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="cal-sync-drawer__feed">
            <div className="cal-sync-lbl">Персональная ссылка подписки (CalDAV / iCal)</div>
            <div className="cal-feed-row">
              <input
                type="text"
                className="alfa-input cal-feed-input"
                readOnly
                value={webcalUrl}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                type="button"
                className="btn btn--ghost btn--small"
                onClick={handleCopyWebcal}
              >
                {copiedFeed ? (
                  <Check size={14} aria-hidden="true" />
                ) : (
                  <Copy size={14} aria-hidden="true" />
                )}
                <span>{copiedFeed ? "Скопировано" : "Скопировать URL"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
