import { Link, useNavigate } from "react-router-dom";
import type { PortfolioInsightContext } from "../portfolio/portfolioNavigation";
import { ImpactTag } from "../../components/Widgets/Badges";
import { unent } from "../../utils/format";
import styles from "./PortfolioInsightNav.module.css";

export function PortfolioInsightNav({ context }: { context: PortfolioInsightContext }) {
  const navigate = useNavigate();
  const selected = context.companies.find((company) => company.id === context.companyId);
  const backPath = context.returnView.path ?? "/portfolio";
  const backState = backPath === "/home" ? { holdingReturn: context.returnView } : { portfolioReturn: context.returnView };

  return (
    <section className={`${styles.panel} no-print`} aria-label="Контекст портфеля">
      <Link className={styles.back} to={backPath} state={backState}>
        {backPath === "/home" ? "← На главную холдинга" : "← Назад к рискам группы"}
      </Link>
      <nav className={styles.trail} aria-label="Путь к сигналу">
        <Link to={backPath} state={backState}>Группа</Link>
        <span aria-hidden="true">›</span>
        <strong>{selected?.label || context.companyId}</strong>
        <span aria-hidden="true">›</span>
        <span aria-current="page" title={unent(context.eventTitle)}>{unent(context.eventTitle)}</span>
      </nav>
      {context.companies.length > 1 && <div className={styles.choices} role="group" aria-label="Кого затрагивает сигнал">
        {context.companies.map((company) => (
          <button className={styles.choice} key={company.id} type="button"
            aria-pressed={company.id === context.companyId}
            onClick={() => {
              if (company.id === context.companyId) return;
              navigate(`/event/${encodeURIComponent(context.eventId)}`, {
                replace: true, state: { portfolioInsight: { ...context, companyId: company.id } },
              });
            }}>
            <span className={styles.choiceTitle}><strong>{company.label}</strong>{company.impact && <ImpactTag impact={company.impact} />}</span>
            {company.why && <span className={styles.reason}>{unent(company.why)}</span>}
          </button>
        ))}
      </div>}
    </section>
  );
}
