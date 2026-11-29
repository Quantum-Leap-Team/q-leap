import { Button } from "../../ui/Button";
import { useAppStore } from "../../../store/useAppStore";
import { SlidersHorizontal } from "lucide-react";
import { fmtDate, unent } from "../../../utils/format";
import type { DrawerState } from "../../../store/useAppStore";

import styles from "./CompanyInfoDrawer.module.css";

export function CompanyInfoDrawer({ drawer }: { drawer: DrawerState }) {
  const openDrawer = useAppStore((state) => state.openDrawer);

  const ci = drawer.companyInfo;
  if (!ci) return null;
  return (
    <div>
      <header className={styles.header}>
        <span className="small muted">{ci.companyId}</span>
        <h2 id="drawerTitle">О компании</h2>
        <p>{unent(ci.okved)}</p>
      </header>
      <ul className="facts-list facts-list--one">
        {ci.facts.map(([k, v]) => (
          <li key={k}>
            <span className="k">{k}</span>
            <span>{v || "—"}</span>
          </li>
        ))}
      </ul>
      <details className={styles.sources}>
        <summary>Источники и качество данных</summary>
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
      </details>
      <div>
        <Button
          compact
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
        </Button>
      </div>
    </div>
  );
}
