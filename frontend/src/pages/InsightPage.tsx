import {
  InsightCalculator,
  useCalculatorInputs,
} from "../features/insight/InsightCalculator";
import { InsightFeedback } from "../features/insight/InsightFeedback";
import { InsightQuestions } from "../features/insight/InsightQuestions";
import { useInsightFeedback } from "../features/insight/useInsightFeedback";
import { useInsightQuestions } from "../features/insight/useInsightQuestions";
import { STAGES, useInsightReport } from "../features/insight/useInsightReport";
import { CalendarPlus, Check, Download, ExternalLink } from "lucide-react";
import { useCallback } from "react";
import { useCompanyContext } from "../api/companyContext";
import { useAddTask } from "../features/actions/useAddTask";
import React, { useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import type { InsightActionItem, InsightClaim } from "../types/api";
import { dedupeFacts, OWNER, safeUrl, short, unent, whyLine } from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import {
  AiDisclaimer,
  ImpactTag,
  InlineCitations,
  OriginTag,
} from "../components/Widgets/Badges";
import { PdfDownloadLink } from "../components/Widgets/PdfDownloadLink";
import { InsightBankAnalytics } from "../features/insight/InsightBankAnalytics";
import { InsightDetail } from "../features/insight/InsightDetail";
import { insightDisplayTitle, selectInsightAction } from "../features/insight/insightDecision";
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
  const userId = useAppStore((s) => s.me?.user.id);
  const context = (state as { portfolioInsight?: PortfolioInsightContext } | null)?.portfolioInsight;
  const portfolio = mode === "event" && context?.eventId === id && context?.returnView.userId === userId ? context : undefined;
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
  const { report, error, stageIdx, elapsedSec, isComposing, retry } = useInsightReport(id, mode, resetInteractions, portfolio?.companyId);
  const feedback = useInsightFeedback(report, me);

  const targetCompanyId = report?.company_id || portfolio?.companyId || companyId;

  const { data: companyContext } = useCompanyContext(targetCompanyId, role);

  const calculatorInputs = useCalculatorInputs(companyContext);

  if (isComposing) {
    const q = id ? quickScores[id] : undefined;
    const titleText = report?.business_signal?.headline || report?.headline || report?.event?.title || q?.event?.title;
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
            {impactVal && (
              <div className="ins-kpis-row">
                <ImpactTag impact={impactVal} />
              </div>
            )}
            <h1 className="ins-doc-head__title">{insightDisplayTitle(titleText, impactVal)}</h1>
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
        <button type="button" className="btn btn--primary" onClick={retry}>Повторить</button>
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

  const handleAddAction = (action: InsightActionItem, due?: string) =>
    addTask({
      company_id: insight.company.id,
      text: action.text,
      owner: (action.owner_role && OWNER[action.owner_role]) || action.owner_role || "",
      priority: action.priority,
      due,
      event_id: insight.event_id,
      insight_id: insight.id,
    });

  const handleDiscussManager = (action: InsightActionItem) => {
    openDrawer({
      kind: "bank_request",
      title: "Обсудить с менеджером",
      bankRequest: {
        kind: "manager",
        companyId: insight.company.id,
        eventId: insight.event_id,
        headline: insight.headline,
        defaultMessage:
          `Добрый день! По событию «${unent(event.title)}» хотим обсудить следующий шаг для ${companyName}: ` +
          `${unent(action.text)}`,
      },
    });
  };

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

  const topAction = selectInsightAction(actionsNoProduct, insight.role || role);
  const topActionTask = topAction
    ? eventTasks.find((task) => task.text === topAction.text && task.status !== "done")
    : undefined;

  return (
    <div className="ins-page">
      {/* Чистая навигация назад */}
      {portfolio && <PortfolioInsightNav context={portfolio} />}
      <div className="ins-topbar no-print">
        {!portfolio && <a className="back" href="#/radar">← Бизнес-радар</a>}
        <button
          type="button"
          className={`ins-doc-btn ${reminded ? "is-done" : ""}`}
          onClick={handleRemindCalendar}
          disabled={reminded}
        >
          {reminded ? <Check size={16} aria-hidden="true" /> : <CalendarPlus size={16} aria-hidden="true" />}
          {reminded ? "Добавлено в календарь" : "Напомнить в календаре"}
        </button>
      </div>

      {/* Шапка документа (Executive Summary) */}
      <InsightHeader
        companyName={companyName}
        insight={insight}
        event={event}
        usedEvidence={usedEvidence}
        topAction={topAction}
        topActionTask={topActionTask}
        addingTask={addingTask}
        onAddTopAction={handleAddAction}
        onDiscussManager={handleDiscussManager}
      />

      {insight.status === "draft" && (
        <p className="small muted no-print" role="status">
          Разбор по источникам готов. AI уточняет выводы в фоне.
        </p>
      )}

      {/* Позиция Альфа-Банка (ЦМИ) — поднята сразу под шапку и выделена визуально */}
      <InsightBankAnalytics
        insight={insight}
        citationNumbers={citationNumbers}
        prominent
      />

      <div className="ins-details" key={insight.id}>
        <InsightDetail title="Почему это касается вашего бизнеса">
          <section className="ins-sec">
            <div className="ins-sec__head">
              <h2>Факты и цепочка влияния</h2>
            </div>

            {insight.business_signal?.basis && (
              <p className="ins-caveat">{unent(insight.business_signal.basis)}</p>
            )}
            <InsightImpactChain
              insight={insight}
              companyName={companyName}
              openDrawer={openDrawer}
            />

            {renderClaimList(insight.why_it_matters || [], "ai")}
          </section>

          <InsightCounterparties
            allCounterparties={allCounterparties}
            openDrawer={openDrawer}
            insight={insight}
          />
        </InsightDetail>

        <InsightDetail title="Риски и возможности">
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

          <InsightCalculator
            insight={insight}
            companyContext={companyContext}
            role={role}
            controls={calculatorInputs}
          />
        </InsightDetail>

        <InsightDetail title="Ссылки и цитаты">
          {event.link && (
            <a className="link" href={safeUrl(event.link)} target="_blank" rel="noopener noreferrer">
              Открыть первоисточник <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
          {usedEvidence.length === 0 && !event.link && <p>Источники пока не указаны.</p>}
          <InsightSources
            usedEvidence={usedEvidence}
            citationNumbers={citationNumbers}
            insight={insight}
            openDrawer={openDrawer}
          />
        </InsightDetail>

        <InsightDetail title="Полный отчёт и PDF">
          <div className="ins-doc-head__toolbar no-print">
            <PdfDownloadLink
              className="btn ins-doc-btn ins-doc-btn--primary"
              id="reportBtn"
              href={`/api/v2/insights/${encodeURIComponent(insight.id)}/pdf`}
            >
              <Download size={16} aria-hidden="true" />
              Скачать отчёт PDF
            </PdfDownloadLink>
          </div>

          <section className="ins-sec">
            <div className="ins-sec__head"><h2>Что произошло</h2></div>
            <p>{unent(insight.what_happened?.summary || event.summary || event.title)}</p>
            {renderClaimList(facts, "fact")}
            {(insight.what_happened?.unknowns || []).length > 0 && (
              <div className="ins-caveat">
                <b>Требует уточнения</b>
                <ul>
                  {insight.what_happened.unknowns.map((item, index) => <li key={index}>{unent(item)}</li>)}
                </ul>
              </div>
            )}
          </section>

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

          <InsightRelatedEvents insight={insight} factors={factors} />
        </InsightDetail>
      </div>
      <InsightFeedback companyName={companyName} feedback={feedback} />
      <InsightQuestions
        insight={insight}
        citationNumbers={citationNumbers}
        registerCites={registerCites}
        questions={questions}
      />
      <AiDisclaimer compact />
    </div>
  );
};
