import { useAppStore } from "../../../store/useAppStore";
import { bestSentence, EV_TYPE_LABELS, safeUrl, unent } from "../../../utils/format";
import type { DrawerState } from "../../../store/useAppStore";

export function EvidenceDrawer({ drawer }: { drawer: DrawerState }) {
  const closeDrawer = useAppStore((state) => state.closeDrawer);

  const v = drawer.evidence;
  if (!v) return null;
  const rawText = unent(v.text || "");
  const best = drawer.claimText ? bestSentence(rawText, drawer.claimText) : "";
  const idx = best ? rawText.indexOf(best) : -1;

  return (
    <div>
      <div className="small muted">
        {drawer.evidenceId}, {EV_TYPE_LABELS[v.type] || v.type}
        {v.date ? `, ${v.date}` : ""}
      </div>
      <h2 id="drawerTitle">{unent(v.title)}</h2>
      {v.stale && (
        <div className="note note--warn">
          Отчёт опубликован давно — используйте вывод с осторожностью.
        </div>
      )}
      {v.synthetic && (
        <div className="note">Синтетическое демо-событие, не реальная новость.</div>
      )}
      {v.type === "bank_research" && (v.view_quotes || []).length > 0 && (
        <>
          <p>
            <b>Позиция банка в фрагменте:</b>
          </p>
          {v.view_quotes?.map((q, i) => (
            <div key={i} className="bank-quote">
              {unent(q)}
            </div>
          ))}
        </>
      )}
      <div className="drawer__text">
        {idx < 0 ? (
          rawText
        ) : (
          <>
            {rawText.slice(0, idx)}
            <mark>{best}</mark>
            {rawText.slice(idx + best.length)}
          </>
        )}
      </div>
      {v.type === "bank_research" && (
        <p className="small muted">
          Фрагмент отчёта Центра макроэкономического анализа Альфа-Банка (OCR).
        </p>
      )}
      {(v.field || v.fields) && (
        <p className="small muted">Поля данных: {v.field || (v.fields || []).join(", ")}</p>
      )}
      {v.link && (
        <p>
          <a
            className="btn btn--ghost"
            href={safeUrl(v.link)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Открыть первоисточник
          </a>
        </p>
      )}
      {v.event_id && (
        <p>
          <a
            className="btn btn--ghost"
            href={`#/event/${v.event_id}`}
            onClick={closeDrawer}
          >
            Разобрать это событие
          </a>
        </p>
      )}
    </div>
  );
}
