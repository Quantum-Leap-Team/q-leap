import { CheckCircle2 } from "lucide-react";
import type { CompanyContextResponse } from "../../types/api";
import { daysTo, fmtDay, plural, short, unent } from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";

export function CompanyOverviewWidgets({ ctx }: { ctx: CompanyContextResponse }) {
  const { company: c, payments: p } = ctx;
  const companyId = c.id;
  const tasks = useAppStore((s) => s.tasks);
  const requests = useAppStore((s) => s.requests);

  const openTasks = tasks.filter(
    (t) => (!companyId || t.company_id === companyId) && t.status !== "done"
  );
  const activeReqs = requests.filter(
    (r) =>
      (!companyId || r.company_id === companyId) &&
      r.status !== "resolved" &&
      r.status !== "cancelled"
  );

  return (
    <>
    {c && p && (
      <div className="hero__card">
        <div className="hero__kicker">
          Выручка компании
          {c.group?.size > 1
            ? `, в группе ${c.group.size} ${plural(
                c.group.size,
                "юрлицо",
                "юрлица",
                "юрлиц"
              )}`
            : ""}
        </div>
        <div className="hero__big">{c.revenue_fmt}</div>
        {c.group?.size > 1 ? (
          <div className="hero__sub">
            ↳ {c.group.revenue_fmt} суммарно по группе
          </div>
        ) : (
          <div className="hero__sub">{short(c.okved, 70)}</div>
        )}
        <div className="hero__tiles">
          <div className="hero__tile">
            <div>
              <b>{p.incoming_fmt}</b>
              <small>
                Поступления, {p.unique_payers}{" "}
                {plural(
                  p.unique_payers,
                  "плательщик",
                  "плательщика",
                  "плательщиков"
                )}
              </small>
            </div>
          </div>
          <div className="hero__tile">
            <div>
              <b>{p.outgoing_fmt}</b>
              <small>
                Платежи, {p.unique_beneficiaries}{" "}
                {plural(
                  p.unique_beneficiaries,
                  "получатель",
                  "получателя",
                  "получателей"
                )}
              </small>
            </div>
          </div>
        </div>
      </div>
    )}
    <section className="w">
      <div className="w__head">
        <h3>Мои действия в работе</h3>
        <a href="#/actions" aria-label="Все действия">
          ›
        </a>
      </div>
      {openTasks.length > 0 ? (
        <ul className="w__list">
          {openTasks.slice(0, 3).map((t) => {
            const late = Boolean(t.due && daysTo(t.due) < 0);
            return (
              <li key={t.id} className="w__ev-row">
                <a className="w__title" href={`#/actions?task=${t.id}`}>
                  {short(unent(t.text), 95)}
                </a>
                <div className="w__meta">
                  <span>{t.owner || "Без исполнителя"}</span>
                  {t.due && (
                    <span className={late ? "bad" : ""}>
                      {late ? `просрочено (${fmtDay(t.due)})` : `до ${fmtDay(t.due)}`}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="small muted" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <CheckCircle2 size={15} aria-hidden="true" />
          <span>
            Активных задач нет
            {activeReqs.length > 0
              ? ` · обращений в банк: ${activeReqs.length}`
              : " — добавляйте шаги кнопкой «В задачи» в разборах"}
          </span>
        </div>
      )}
    </section>
    </>
  );
}
