import { useCompanyContext } from "../api/companyContext";
import React, { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { fetchCalendar } from "../api/calendar";
import { briefReportPath, briefStartPath, usePeriodBrief } from "../features/brief/usePeriodBrief";
import { HomePriorities } from "../components/Widgets/HomePriorities";
import { api } from "../api/client";
import type { FeedResponse } from "../types/api";
import { daysTo, fmtDay, plural, short, unent } from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import { RiskGauge } from "../components/Widgets/RiskGauge";
import { BankStoriesWidget } from "../components/Widgets/BankStoriesWidget";
import { HoldingHome } from "../features/home/HoldingHome";
import { HomeQuickActions } from "../features/home/HomeQuickActions";

export function HomePage() {
  const homeMode = useAppStore((state) => state.homeMode);
  return homeMode === "holding" ? <HoldingHome /> : <CompanyHome />;
}

function CompanyHome() {
  const companyId = useAppStore((s) => s.companyId);
  const role = useAppStore((s) => s.role);
  const period = useAppStore((s) => s.period === "day" ? "day" : "week");
  const demo = useAppStore((s) => s.demo);
  const company = useAppStore((s) => s.me?.companies.find((entry) => entry.id === companyId));
  const checkNewRisks = useAppStore((s) => s.checkNewRisks);
  const applyHidden = useAppStore((s) => s.applyHidden);
  const hiddenRevision = useAppStore((s) => s.hiddenRevision);
  const setHomeMode = useAppStore((s) => s.setHomeMode);
  const hasHolding = useAppStore((s) => (s.me?.companies.length ?? 0) > 1);
  const tasks = useAppStore((s) => s.tasks);
  const requests = useAppStore((s) => s.requests);

  const { data: feed, isPending: feedLoading, isError: feedError, refetch: retryFeed } = useQuery<FeedResponse>({
    queryKey: ["feed", companyId, role, demo, period, false],
    enabled: Boolean(companyId),
    refetchInterval: (query) => query.state.data?.selection?.headlines_pending || query.state.data?.selection?.rerank_pending ? 1000 : false,
    queryFn: ({ signal }) =>
      api<FeedResponse>(
        `/api/v2/feed?company_id=${encodeURIComponent(
          companyId
        )}&role=${role}&limit=80&demo=${demo}&period=${period}&include_weak=false&weak_limit=100&warm_weekly=true`, { signal }
      ),
  });

  const weeklyInput = { company_id: companyId, role, demo, period: "week" };
  const { data: weeklyBrief } = usePeriodBrief(weeklyInput);
  const weeklyReportPath = weeklyBrief?.id ? briefReportPath(weeklyBrief.id) : briefStartPath(weeklyInput);

  const { data: ctx } = useCompanyContext(companyId, role);
  const calendar = useQuery({
    queryKey: ["calendar-widget", companyId, demo],
    enabled: Boolean(companyId),
    queryFn: () => fetchCalendar(companyId, 90, demo),
  });

  useEffect(() => {
    if (feed) checkNewRisks(feed);
  }, [feed, checkNewRisks]);

  const c = ctx?.company;
  const p = ctx?.payments;
  const items = React.useMemo(
    () => applyHidden(feed?.items || [], companyId),
    [applyHidden, companyId, feed, hiddenRevision]
  );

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
    <div>
      {hasHolding && <button className="btn btn--ghost btn--small holding-home-back" type="button" onClick={() => setHomeMode("holding")}>
        ← Весь холдинг
      </button>}
      <HomePriorities
        items={items}
        period={period}
        company={company?.demo_label || c?.okved || "Выбранное юрлицо"}
        hasCompany={Boolean(companyId)}
        profileFlags={c?.profile_flags}
        loading={feedLoading}
        failed={feedError && !feed}
        retry={() => void retryFeed()}
        calendar={calendar.data}
        calendarLoading={calendar.isPending}
        calendarFailed={calendar.isError && !calendar.data}
        weeklyBrief={weeklyBrief}
        weeklyReportPath={weeklyBrief?.empty ? undefined : weeklyReportPath}
      />
      <HomeQuickActions />

      <div className="home-grid">
        <div className="home-grid__col">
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
        </div>

        <aside className="home-grid__col">
          {feed && <RiskGauge risk={feed.risk} />}
          {ctx && <BankStoriesWidget ctx={ctx} />}
        </aside>
      </div>
    </div>
  );
}
