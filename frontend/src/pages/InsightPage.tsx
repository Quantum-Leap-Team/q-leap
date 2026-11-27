import {
  InsightCalculator,
  useCalculatorInputs,
} from "../features/insight/InsightCalculator";
import { InsightFeedback } from "../features/insight/InsightFeedback";
import { InsightQuestions } from "../features/insight/InsightQuestions";
import { useInsightFeedback } from "../features/insight/useInsightFeedback";
import { useInsightQuestions } from "../features/insight/useInsightQuestions";
import {
  REFINE_STAGES,
  STAGES,
  useInsightReport,
} from "../features/insight/useInsightReport";
import { useCompanyContext } from "../api/companyContext";
import { useAddTask } from "../features/actions/useAddTask";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { useParams } from "react-router-dom";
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
import { InsightRecommendations } from "../features/insight/InsightRecommendations";
import { InsightSources } from "../features/insight/InsightSources";
import { InsightCounterparties } from "../features/insight/InsightCounterparties";
import { InsightRelatedEvents } from "../features/insight/InsightRelatedEvents";

export const InsightPage: React.FC<{ mode: "event" | "insight" }> = ({
  mode,
}) => {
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
  const {
    report,
    loading,
    error,
    stageIdx,
    refineIdx,
    hasUpdate,
    applyUpdate,
  } = useInsightReport(id, mode, resetInteractions);
  const feedback = useInsightFeedback(report, me);

  const statusbarRef = useRef<HTMLDivElement | null>(null);

  // Пока обновление ждёт нажатия, помечаем вкладку точкой
  useEffect(() => {
    if (!hasUpdate) return;
    const prev = document.title;
    if (!prev.startsWith("● ")) document.title = `● ${prev}`;
    return () => {
      document.title = prev;
    };
  }, [hasUpdate]);

  const handleApplyUpdate = useCallback(() => {
    if (!hasUpdate) return;
    // Позицию чтения сохраняем: если браузер не компенсировал исчезновение
    // закреплённой плашки (scroll anchoring), правим прокрутку вручную
    const bar = statusbarRef.current;
    const y0 = window.scrollY;
    const barH = bar?.offsetHeight || 0;
    applyUpdate();
    if (barH > 0) {
      requestAnimationFrame(() => {
        if (Math.abs(window.scrollY - y0) < 2) {
          window.scrollTo(0, Math.max(0, y0 - barH));
        }
      });
    }
  }, [applyUpdate, hasUpdate]);

  const targetCompanyId = report?.company_id || companyId;

  const { data: companyContext } = useCompanyContext(targetCompanyId, role);

  const calculatorInputs = useCalculatorInputs(companyContext);

  if (loading) {
    const q = id ? quickScores[id] : undefined;
    return (
      <div>
        <a className="back" href="#/radar">
          ← Бизнес-радар
        </a>
        {q && (
          <div className="panel qa">
            <div className="qa__row">
              <div>
                <ImpactTag impact={q.impact} />
                <div className="qa__title">{unent(q.event.title)}</div>
                <div className="small muted">
                  {q.event.source_tag || ""}, быстрая оценка до полного разбора
                </div>
              </div>
            </div>
            <p className="item__why">{whyLine(q)}</p>
          </div>
        )}
        <div className="working" aria-busy="true">
          <h2>Готовлю разбор события</h2>
          <ol>
            {STAGES.map((s, k) => (
              <li
                key={k}
                className={
                  k < stageIdx ? "is-done" : k === stageIdx ? "is-on" : ""
                }
              >
                {s}
              </li>
            ))}
          </ol>
          <p className="small muted" style={{ marginTop: 14 }}>
            Предварительный разбор откроется через несколько секунд, затем AI
            уточнит формулировки и сверит выводы с источниками.
          </p>
        </div>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="state state--error" role="alert">
        <h3>Не удалось загрузить разбор</h3>
        <p>{error || "Отчёт не найден"}</p>
        <a className="btn btn--ghost" href="#/radar">
          К ленте
        </a>
      </div>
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

  // Compact channel tags (replaces redundant full-width Impact Map table)
  const channelPills = (insight.relevance?.reasons || [])
    .filter((r) => r.label)
    .slice(0, 4);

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

  return (
    <div className={`ins-page${insight.status === "draft" ? " ins-page--status" : ""}`}>
      {/* Чистая навигация назад */}
      <div className="ins-topbar no-print">
        <a className="back" href="#/radar">
          ← Бизнес-радар
        </a>
      </div>

      {/* Закреплённая плашка статуса: черновик уточняется / версия готова */}
      {insight.status === "draft" && (
        <div
          ref={statusbarRef}
          id="draftBanner"
          className={`banner ins-statusbar no-print${
            hasUpdate ? " ins-statusbar--ready" : ""
          }`}
          role="status"
          aria-live="polite"
        >
          {hasUpdate ? (
            <>
              <span className="ins-statusbar__mark" aria-hidden="true">
                <Check size={16} />
              </span>
              <div className="ins-statusbar__text">
                <b>Готова уточнённая версия от AI</b>
              </div>
              <button
                type="button"
                className="btn ins-statusbar__btn"
                onClick={handleApplyUpdate}
              >
                Показать
              </button>
            </>
          ) : (
            <>
              <span className="spinner" aria-hidden="true" />
              <div className="ins-statusbar__text">
                AI уточняет разбор · обычно 15–45 с.
                {/* Динамическая смена этапов (key перезапускает анимацию появления) */}
                <div className="banner__step" key={refineIdx}>
                  Шаг {refineIdx + 1} из {REFINE_STAGES.length}:{" "}
                  {REFINE_STAGES[refineIdx]}
                </div>
              </div>
            </>
          )}
        </div>
      )}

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
      />

      {/* Основная сетка: Документ + Правая панель контекста */}
      <div className="ins-grid">
        <div className="ins-main">
          {/* Блок 1: Связь с вашим бизнесом */}
          <section className="ins-sec">
            <div className="ins-sec__head">
              <h2>Почему это касается вашего бизнеса</h2>
            </div>

            {channelPills.length > 0 && (
              <div className="ins-channels">
                {channelPills.map((r, idx) => (
                  <span key={idx} className="ins-channel-chip">
                    <b>{r.label}</b>
                    {r.event_signal &&
                      r.event_signal !== "направление не определено" && (
                        <span> — {r.event_signal}</span>
                      )}
                  </span>
                ))}
              </div>
            )}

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
