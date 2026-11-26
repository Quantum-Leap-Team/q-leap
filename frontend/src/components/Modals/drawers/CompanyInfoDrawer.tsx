import { useAppStore } from "../../../store/useAppStore";
import { SlidersHorizontal } from "lucide-react";
import { fmtDate, short } from "../../../utils/format";
import type { DrawerState } from "../../../store/useAppStore";

export function CompanyInfoDrawer({ drawer }: { drawer: DrawerState }) {
  const openDrawer = useAppStore((state) => state.openDrawer);

  const ci = drawer.companyInfo;
  if (!ci) return null;
  return (
    <div>
      <div className="small muted">Бизнес-радар</div>
      <h2 id="drawerTitle">
        {ci.companyId}, {short(ci.okved, 80)}
      </h2>
      <ul className="facts-list facts-list--one">
        {ci.facts.map(([k, v]) => (
          <li key={k}>
            <span className="k">{k}</span>
            <span>{v || "—"}</span>
          </li>
        ))}
      </ul>
      {ci.dataQuality.length > 0 && (
        <div className="note">
          {ci.dataQuality.map((q, i) => (
            <div key={i}>{q}</div>
          ))}
        </div>
      )}
      <p>
        <b>Источники за период</b>
      </p>
      <p className="small muted">
        {ci.sources.length
          ? ci.sources.map((x) => `${x.name} ${x.count}`).join(", ")
          : "нет данных"}
      </p>
      <p className="small muted">
        {ci.mergedDuplicates
          ? `Повторов одного сюжета объединено: ${ci.mergedDuplicates}. `
          : ""}
        {ci.lastAt
          ? `Лента обновлена ${fmtDate(ci.lastAt)} ${String(ci.lastAt).slice(11, 16)}.`
          : ""}
      </p>
      <div style={{ marginTop: 14 }}>
        <button
          className="btn btn--small"
          type="button"
          onClick={() =>
            openDrawer({
              kind: "profile_refine",
              title: "Уточнить профиль бизнеса",
              profileCompanyId: ci.companyId,
            })
          }
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
          <span>Уточнить профиль бизнеса</span>
        </button>
      </div>
    </div>
  );
}
