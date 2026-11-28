import {
  InsightCalculator,
  useCalculatorInputs,
} from "../features/insight/InsightCalculator";
import { InsightFeedback } from "../features/insight/InsightFeedback";
import { InsightQuestions } from "../features/insight/InsightQuestions";
import { useInsightFeedback } from "../features/insight/useInsightFeedback";
import { useInsightQuestions } from "../features/insight/useInsightQuestions";
import { STAGES, useInsightReport } from "../features/insight/useInsightReport";
import { useCallback } from "react";
import { useCompanyContext } from "../api/companyContext";
import { useAddTask } from "../features/actions/useAddTask";
import React, { useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import type { InsightActionItem, InsightClaim } from "../types/api";
import { dedupeFacts, OWNER, short, unent, whyLine } from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import {
  AiDisclaimer,
  ImpactTag,
  InlineCitations,
  OriginTag,
} from "../components/Widgets/Badges";
import { InsightHeader } from "../features/insight/InsightHeader";
import { InsightImpactChain } from "../features/insight/InsightImpactChain";
import { InsightRecommendations } from "../features/insight/InsightRecommendations";
import { InsightSources } from "../features/insight/InsightSources";
import { InsightCounterparties } from "../features/insight/InsightCounterparties";
import { InsightRelatedEvents } from "../features/insight/InsightRelatedEvents";

import { PortfolioInsightNav } from "../features/insight/PortfolioInsightNav";
import type { PortfolioInsightContext } from "../features/portfolio/portfolioNavigation";

export function InsightPage({ mode }: { mode: "event" | "insight" }) {
  const { id } = useParams<{ id: string }>();
  const { state } = useLocation();
  const context = (state as { portfolioInsight?: PortfolioInsightContext } | null)?.portfolioInsight;
  const portfolio = mode === "event" && context?.eventId === id ? context : undefined;
  return <InsightContent key={`${mode}:${id}:${portfolio?.companyId ?? ""}`} mode={mode} portfolio={portfolio} />;
}

const InsightContent: React.FC<{ mode: "event" | "insight"; portfolio?: PortfolioInsightContext }> = ({ mode, portfolio }) => {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { addTask, addingTask } = useAddTask();

  const me = useAppStore((s) => s.me);
  const companyId = useAppStore((s) => s.companyId);
  const role = useAppStore((s) => s.role);
  const factors = useAppStore((s) => s.factors);
  const quickScores = useAppStore((s) => s.quickScores);
  const tasks = useAppStore((s) => s.tasks);
  const requests = useAppStore((s) => s.requests);
  const openDrawer = useAppStore((s) => s.openDrawer);
  const showToast = useAppStore((s) => s.showToast);

  const [reminded, setReminded] = useState(false);

  const questions = useInsightQuestions();
  const { reset } = questions;
  const resetInteractions = useCallback(() => {
    setReminded(false);
    reset();
  }, [reset]);
  const { report, error, stageIdx, elapsedSec, isComposing } = useInsightReport(id, mode, resetInteractions, portfolio?.companyId);
  const feedback = useInsightFeedback(report, me);

  const targetCompanyId = report?.company_id || portfolio?.companyId || companyId;

  const { data: companyContext } = useCompanyContext(targetCompanyId, role);

  const calculatorInputs = useCalculatorInputs(companyContext);

  if (isComposing) {
    const q = id ? quickScores[id] : undefined;
    const titleText = report?.headline || report?.event?.title || q?.event?.title;
    const sourceText = report?.event?.source_tag || q?.event?.source_tag || "Источник СМИ";
    const impactVal = report?.impact || q?.impact;
    const progressPct = Math.min(94, Math.round(((stageIdx + 1) / STAGES.length) * 90));
    return (
      <div className="ins-page" aria-busy="true">
        {portfolio ? <PortfolioInsightNav context={portfolio} /> : <div className="ins-topbar no-print">
          <a className="back" href="#/radar">
            ← Бизнес-радар
          </a>
        </div>}

        {titleText && (
          <header className="ins-doc-head">
            <div className="ins-doc-head__eyebrow">
              <span>{sourceText}</span>
            </div>
            <h1 className="ins-doc-head__title">{unent(titleText)}</h1>
            {impactVal && (
              <div className="ins-kpis-row">
                <ImpactTag impact={impactVal} />
              </div>
            )}
            {q && (
              <p className="item__why" style={{ marginTop: 10 }}>
                {whyLine(q)}
              </p>
            )}
          </header>
        )}

        <div className="ai-thinking" role="status" aria-live="polite">
          <div className="ai-thinking__head">
            <span className="ai-thinking__title">
              <span className="ai-thinking__pulse" aria-hidden="true" />
              {STAGES[stageIdx]}
            </span>
            <span className="ai-thinking__timer">
              {elapsedSec > 0 ? `${elapsedSec} с` : "старт…"}
            </span>
          </div>
          <div className="ai-thinking__bar" aria-hidden="true">
            <div
              className="ai-thinking__bar-fill"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <ul className="ai-thinking__steps">
            {STAGES.slice(0, stageIdx + 1).map((label, k) => {
              const isDone = k < stageIdx;
              return (
                <li
                  key={k}
                  className={`ai-thinking__step ${isDone ? "is-done" : "is-active"}`}
                >
                  {isDone ? (
                    <span className="ai-thinking__check" aria-hidden="true">✓</span>
                  ) : (
                    <span className="ai-thinking__dot" aria-hidden="true" />
                  )}
                  <span>{label}</span>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="ins-grid">
          <div className="ins-main">
            <section className="ins-sec">
              <div className="skeleton-row skeleton-row--s" />
              <div className="skeleton-row skeleton-row--l" />
              <div className="skeleton-row" />
              <div className="skeleton-row" />
            </section>
            <section className="ins-sec">
              <div className="skeleton-row skeleton-row--s" />
              <div className="skeleton-row skeleton-row--l" />
              <div className="skeleton-row" />
            </section>
          </div>
          <aside className="ins-side">
            <div className="panel">
              <div className="skeleton-row skeleton-row--s" />
              <div className="skeleton-row" />
              <div className="skeleton-row" />
            </div>
          </aside>
        </div>
      </div>
    );
  }

  if (error || !report) {
    return (
      <>
      {portfolio && <PortfolioInsightNav context={portfolio} />}
      <div className="state state--error" role="alert">
        <h3>Не удалось загрузить разбор</h3>
        <p>{error || "Отчёт не найден"}</p>
        {!portfolio && <a className="btn btn--ghost" href="#/radar">
          К ленте
        </a>}
      </div>
      </>
    );
  }

  const insight = report;
  const event = insight.event;
  const knownComp = me?.companies?.find((c) => c.id === insight.company.id);
  const companyName =
    knownComp?.demo_label ||
    companyContext?.company?.demo_label ||
    short(companyContext?.company?.okved || insight.company.id, 56);

  const actionsNoProduct = [...(insight.actions || []).filter((a) => !a.product)].sort(
    (a, b) => Number(b.owner_role === role) - Number(a.owner_role === role)
  );
  const products = (insight.actions || []).filter((a) => a.product);
  const usedEvidence = Object.entries(insight.evidence || {}).filter(([, v]) => v.used);
  const facts = dedupeFacts(insight.what_happened?.facts, [
    event.title,
    insight.what_happened?.summary,
  ]);
  const risks = insight.consequences?.risks || [];
  const opportunities = insight.consequences?.opportunities || [];
  const hasBothConsequences = risks.length > 0 && opportunities.length > 0;

  // Deterministic citation numbers across all claims
  const citationNumbers: Record<string, number> = {};
  let citeSeq = 0;
  const registerCites = (ids?: string[]) => {
    for (const cid of ids || []) {
      if (!citationNumbers[cid]) citationNumbers[cid] = ++citeSeq;
    }
  };
  facts.forEach((f) => registerCites(f.evidence));
  (insight.why_it_matters || []).forEach((x) => registerCites(x.evidence));
  risks.forEach((x) => registerCites(x.evidence));
  opportunities.forEach((x) => registerCites(x.evidence));
  actionsNoProduct.forEach((a) => registerCites(a.evidence));
  (insight.bank_view?.items || []).forEach((b) => registerCites(b.evidence));
  usedEvidence.forEach(([eid]) => {
    if (!citationNumbers[eid]) citationNumbers[eid] = ++citeSeq;
  });

  const renderClaimList = (items: InsightClaim[], fallbackOrigin: string) => {
    if (!items || !items.length) return null;
    return (
      <ul className="ins-claims">
        {items.map((x, idx) => (
          <li key={idx} className="ins-claim">
            <div className="ins-claim__text">
              {(x.origin || fallbackOrigin) !== fallbackOrigin && (
                <>
                  <OriginTag origin={x.origin} />{" "}
                </>
              )}
              {unent(x.text)}
              <InlineCitations
                ids={x.evidence}
                claimText={x.text}
                evidenceMap={insight.evidence}
                citeNumberMap={citationNumbers}
              />
            </div>
            {x.mechanism && (
              <div className="ins-claim__mech">
                {unent(x.mechanism)}
                {x.horizon ? ` (${unent(x.horizon)})` : ""}
              </div>
            )}
          </li>
        ))}
      </ul>
    );
  };

  const eventTasks = tasks.filter(
    (t) =>
      t.company_id === insight.company.id &&
      (t.event_id === insight.event_id || (!t.event_id && t.insight_id === insight.id))
  );
  const eventReqs = requests.filter(
    (x) => x.company_id === insight.company.id && x.event_id === insight.event_id
  );

  const handleAddAction = (action: InsightActionItem) =>
    addTask({
      company_id: insight.company.id,
      text: action.text,
      owner: (action.owner_role && OWNER[action.owner_role]) || action.owner_role || "",
      priority: action.priority,
      event_id: insight.event_id,
      insight_id: insight.id,
    });

  const handleRemindCalendar = async () => {
    if (reminded) return;
    try {
      const r = await api<{ duplicate?: boolean }>("/api/v2/reminders", {
        method: "POST",
        body: {
          company_id: insight.company.id,
          title: unent(insight.headline || event.title),
          note: short(unent(insight.what_happened?.summary || ""), 260),
          event_id: insight.event_id,
          insight_id: insight.id,
          priority: insight.severity === "high" ? "high" : "medium",
        },
      });
      setReminded(true);
      queryClient.invalidateQueries({ queryKey: ["calendar"] });
      showToast(
        r.duplicate
          ? "Напоминание уже есть в Календаре"
          : "Напоминание добавлено в Деловой календарь",
        false,
        { label: "В календарь", href: "#/calendar" }
      );
    } catch (e) {
      showToast(`Не удалось добавить напоминание: ${(e as Error).message}`, true);
    }
  };

  // Counterparties list for clean sidebar display
  const cpHits = new Set((insight.counterparty_impact || []).map((h) => h.id));
  const allCounterparties = [
    ...(companyContext?.counterparties?.suppliers || []).slice(0, 4).map((n) => ({
      ...n,
      rel: "Поставщик",
      hit: cpHits.has(n.id),
    })),
    ...(companyContext?.counterparties?.customers || []).slice(0, 4).map((n) => ({
      ...n,
      rel: "Покупатель",
      hit: cpHits.has(n.id),
    })),
    ...(companyContext?.company?.group?.members || []).slice(0, 3).map((n) => ({
      ...n,
      rel: "Компания группы",
      hit: cpHits.has(n.id),
    })),
  ].sort((a, b) => Number(b.hit) - Number(a.hit));

  const topAction = actionsNoProduct[0];
  const topActionInTasks = topAction
    ? eventTasks.some((task) => task.text === topAction.text && task.status !== "done")
    : false;

  return (
    <div className="ins-page">
      {/* Чистая навигация назад */}
      {portfolio ? <PortfolioInsightNav context={portfolio} /> : <div className="ins-topbar no-print">
        <a className="back" href="#/radar">
          ← Бизнес-радар
        </a>
      </div>}

      {/* Шапка документа (Executive Summary) */}
      <InsightHeader
        companyName={companyName}
        insight={insight}
        event={event}
        usedEvidence={usedEvidence}
        reminded={reminded}
        handleRemindCalendar={handleRemindCalendar}
        facts={facts}
        renderClaimList={renderClaimList}
        topAction={topAction}
        topActionInTasks={topActionInTasks}
        addingTask={addingTask}
        onAddTopAction={handleAddAction}
      />

      {/* Основная сетка: Документ + Правая панель контекста */}
      <div className="ins-grid">
        <div className="ins-main">
          {/* Блок 1: Связь с вашим бизнесом */}
          <section className="ins-sec">
            <div className="ins-sec__head">
              <h2>Почему это касается вашего бизнеса</h2>
            </div>

            <InsightImpactChain
              insight={insight}
              companyName={companyName}
              openDrawer={openDrawer}
            />

            {renderClaimList(insight.why_it_matters || [], "ai")}
          </section>

          {/* Блок 2: Последствия и сценарии */}
          {(risks.length > 0 ||
            opportunities.length > 0 ||
            (insight.scenarios || []).length > 0) && (
            <section className="ins-sec">
              <div className="ins-sec__head">
                <h2>Влияние на бизнес и сценарии</h2>
              </div>

              <div
                className={
                  hasBothConsequences ? "ins-conseq ins-conseq--two" : "ins-conseq"
                }
              >
                {risks.length > 0 && (
                  <div className="ins-conseq__col">
                    <h3 className="col-title">
                      <span className="dot dot--risk" />
                      Риски
                    </h3>
                    {renderClaimList(risks, "ai")}
                  </div>
                )}

                {opportunities.length > 0 && (
                  <div className="ins-conseq__col">
                    <h3 className="col-title">
                      <span className="dot dot--opportunity" />
                      Возможности
                    </h3>
                    {renderClaimList(opportunities, "ai")}
                  </div>
                )}
              </div>

              {(insight.scenarios || []).length > 0 && (
                <div className="ins-scenarios">
                  {insight.scenarios.map((s, idx) => (
                    <div key={idx} className="ins-scen-card">
                      <div className="ins-scen-card__name">{unent(s.name)}</div>
                      {s.trigger && (
                        <div className="ins-scen-card__trig">
                          {unent(s.trigger)}
                        </div>
                      )}
                      {s.effect && (
                        <div className="ins-scen-card__eff">
                          {unent(s.effect)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Блок 3: Позиция Альфа-Банка */}
          {((insight.bank_view?.items || []).length > 0 ||
            insight.bank_view?.note ||
            (insight.historical_precedents || []).length > 0) && (
            <section className="ins-sec ins-sec--bank">
              <div className="ins-sec__head">
                <h2>Оценка аналитиков Альфа-Банка</h2>
                <span className="ins-sec__badge">ЦМИ Альфа-Банка</span>
              </div>

              {(insight.bank_view?.items || []).map((b, idx) => {
                const src = (b.evidence || [])
                  .map((eid) => insight.evidence?.[eid])
                  .find((e) => e && e.type === "bank_research");
                return (
                  <blockquote key={idx} className="bank-quote">
                    <div>
                      {unent(b.text)}
                      <InlineCitations
                        ids={b.evidence}
                        claimText={b.text}
                        evidenceMap={insight.evidence}
                        citeNumberMap={citationNumbers}
                      />
                    </div>
                    <footer className="bank-quote__src">
                      {src
                        ? `${unent(src.title)}, ${src.date}${
                            src.stale ? " (архивный выпуск)" : ""
                          }`
                        : "Центр макроэкономического анализа Альфа-Банка"}
                    </footer>
                  </blockquote>
                );
              })}

              {insight.bank_view?.note && (
                <div className="ins-caveat">{unent(insight.bank_view.note)}</div>
              )}

              {(insight.historical_precedents || []).length > 0 && (
                <div className="ins-prec">
                  <div className="ins-prec__title">
                    Исторический ориентир из архива ЦМИ
                  </div>
                  <div className="ins-prec__list">
                    {(insight.historical_precedents || []).map((hp) => (
                      <div key={hp.id} className="ins-prec__item">
                        <div className="ins-prec__top">
                          <b>{unent(hp.title)}</b>
                          {hp.date && (
                            <span className="small muted">{hp.date}</span>
                          )}
                        </div>
                        <p>{unent(hp.excerpt)}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Блок 4: Рекомендуемые шаги и решение банка */}
          <InsightRecommendations
            actionsNoProduct={actionsNoProduct}
            addingTask={addingTask}
            insight={insight}
            citationNumbers={citationNumbers}
            handleAddAction={handleAddAction}
            products={products}
            openDrawer={openDrawer}
            eventTasks={eventTasks}
            eventReqs={eventReqs}
          />

          {/* Заметный блок оценки полезности после прочтения разбора */}
          <InsightFeedback companyName={companyName} feedback={feedback} />

          {/* Полноценный встроенный чат по событию + переход в раздел «Чаты» */}
          <InsightQuestions
            insight={insight}
            companyName={companyName}
            citationNumbers={citationNumbers}
            registerCites={registerCites}
            questions={questions}
          />

          {/* Тихий подвал: дисклеймер + технический паспорт проверки для жюри */}
          <footer className="ins-foot">
            <AiDisclaimer compact />
            <details className="ins-audit-fold no-print">
              <summary>
                Паспорт проверки и трасса AI-агента (
                {insight.mode === "llm" ? "AI + критик" : "детерминированные правила"})
              </summary>
              <div className="ins-audit-fold__body">
                {(insight.confidence?.reasons || []).length > 0 && (
                  <p className="small muted" style={{ marginBottom: 8 }}>
                    Основание оценки надёжности:{" "}
                    {(insight.confidence?.reasons || []).map(unent).join("; ")}.
                  </p>
                )}
                <ol className="timeline">
                  {(insight.trace || []).map((t, idx) => {
                    if (t.type === "tool") {
                      return (
                        <li key={idx} className="t-tool">
                          Инструмент <b>{t.tool}</b>
                          {t.status !== "ok" ? ` — ${t.status}` : ""}, {t.ms} мс
                        </li>
                      );
                    }
                    const warn =
                      t.level === "warn" ||
                      (t.issues && t.issues.length > 0) ||
                      t.step === "adapt";
                    return (
                      <li key={idx} className={warn ? "t-warn" : "t-step"}>
                        <div className="timeline__title">{t.title}</div>
                        {t.issues && t.issues.length > 0 && (
                          <div className="timeline__det">
                            {t.issues.map((iss, j) => (
                              <div key={j}>{iss.message}</div>
                            ))}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
                <div className="small muted" style={{ marginTop: 8 }}>
                  Вызовов LLM: {insight.usage?.llm_calls?.length || 0}, время расчёта:{" "}
                  {insight.usage?.elapsed_sec || 0} с.
                </div>
              </div>
            </details>
          </footer>
        </div>

        {/* Правая контекстная колонка (Perplexity / AlphaSense style) */}
        <aside className="ins-side">
          {/* 1. Источники разбора на уровне глаз */}
          {<InsightSources
            usedEvidence={usedEvidence}
            citationNumbers={citationNumbers}
            insight={insight}
            openDrawer={openDrawer}
          />}

          {/* 2. Компактный калькулятор эффекта в ₽ («Что если») */}
          <InsightCalculator insight={insight} companyContext={companyContext} role={role} controls={calculatorInputs} />

          {/* 3. Связи и контрагенты — только если реально есть в данных */}
          {<InsightCounterparties
            allCounterparties={allCounterparties}
            openDrawer={openDrawer}
            insight={insight}
          />}

          {/* 4. Связанные события */}
          {<InsightRelatedEvents insight={insight} factors={factors} />}
        </aside>
      </div>
    </div>
  );
};
