import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import type {
  BankRequestRecord,
  CompanyContextResponse,
  InsightClaim,
  InsightReport,
  TaskRecord,
} from "../types/api";
import {
  cap,
  CHANNEL,
  CONF,
  dedupeFacts,
  EV_TYPE_LABELS,
  fmtDate,
  fmtDay,
  IMPACT,
  OWNER,
  plusDays,
  safeUrl,
  SEV,
  short,
  unent,
  whyLine,
} from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import {
  AiDisclaimer,
  getRefInfo,
  ImpactTag,
  InlineCitations,
  OriginTag,
  ScoreBadge,
} from "../components/Widgets/Badges";

const STAGES = [
  "Загружаю профиль компании, группу и контрагентов",
  "Классифицирую событие и оцениваю релевантность",
  "Планирую анализ и ищу позицию Альфа-Банка",
  "Прослеживаю цепочку через контрагентов и связанные события",
  "Формирую интерпретацию",
  "Проверяю выводы по источникам и при необходимости исправляю",
];

function buildRequestDraft(
  kind: string,
  product: string,
  d: InsightReport
): string {
  const lines: string[] = [];
  lines.push(`По событию: «${unent(d.headline)}».`);
  const risk = d.consequences?.risks?.[0];
  if (risk) {
    lines.push(
      `Главный риск по разбору: ${unent(risk.text).replace(/\.$/, "")}.`
    );
  }
  if (kind === "application" && product) {
    lines.push(`Хотим обсудить продукт «${product}» в связи с этим.`);
  } else if (product) {
    lines.push(`Хотим обсудить раздел «${product}».`);
  } else if (kind === "manager") {
    lines.push("Хотим обсудить, что из продуктов банка поможет.");
  } else if (kind === "callback") {
    lines.push("Перезвоните, пожалуйста, в удобное время.");
  }
  return lines.join(" ");
}

export const InsightPage: React.FC<{ mode: "event" | "insight" }> = ({
  mode,
}) => {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const companyId = useAppStore((s) => s.companyId);
  const setCompanyId = useAppStore((s) => s.setCompanyId);
  const role = useAppStore((s) => s.role);
  const factors = useAppStore((s) => s.factors);
  const quickScores = useAppStore((s) => s.quickScores);
  const tasks = useAppStore((s) => s.tasks);
  const requests = useAppStore((s) => s.requests);
  const setTasksAndRequests = useAppStore((s) => s.setTasksAndRequests);
  const addPendingInsight = useAppStore((s) => s.addPendingInsight);
  const openDrawer = useAppStore((s) => s.openDrawer);
  const showToast = useAppStore((s) => s.showToast);

  const [stageIdx, setStageIdx] = useState(0);
  const [report, setReport] = useState<InsightReport | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  // What-If interactive state
  const [wiDebt, setWiDebt] = useState<number>(0);
  const [wiRate, setWiRate] = useState<number>(1);
  const [wiImp, setWiImp] = useState<number>(0);
  const [wiFx, setWiFx] = useState<number>(10);
  const [wiCov, setWiCov] = useState<number>(60);

  // Follow-up Q&A state
  const [askInput, setAskInput] = useState("");
  const [askHistory, setAskHistory] = useState<
    Array<{
      q: string;
      a?: { answer: string; origin?: string; evidence?: string[] };
      loading?: boolean;
      error?: string;
    }>
  >([]);
  const [feedbackRating, setFeedbackRating] = useState<number | null>(null);
  const [remindedIndices, setRemindedIndices] = useState<Set<number>>(
    new Set()
  );

  // Stage animation timer while loading
  useEffect(() => {
    if (!loading) return;
    setStageIdx(0);
    const timer = setInterval(() => {
      setStageIdx((prev) => (prev < STAGES.length - 1 ? prev + 1 : prev));
    }, 5500);
    return () => clearInterval(timer);
  }, [loading, id]);

  // Load or generate insight
  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoading(true);
    setError("");
    setReport(null);
    setAskHistory([]);
    setFeedbackRating(null);
    setRemindedIndices(new Set());

    const run = async () => {
      try {
        let res: InsightReport;
        if (mode === "event") {
          res = await api<InsightReport>("/api/v2/insights", {
            method: "POST",
            body: { company_id: companyId, event_id: id, role },
          });
          if (active) {
            window.history.replaceState(null, "", `#/insight/${res.id}`);
          }
        } else {
          res = await api<InsightReport>(
            `/api/v2/insights/${encodeURIComponent(id)}`
          );
        }
        if (!active) {
          if (res.status === "draft") {
            addPendingInsight(res.id, res.headline || "");
          }
          return;
        }
        if (res.company_id && res.company_id !== companyId) {
          setCompanyId(res.company_id);
        }
        setReport(res);
        if (res.status === "draft") {
          addPendingInsight(res.id, res.headline || "");
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    };
    run();
    return () => {
      active = false;
    };
  }, [id, mode]);

  // Poll draft insight until ready
  useEffect(() => {
    if (!report || report.status !== "draft") return;
    const timer = setTimeout(async () => {
      try {
        const d = await api<InsightReport>(
          `/api/v2/insights/${encodeURIComponent(report.id)}`
        );
        if (d.status !== "draft") {
          setReport(d);
          showToast(
            d.mode === "llm" ? "Разбор уточнён AI" : "Разбор готов"
          );
        } else {
          setReport({ ...d });
        }
      } catch {
        // retry
      }
    }, 3500);
    return () => clearTimeout(timer);
  }, [report, showToast]);

  const targetCompanyId = report?.company_id || companyId;

  const { data: ctx } = useQuery({
    queryKey: ["company-context", targetCompanyId, role],
    enabled: Boolean(targetCompanyId),
    queryFn: () =>
      api<CompanyContextResponse>(
        `/api/v2/companies/${encodeURIComponent(
          targetCompanyId
        )}/context?role=${role}`
      ),
  });

  // Initialize What-If defaults when ctx loads
  useEffect(() => {
    if (!ctx?.company) return;
    const rev = ctx.company.revenue || 0;
    const mln = (v: number) => Math.round(v / 1e6);
    const hasCredit = (ctx.company.products || []).some((p) =>
      /кредит|лизинг|овердрафт/i.test(p)
    );
    setWiDebt(hasCredit ? mln(rev * 0.15) : 0);
    setWiImp((ctx.company.fts_countries || []).length ? mln(rev * 0.2) : 0);
  }, [ctx]);

  if (loading) {
    const q = id ? quickScores[id] : undefined;
    return (
      <div>
        <a className="back" href="#/radar">
          ← К ленте
        </a>
        {q && (
          <div className="panel qa">
            <div className="qa__row">
              <div>
                <ImpactTag impact={q.impact} />
                <div className="qa__title">{unent(q.event.title)}</div>
                <div className="small muted">
                  {q.event.source_tag || ""} · быстрая оценка до полного разбора
                </div>
              </div>
              <ScoreBadge score={q.relevance} />
            </div>
            <p className="item__why">{whyLine(q)}</p>
          </div>
        )}
        <div className="working" aria-busy="true">
          <h2>Агент готовит разбор для {companyId}</h2>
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
            Предварительный разбор будет готов через несколько секунд; затем AI
            уточнит его и проверит выводы по источникам. Готовый разбор
            сохраняется в истории.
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

  const d = report;
  const ev = d.event;
  const actionsNoProduct = (d.actions || []).filter((a) => !a.product);
  const products = (d.actions || []).filter((a) => a.product);
  const evList = Object.entries(d.evidence || {}).filter(([, v]) => v.used);
  const facts = dedupeFacts(d.what_happened?.facts, [
    ev.title,
    d.what_happened?.summary,
  ]);

  // Build deterministic citation number map across all claims in the report
  const citeMap: Record<string, number> = {};
  let citeSeq = 0;
  const registerCites = (ids?: string[]) => {
    for (const cid of ids || []) {
      if (!citeMap[cid]) citeMap[cid] = ++citeSeq;
    }
  };
  facts.forEach((f) => registerCites(f.evidence));
  (d.why_it_matters || []).forEach((x) => registerCites(x.evidence));
  (d.consequences?.risks || []).forEach((x) => registerCites(x.evidence));
  (d.consequences?.opportunities || []).forEach((x) =>
    registerCites(x.evidence)
  );
  actionsNoProduct.forEach((a) => registerCites(a.evidence));
  (d.bank_view?.items || []).forEach((b) => registerCites(b.evidence));
  evList.forEach(([eid]) => {
    if (!citeMap[eid]) citeMap[eid] = ++citeSeq;
  });

  const renderClaimList = (items: InsightClaim[], fallbackOrigin: string) => {
    if (!items || !items.length) {
      return <p className="muted small">Нет данных.</p>;
    }
    return (
      <ul className="claims">
        {items.map((x, idx) => (
          <li key={idx} className="claim">
            {(x.origin || fallbackOrigin) !== fallbackOrigin && (
              <OriginTag origin={x.origin} />
            )}
            <div>
              <div className="claim__text">
                {unent(x.text)}
                <InlineCitations
                  ids={x.evidence}
                  claimText={x.text}
                  evidenceMap={d.evidence}
                  citeNumberMap={citeMap}
                />
              </div>
              {x.mechanism && (
                <div className="claim__sub">
                  Механизм: {unent(x.mechanism)}
                  {x.horizon ? `. Горизонт: ${unent(x.horizon)}` : ""}
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    );
  };

  // Impact Map reasons
  const factorReasons = (d.relevance?.reasons || [])
    .filter((r) => r.type === "factor")
    .slice(0, 3);

  // What-If check
  const factorSet = new Set(
    (d.relevance?.reasons || [])
      .filter((r) => r.type === "factor")
      .map((r) => r.factor)
  );
  const showRate = factorSet.has("key_rate") || factorSet.has("bond_market");
  const showFx =
    factorSet.has("fx_rub") ||
    factorSet.has("fx_cny") ||
    factorSet.has("import_costs");

  const rev = ctx?.company?.revenue || 0;
  const hasCredit = (ctx?.company?.products || []).some((p) =>
    /кредит|лизинг|овердрафт/i.test(p)
  );
  const rateCost = showRate ? (wiDebt * wiRate) / 100 : 0;
  const fxCost = showFx ? (wiImp * wiFx) / 100 : 0;
  const totalWiCost = rateCost + fxCost;
  const fmtWiRub = (m: number) =>
    `${m >= 0 ? "−" : "+"}${Math.abs(m).toLocaleString("ru-RU", {
      maximumFractionDigits: 1,
    })} млн ₽`;
  const wiShare = rev
    ? ` · ${(((totalWiCost * 1e6) / rev) * 100).toLocaleString("ru-RU", {
        maximumFractionDigits: 2,
      })}% выручки`
    : "";

  // Tasks & requests already done for this event
  const eventTasks = tasks.filter(
    (t) => t.company_id === d.company.id && t.event_id === d.event_id
  );
  const eventReqs = requests.filter(
    (x) => x.company_id === d.company.id && x.event_id === d.event_id
  );

  const handleAddAction = async (a: InsightReport["actions"][0]) => {
    try {
      const r = await api<{ task: TaskRecord; duplicate?: boolean }>(
        "/api/v2/tasks",
        {
          method: "POST",
          body: {
            company_id: d.company.id,
            text: a.text,
            owner: (a.owner_role && OWNER[a.owner_role]) || a.owner_role || "",
            priority: a.priority,
            event_id: d.event_id,
            insight_id: d.id,
          },
        }
      );
      const [tRes, rRes] = await Promise.all([
        api<{ tasks: TaskRecord[] }>("/api/v2/tasks"),
        api<{ items: BankRequestRecord[] }>("/api/v2/requests"),
      ]);
      setTasksAndRequests(tRes.tasks, rRes.items);
      queryClient.invalidateQueries({ queryKey: ["tasks-requests"] });
      showToast(
        r.duplicate
          ? "Это действие уже в «Моих действиях»"
          : `Добавлено в «Мои действия»${
              r.task.owner ? `: ${r.task.owner}` : ""
            }, до ${fmtDay(r.task.due)}`,
        false,
        { label: "Открыть", href: "#/actions" }
      );
    } catch (e) {
      showToast(`Не удалось добавить: ${(e as Error).message}`, true);
    }
  };

  const handleAddReminder = async (
    a: InsightReport["actions"][0],
    idx: number
  ) => {
    try {
      const r = await api<{
        reminder: { due: string };
        duplicate?: boolean;
      }>("/api/v2/reminders", {
        method: "POST",
        body: {
          company_id: d.company.id,
          title: a.text,
          due: plusDays(a.priority === "high" ? 7 : 14),
          note: short(d.headline || "", 180),
          event_id: d.event_id,
          insight_id: d.id,
          priority: a.priority || "",
        },
      });
      setRemindedIndices((prev) => new Set(prev).add(idx));
      const when = fmtDay(r.reminder.due);
      showToast(
        r.duplicate
          ? `Уже в календаре на ${when}`
          : `Напоминание на ${when} добавлено в календарь`,
        false,
        { label: "Открыть", href: "#/calendar" }
      );
    } catch (e) {
      showToast(`Не удалось добавить: ${(e as Error).message}`, true);
    }
  };

  const handleAskFollowUp = async (question: string) => {
    const q = question.trim();
    if (!q) return;
    setAskInput("");
    setAskHistory((prev) => [...prev, { q, loading: true }]);
    try {
      const a = await api<{
        answer: string;
        origin?: string;
        evidence?: string[];
      }>(`/api/v2/insights/${encodeURIComponent(d.id)}/ask`, {
        method: "POST",
        body: { question: q },
      });
      setAskHistory((prev) =>
        prev.map((item, idx) =>
          idx === prev.length - 1 ? { q, a } : item
        )
      );
    } catch (e) {
      setAskHistory((prev) =>
        prev.map((item, idx) =>
          idx === prev.length - 1
            ? { q, error: (e as Error).message }
            : item
        )
      );
    }
  };

  const renderArticleNote = () => {
    const a = d.article || {};
    let txt = "";
    if (a.method === "llm") {
      txt = `Выжимка полного текста статьи, сделанная LLM; цифры в фактах сверены с текстом${
        a.dropped_facts
          ? `, отброшено неподтверждённых фактов: ${a.dropped_facts}`
          : ""
      }.`;
    } else if (a.full_text_loaded || a.from_cache) {
      txt = "Ключевые предложения из полного текста статьи.";
    } else if (a.fetch_error) {
      txt = `Полный текст недоступен (${a.fetch_error}) — разбор по заголовку и лиду.`;
    } else if (d.event.kind === "market") {
      txt = "Событие сформировано из официальных рыночных данных.";
    }
    return txt ? (
      <p className="small muted" style={{ margin: "0 0 12px" }}>
        {txt}
      </p>
    ) : null;
  };

  const renderCounterpartyGraph = () => {
    if (!ctx) return <p className="muted small">Нет данных о связях.</p>;
    const hits = new Set((d.counterparty_impact || []).map((h) => h.id));
    const sup = (ctx.counterparties?.suppliers || []).slice(0, 4);
    const cus = (ctx.counterparties?.customers || []).slice(0, 4);
    const grp = (ctx.company?.group?.members || []).slice(0, 3);
    if (!sup.length && !cus.length && !grp.length) {
      return (
        <p className="muted small">У компании нет известных связей в данных.</p>
      );
    }
    const W = 320;
    const H = 266;
    const cx = 160;
    const cy = 105;
    const nodes: Array<{
      id: string;
      okved?: string;
      section_name?: string;
      x: number;
      y: number;
      rel: string;
    }> = [];
    const place = (
      arr: typeof sup,
      x: number,
      rel: string
    ) =>
      arr.forEach((n, i) =>
        nodes.push({
          ...n,
          x,
          y: 30 + (i + 0.5) * (150 / Math.max(arr.length, 1)),
          rel,
        })
      );
    place(sup, 46, "Поставщик");
    place(cus, W - 46, "Покупатель");
    grp.forEach((n, i) =>
      nodes.push({ ...n, x: cx - 70 + i * 70, y: 215, rel: "Группа" })
    );

    return (
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Граф контрагентов компании"
      >
        <text x={46} y={14} textAnchor="middle" fontSize={10} fill="var(--ink-3)">
          поставщики
        </text>
        <text
          x={W - 46}
          y={14}
          textAnchor="middle"
          fontSize={10}
          fill="var(--ink-3)"
        >
          покупатели
        </text>
        {nodes.map((n, i) => (
          <line
            key={`l-${i}`}
            x1={cx}
            y1={cy}
            x2={n.x}
            y2={n.y}
            stroke={hits.has(n.id) ? "var(--risk)" : "var(--line)"}
            strokeWidth={hits.has(n.id) ? 2.5 : 1.5}
          />
        ))}
        <circle cx={cx} cy={cy} r={30} fill="var(--inv)" />
        <text
          x={cx}
          y={cy + 4}
          textAnchor="middle"
          fontSize={11}
          fontWeight={700}
          fill="#fff"
        >
          {ctx.company.id}
        </text>
        {nodes.map((n, i) => (
          <g
            key={`n-${i}`}
            style={{ cursor: "pointer" }}
            role="button"
            tabIndex={0}
            aria-label={`${n.rel} ${n.id}: открыть карточку уязвимости`}
            onClick={() =>
              openDrawer({
                kind: "counterparty",
                title: `${n.rel} ${n.id}`,
                counterparty: { companyId: ctx.company.id, cpId: n.id, label: n.rel },
              })
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openDrawer({
                  kind: "counterparty",
                  title: `${n.rel} ${n.id}`,
                  counterparty: { companyId: ctx.company.id, cpId: n.id, label: n.rel },
                });
              }
            }}
          >
            <title>
              {n.rel} {n.id}: {n.okved || "нет данных"} (нажмите для деталей)
            </title>
            <circle
              cx={n.x}
              cy={n.y}
              r={17}
              fill={hits.has(n.id) ? "var(--risk-wash)" : "var(--bg)"}
              stroke={hits.has(n.id) ? "var(--risk)" : "var(--line)"}
              strokeWidth={1.5}
            />
            <text
              x={n.x}
              y={n.y + 4}
              textAnchor="middle"
              fontSize={9.5}
              fill="var(--ink-2)"
            >
              {n.id.replace("U_", "")}
            </text>
            <text
              x={n.x}
              y={n.y + 30}
              textAnchor="middle"
              fontSize={9}
              fill="var(--ink-3)"
            >
              {short(n.section_name || "нет данных", 14)}
            </text>
          </g>
        ))}
        {grp.length > 0 && (
          <text
            x={cx}
            y={262}
            textAnchor="middle"
            fontSize={9}
            fill="var(--ink-3)"
          >
            компании вашей группы
          </text>
        )}
      </svg>
    );
  };

  return (
    <div>
      <div className="report-bar">
        <a className="back" href="#/radar">
          ← К ленте
        </a>
      </div>

      {d.status === "draft" && (
        <div className="banner" id="draftBanner" role="status">
          <span className="spinner" />
          <div>
            <b>Предварительный разбор на правилах.</b> AI уточняет формулировки
            и проверяет выводы по источникам, обычно 20–40 секунд. Страница
            обновится сама.
          </div>
        </div>
      )}

      <section className="ins-hero">
        <div className="ins-hero__event">
          <span>
            {ev.is_synthetic
              ? "Синтетическое событие для демонстрации"
              : ev.source_tag || ""}
            , {fmtDate(ev.published)}
          </span>
          {ev.is_synthetic && <span className="demo-tag">Демо</span>}
          <span>
            Для: {d.company.id}, {d.role_label}
          </span>
        </div>

        <h1>{unent(d.headline)}</h1>

        <div className="ins-hero__badges">
          <ImpactTag impact={d.impact} />
          <span className="ins-hero__meta">
            {cap(SEV[d.severity] || "")} · Горизонт:{" "}
            {String(d.horizon || "").replace(/\s*\(.*\)\s*$/, "")} ·{" "}
            <span title={(d.confidence?.reasons || []).join("\n")}>
              Уверенность:{" "}
              {(CONF[d.confidence?.level] || "Средняя").toLowerCase()}
            </span>
          </span>
        </div>

        {ev.link ? (
          <a
            className="origin-link"
            href={safeUrl(ev.link)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Читать оригинал новости: {ev.source_tag || "источник"} ↗
          </a>
        ) : (
          <div className="small muted" style={{ marginTop: 10 }}>
            {ev.is_synthetic
              ? "Демонстрационное событие: первоисточника нет."
              : "Ссылка на оригинал недоступна."}
          </div>
        )}

        <div className="ins-hero__actions">
          <a
            className="btn"
            href={`/api/v2/insights/${encodeURIComponent(d.id)}/pdf`}
            download
          >
            ⬇ Скачать PDF
          </a>
          <a className="btn btn--ghost" href="#/history">
            История отчётов
          </a>
        </div>
      </section>

      <AiDisclaimer showLegend />

      <div className="ins-grid">
        <div>
          {/* Карта влияния */}
          {factorReasons.length > 0 && (
            <section className="q imap">
              <div className="q__head">
                <h2>Карта влияния</h2>
                <span className="q__src">
                  событие → фактор → признак компании → эффект
                </span>
              </div>
              <div className="imap__wrap">
                <div className="imap__node imap__node--event">
                  <small>Событие</small>
                  {short(ev.title, 110)}
                </div>
                <span className="imap__arr" aria-hidden="true">
                  →
                </span>
                <div className="imap__grid">
                  {factorReasons.map((r, idx) => {
                    const t = String(r.text || "");
                    const colonIdx = t.indexOf(":");
                    const featText = short(
                      colonIdx > 0 ? t.slice(colonIdx + 1).trim() : t,
                      90
                    );
                    const effLabel =
                      (r.impact && IMPACT[r.impact]) ||
                      (r.impact === "uncertain"
                        ? "Направление уточняется"
                        : "Под наблюдением");
                    const effCls = ["risk", "opportunity", "mixed"].includes(
                      r.impact || ""
                    )
                      ? r.impact
                      : "watch";

                    return (
                      <div key={idx} className="imap__row">
                        <div className="imap__node">
                          <small>Фактор</small>
                          {r.label}
                          {r.event_signal &&
                            r.event_signal !== "направление не определено" && (
                              <small>{r.event_signal}</small>
                            )}
                        </div>
                        <span className="imap__arr" aria-hidden="true">
                          →
                        </span>
                        <div className="imap__node">
                          <small>
                            {(r.channel_kind && CHANNEL[r.channel_kind]) ||
                              "Признак компании"}
                          </small>
                          {featText}
                        </div>
                        <span className="imap__arr" aria-hidden="true">
                          →
                        </span>
                        <div className={`imap__node imap__node--${effCls}`}>
                          <small>Эффект</small>
                          {effLabel}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* 1. Что произошло */}
          <section className="q">
            <div className="q__head">
              <span className="q__num">1</span>
              <h2>Что произошло</h2>
            </div>
            <p style={{ margin: "0 0 6px" }}>{unent(d.what_happened?.summary)}</p>
            {(facts.length > 0 ||
              (d.what_happened?.unknowns || []).length > 0) && (
              <details className="fold">
                <summary>
                  {facts.length
                    ? `Подробности из статьи (${facts.length})`
                    : "Что неизвестно"}
                </summary>
                {renderArticleNote()}
                {facts.length > 0 && renderClaimList(facts, "fact")}
                {(d.what_happened?.unknowns || []).length > 0 && (
                  <div className="note">
                    Не известно из источника:{" "}
                    {d.what_happened.unknowns.map(unent).join("; ")}
                  </div>
                )}
              </details>
            )}
          </section>

          {/* 2. Почему это важно */}
          <section className="q">
            <div className="q__head">
              <span className="q__num">2</span>
              <h2>Почему это важно для {d.company.id}</h2>
              <span className="q__src">Вывод AI по данным компании</span>
            </div>
            {renderClaimList(d.why_it_matters || [], "ai")}
          </section>

          {/* 3. Какие последствия возможны */}
          <section className="q">
            <div className="q__head">
              <span className="q__num">3</span>
              <h2>Какие последствия возможны</h2>
              <span className="q__src">Вывод AI, проверен по источникам</span>
            </div>
            <div className="cols">
              <div>
                <h3 className="col-title">
                  <span className="dot dot--risk" />
                  Риски
                </h3>
                {renderClaimList(d.consequences?.risks || [], "ai")}
              </div>
              <div>
                <h3 className="col-title">
                  <span className="dot dot--opportunity" />
                  Возможности
                </h3>
                {renderClaimList(d.consequences?.opportunities || [], "ai")}
              </div>
            </div>
            {(d.scenarios || []).length > 0 && (
              <details className="fold">
                <summary>Сценарии развития ({d.scenarios.length})</summary>
                <div className="scen">
                  {d.scenarios.map((s, idx) => (
                    <div key={idx}>
                      <b>{unent(s.name)}</b>
                      {unent(s.trigger || "")}
                      {s.effect && (
                        <div className="muted" style={{ marginTop: 4 }}>
                          {unent(s.effect)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </details>
            )}
          </section>

          {/* «Что если» калькулятор */}
          {(showRate || showFx) && (
            <section className="q whatif">
              <div className="q__head">
                <h2>Что если</h2>
                <span className="q__src">
                  калькулятор ваших допущений, не прогноз
                </span>
              </div>
              <div className="whatif__grid">
                {showRate && (
                  <>
                    <label>
                      Долг с плавающей ставкой, млн ₽
                      <input
                        className="alfa-input"
                        type="number"
                        min={0}
                        step={10}
                        value={wiDebt}
                        onChange={(e) =>
                          setWiDebt(parseFloat(e.target.value) || 0)
                        }
                      />
                    </label>
                    <label>
                      Изменение ставки, п.п.{" "}
                      <b>
                        {wiRate > 0 ? "+" : ""}
                        {wiRate}
                      </b>
                      <input
                        type="range"
                        min={-3}
                        max={3}
                        step={0.25}
                        value={wiRate}
                        onChange={(e) =>
                          setWiRate(parseFloat(e.target.value) || 0)
                        }
                      />
                    </label>
                  </>
                )}
                {showFx && (
                  <>
                    <label>
                      Импортные закупки в год, млн ₽
                      <input
                        className="alfa-input"
                        type="number"
                        min={0}
                        step={10}
                        value={wiImp}
                        onChange={(e) =>
                          setWiImp(parseFloat(e.target.value) || 0)
                        }
                      />
                    </label>
                    <label>
                      Изменение курса, %{" "}
                      <b>
                        {wiFx > 0 ? "+" : ""}
                        {wiFx}%
                      </b>
                      <input
                        type="range"
                        min={-20}
                        max={20}
                        step={1}
                        value={wiFx}
                        onChange={(e) =>
                          setWiFx(parseFloat(e.target.value) || 0)
                        }
                      />
                    </label>
                  </>
                )}
                <label className="wi-cov">
                  Доля хеджирования (Альфа-Банк), % <b>{wiCov}%</b>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={10}
                    value={wiCov}
                    onChange={(e) => setWiCov(parseFloat(e.target.value) || 0)}
                  />
                </label>
              </div>
              <div className="whatif__out">
                {showRate && (
                  <div>
                    <span>Проценты по долгу</span>
                    <b>{fmtWiRub(rateCost)}</b>
                  </div>
                )}
                {showFx && (
                  <div>
                    <span>Себестоимость импорта</span>
                    <b>{fmtWiRub(fxCost)}</b>
                  </div>
                )}
                <div className="whatif__total">
                  <span>Без защиты (итого для прибыли)</span>
                  <b>
                    {fmtWiRub(totalWiCost)}
                    {wiShare}
                  </b>
                </div>
              </div>
              {(() => {
                const cov = wiCov / 100;
                const prod =
                  showRate && showFx
                    ? "Комплексное хеджирование ставки (IRS) и курса (форвард)"
                    : showRate
                    ? "Процентный своп (IRS) / кэп по ставке"
                    : "Валютный форвард / опцион Альфа-Банка";
                const fmtAbs = (m: number) =>
                  `${Math.abs(m).toLocaleString("ru-RU", {
                    maximumFractionDigits: 1,
                  })} млн ₽`;
                if (totalWiCost > 0.05 && cov > 0) {
                  const grossProtected = totalWiCost * cov;
                  const hedgeFee = Math.round(grossProtected * 0.12 * 10) / 10;
                  const netSaved = Math.max(0, grossProtected - hedgeFee);
                  const residual = Math.max(0, totalWiCost - netSaved);
                  const resPct = Math.max(
                    6,
                    Math.round((residual / totalWiCost) * 100)
                  );
                  const parts: string[] = [];
                  if (showRate && wiDebt > 0)
                    parts.push(
                      `долг ${wiDebt} млн ₽ при сдвиге ставки ${
                        wiRate > 0 ? "+" : ""
                      }${wiRate} п.п.`
                    );
                  if (showFx && wiImp > 0)
                    parts.push(
                      `импорт ${wiImp} млн ₽ при сдвиге курса ${
                        wiFx > 0 ? "+" : ""
                      }${wiFx}%`
                    );
                  const summary = `По расчёту симулятора (${parts.join(
                    ", "
                  )}): открытый риск без действий ≈ ${fmtAbs(
                    totalWiCost
                  )}/год. При хеджировании ${wiCov}% через «${prod}» защищённый денежный поток ≈ ${fmtAbs(
                    netSaved
                  )}/год. Просим подготовить индикативные условия.`;
                  return (
                    <div className="wi-compare">
                      <div className="wi-bars">
                        <div className="wi-bar">
                          <div className="wi-bar__head">
                            <span>Бездействовать (открытый риск)</span>
                            <b className="wi-bar__bad">−{fmtAbs(totalWiCost)}</b>
                          </div>
                          <div className="wi-bar__track">
                            <span
                              className="wi-bar__fill wi-bar__fill--bad"
                              style={{ width: "100%" }}
                            />
                          </div>
                        </div>
                        <div className="wi-bar">
                          <div className="wi-bar__head">
                            <span>
                              С защитой «{prod}» ({wiCov}%)
                            </span>
                            <b className="wi-bar__ok">−{fmtAbs(residual)}</b>
                          </div>
                          <div className="wi-bar__track">
                            <span
                              className="wi-bar__fill wi-bar__fill--ok"
                              style={{ width: `${resPct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                      <div className="wi-cta">
                        <div className="wi-save">
                          <span>Защищённый денежный поток</span>
                          <b>+{fmtAbs(netSaved)} / год</b>
                          <small>
                            с учётом индикативной стоимости защиты ≈{" "}
                            {fmtAbs(hedgeFee)}
                          </small>
                        </div>
                        <button
                          className="btn btn--small"
                          type="button"
                          onClick={() =>
                            openDrawer({
                              kind: "bank_request",
                              title: `Оставить заявку: ${prod}`,
                              bankRequest: {
                                kind: "application",
                                product: prod,
                                companyId: d.company.id,
                                eventId: d.event_id,
                                headline: d.headline,
                                defaultMessage: summary,
                              },
                            })
                          }
                        >
                          Зафиксировать условия
                        </button>
                      </div>
                    </div>
                  );
                }
                return (
                  <div className="small muted wi-neutral">
                    {totalWiCost <= 0
                      ? "При благоприятном или нулевом сдвиге защитный инструмент не требуется."
                      : "Увеличьте долю хеджирования выше 0%, чтобы сравнить открытый риск с защитой Альфа-Банка."}
                  </div>
                );
              })()}
              <p className="small muted">
                Начальные значения — грубая оценка от выручки компании
                {hasCredit ? " (есть кредитные продукты)" : ""}; подставьте свои
                цифры. Эффект за 12 месяцев до налогов, не является офертой.
              </p>
            </section>
          )}

          {/* 4. Что можно сделать */}
          <section className="q">
            <div className="q__head">
              <span className="q__num">4</span>
              <h2>Что можно сделать</h2>
              <span className="q__src">Рекомендации AI</span>
            </div>

            {actionsNoProduct.length > 0 ? (
              actionsNoProduct.map((a, idx) => {
                const alreadyInTasks = tasks.some(
                  (t) =>
                    t.company_id === d.company.id &&
                    t.text === a.text &&
                    t.status !== "done"
                );
                const alreadyReminded = remindedIndices.has(idx);
                return (
                  <div key={idx} className="action">
                    <div>
                      {(a.origin || "ai") !== "ai" && (
                        <>
                          <OriginTag origin={a.origin} />{" "}
                        </>
                      )}
                      {unent(a.text)}
                      <InlineCitations
                        ids={a.evidence}
                        claimText={a.text}
                        evidenceMap={d.evidence}
                        citeNumberMap={citeMap}
                      />
                      {a.applicability_note && (
                        <div className="small muted" style={{ marginTop: 4 }}>
                          {unent(a.applicability_note)}
                        </div>
                      )}
                      <div className="action__btns">
                        <button
                          className="btn btn--text small"
                          type="button"
                          data-act={idx}
                          disabled={alreadyInTasks}
                          onClick={() => handleAddAction(a)}
                        >
                          {alreadyInTasks
                            ? "✓ В моих действиях"
                            : "＋ В мои действия"}
                        </button>
                        <button
                          className="btn btn--text small"
                          type="button"
                          disabled={alreadyReminded}
                          onClick={() => handleAddReminder(a, idx)}
                        >
                          {alreadyReminded ? "✓ В календаре" : "📅 Напомнить"}
                        </button>
                      </div>
                    </div>
                    <span className="owner">
                      {(a.owner_role && OWNER[a.owner_role]) ||
                        a.owner_role ||
                        ""}
                      {a.priority === "high" ? ", в первую очередь" : ""}
                    </span>
                  </div>
                );
              })
            ) : (
              <p className="muted small">Нет действий.</p>
            )}

            {products.map((a, idx) => (
              <div key={idx} className="product">
                <div>
                  <div className="product__label">Предложение Альфа-Банка</div>
                  <div>{unent(a.product)}</div>
                </div>
                <button
                  className="btn btn--small"
                  type="button"
                  onClick={() =>
                    openDrawer({
                      kind: "bank_request",
                      title: `Оставить заявку: ${a.product}`,
                      bankRequest: {
                        kind: "application",
                        product: a.product,
                        companyId: d.company.id,
                        eventId: d.event_id,
                        headline: d.headline,
                        defaultMessage: buildRequestDraft(
                          "application",
                          a.product || "",
                          d
                        ),
                      },
                    })
                  }
                >
                  Оставить заявку
                </button>
              </div>
            ))}

            <div className="req-row">
              <button
                className="btn btn--ghost btn--small"
                type="button"
                onClick={() =>
                  openDrawer({
                    kind: "bank_request",
                    title: "Обсудить с менеджером",
                    bankRequest: {
                      kind: "manager",
                      companyId: d.company.id,
                      eventId: d.event_id,
                      headline: d.headline,
                      defaultMessage: buildRequestDraft("manager", "", d),
                    },
                  })
                }
              >
                Обсудить с менеджером
              </button>
              <button
                className="btn btn--ghost btn--small"
                type="button"
                onClick={() =>
                  openDrawer({
                    kind: "bank_request",
                    title: "Заказать обратный звонок",
                    bankRequest: {
                      kind: "callback",
                      companyId: d.company.id,
                      eventId: d.event_id,
                      headline: d.headline,
                      defaultMessage: buildRequestDraft("callback", "", d),
                    },
                  })
                }
              >
                Заказать обратный звонок
              </button>
            </div>

            {(eventTasks.length > 0 || eventReqs.length > 0) && (
              <div id="evDone" className="evdone-box">
                <div className="panel__title">Что уже сделано по событию</div>
                <ul className="evdone">
                  {eventTasks.map((t) => (
                    <li key={`t-${t.id}`} className={`evdone--${t.status}`}>
                      {t.status === "done" ? "✓" : "○"} {unent(t.text)}{" "}
                      <span className="small muted">
                        ·{" "}
                        {t.status === "done"
                          ? "готово"
                          : t.status === "doing"
                          ? "в работе"
                          : "сделать"}
                        {t.owner ? `, ${t.owner}` : ""}
                        {t.due && t.status !== "done"
                          ? `, до ${fmtDay(t.due)}`
                          : ""}
                      </span>
                    </li>
                  ))}
                  {eventReqs.map((x) => (
                    <li key={`r-${x.id}`}>
                      ✉ {x.title}
                      {x.product ? ` · ${x.product}` : ""}{" "}
                      <span className="small muted">
                        · {x.ticket}, {x.status_label}
                      </span>
                    </li>
                  ))}
                </ul>
                <a className="small" href="#/actions">
                  Все действия →
                </a>
              </div>
            )}

            {(d.open_questions || []).length > 0 && (
              <details className="fold">
                <summary>Что стоит уточнить ({d.open_questions.length})</summary>
                <ul>
                  {d.open_questions.map((q, idx) => (
                    <li key={idx}>{unent(q)}</li>
                  ))}
                </ul>
              </details>
            )}
          </section>

          {/* 5. Как это оценивает Альфа-Банк */}
          <section className="q">
            <div className="q__head">
              <span className="q__num">5</span>
              <h2>Как это оценивает Альфа-Банк</h2>
            </div>
            {(d.bank_view?.items || []).map((b, idx) => {
              const src = (b.evidence || [])
                .map((eid) => d.evidence?.[eid])
                .find((e) => e && e.type === "bank_research");
              return (
                <div key={idx} className="bank-quote">
                  {unent(b.text)}
                  <InlineCitations
                    ids={b.evidence}
                    claimText={b.text}
                    evidenceMap={d.evidence}
                    citeNumberMap={citeMap}
                  />
                  <div className="bank-quote__src">
                    {src
                      ? `${unent(src.title)}, ${src.date}${
                          src.stale ? " — отчёт устарел" : ""
                        }`
                      : "Центр макроэкономического анализа"}
                  </div>
                </div>
              );
            })}
            {d.bank_view?.note && (
              <div className="note note--warn">{unent(d.bank_view.note)}</div>
            )}
            {(d.historical_precedents || []).length > 0 && (
              <div className="hist-prec">
                <div className="panel__title">
                  Исторические прецеденты (архив ЦМИ)
                </div>
                <div className="hist-prec__list">
                  {(d.historical_precedents || []).map((hp) => (
                    <div key={hp.id} className="hist-prec__item">
                      <div className="hist-prec__top">
                        <b>{unent(hp.title)}</b>
                        <span className="small muted">
                          {hp.date || ""}
                          {hp.stale ? " · архив" : ""}
                        </span>
                      </div>
                      <p>{unent(hp.excerpt)}</p>
                      {(hp.factors || []).length > 0 && (
                        <div className="hist-prec__tags">
                          {hp.factors.map((f) => (
                            <span key={f} className="chip">
                              {f}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Источники и доказательства */}
          <section className="q">
            <details className="fold fold--plain">
              <summary>
                <b>Источники и доказательства</b> ({evList.length})
              </summary>
              <ul className="evidence">
                {evList
                  .slice()
                  .sort(
                    (a, b) =>
                      (citeMap[a[0]] || 999) - (citeMap[b[0]] || 999)
                  )
                  .map(([eid, v]) => {
                    const rInfo = getRefInfo(eid, d.evidence);
                    return (
                      <li key={eid}>
                        <button
                          type="button"
                          onClick={() =>
                            openDrawer({
                              kind: "evidence",
                              title: unent(v.title),
                              evidenceId: eid,
                              evidence: v,
                            })
                          }
                        >
                          <span className="evidence__id">
                            {citeMap[eid] && (
                              <sup className={`cite cite--${rInfo.cls}`}>
                                {citeMap[eid]}
                              </sup>
                            )}
                            <span className="evidence__id-text">
                              {rInfo.label}
                            </span>
                          </span>
                          <span>
                            <span className="evidence__title">
                              {unent(v.title)}
                            </span>
                            <br />
                            <span className="evidence__meta">
                              {v.cross_source
                                ? `Тот же сюжет: ${v.source || ""}`
                                : EV_TYPE_LABELS[v.type] || v.type}
                              {v.date ? `, ${v.date}` : ""}
                              {v.stale ? ", устарел" : ""}
                              {v.synthetic ? ", демо" : ""}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
              </ul>
              <div className="legend">
                Номер у утверждения — ссылка на источник: наведите, чтобы
                увидеть цитату, нажмите, чтобы открыть.
              </div>
            </details>
          </section>

          {/* Уточнить */}
          <section className="q ask">
            <div className="q__head">
              <h2>Уточнить</h2>
            </div>
            <div className="ask__sugg">
              {[
                "Объясни проще",
                "Что это значит для собственника?",
                "Какие контрагенты затронуты?",
                "Что банк ожидает по этой теме?",
                "Покажи первоисточники",
              ].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => handleAskFollowUp(s)}
                >
                  {s}
                </button>
              ))}
            </div>

            {askHistory.length > 0 && (
              <div className="ask__log">
                {askHistory.map((item, idx) => (
                  <React.Fragment key={idx}>
                    <div className="ask__q">{item.q}</div>
                    {item.loading ? (
                      <div className="ask__a">Ищу ответ в источниках…</div>
                    ) : item.error ? (
                      <div className="ask__a">{item.error}</div>
                    ) : item.a ? (
                      <div className="ask__a">
                        <OriginTag origin={item.a.origin} />
                        <br />
                        {unent(item.a.answer)}
                        <InlineCitations
                          ids={item.a.evidence}
                          claimText={item.a.answer}
                          evidenceMap={d.evidence}
                          citeNumberMap={citeMap}
                        />
                      </div>
                    ) : null}
                  </React.Fragment>
                ))}
              </div>
            )}

            <form
              className="ask__form"
              onSubmit={(e) => {
                e.preventDefault();
                handleAskFollowUp(askInput);
              }}
            >
              <input
                maxLength={500}
                placeholder="Задайте вопрос по этому событию"
                aria-label="Вопрос"
                value={askInput}
                onChange={(e) => setAskInput(e.target.value)}
              />
              <button className="btn" type="submit">
                Спросить
              </button>
            </form>

            <div className="fb">
              Разбор полезен?{" "}
              <button
                type="button"
                className={feedbackRating === 1 ? "is-on" : ""}
                onClick={async () => {
                  setFeedbackRating(1);
                  await api("/api/v2/feedback", {
                    method: "POST",
                    body: {
                      insight_id: d.id,
                      company_id: d.company_id,
                      event_id: ev.id,
                      rating: 1,
                      role: d.role,
                    },
                  });
                  showToast("Спасибо, оценка сохранена");
                }}
              >
                Да
              </button>
              <button
                type="button"
                className={feedbackRating === -1 ? "is-on" : ""}
                onClick={async () => {
                  setFeedbackRating(-1);
                  await api("/api/v2/feedback", {
                    method: "POST",
                    body: {
                      insight_id: d.id,
                      company_id: d.company_id,
                      event_id: ev.id,
                      rating: -1,
                      role: d.role,
                    },
                  });
                  showToast("Спасибо, оценка сохранена");
                }}
              >
                Нет
              </button>
            </div>
          </section>
        </div>

        {/* Правая колонка разбора */}
        <aside className="ins-side">
          <div className="panel">
            <div className="panel__title">Уверенность в выводе</div>
            <div className="conf">
              <span className="conf__level">
                {CONF[d.confidence?.level] || "Средняя"}
              </span>
              <span className="muted">
                {Math.round((d.confidence?.score || 0.7) * 100)}/100
              </span>
            </div>
            <div className="small muted">
              {d.mode === "llm"
                ? "Подготовлено AI, проверено критиком"
                : "Подготовлено аналитиком на правилах"}
            </div>
            <details className="fold">
              <summary>На чём держится оценка</summary>
              <ul>
                {(d.confidence?.reasons || []).map((r, idx) => (
                  <li key={idx}>{unent(r)}</li>
                ))}
              </ul>
            </details>
          </div>

          <div className="panel graph">
            <div className="panel__title">Цепочка контрагентов</div>
            {renderCounterpartyGraph()}
            <div className="small muted">
              Красным выделены контрагенты и компании группы, чья отрасль
              затронута этим событием.{" "}
              {ctx
                ? `Источник связей: ${
                    ctx.counterparties?.graph_source === "top3"
                      ? "топ-контрагенты из профиля"
                      : "платёжные данные"
                  }.`
                : ""}
            </div>
          </div>

          <div className="panel">
            <details className="fold fold--plain">
              <summary>
                <b>Как агент пришёл к выводу</b>
              </summary>
              <ol className="timeline">
                {(d.trace || []).map((t, idx) => {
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
                      {t.plan && (
                        <ol className="timeline__det">
                          {t.plan.map((p, j) => (
                            <li key={j}>{p}</li>
                          ))}
                        </ol>
                      )}
                      {t.queries && (
                        <div className="timeline__det">
                          Запросы:{" "}
                          {t.queries.map((q) => short(q, 60)).join("; ")}
                        </div>
                      )}
                      {t.issues && t.issues.length > 0 && (
                        <div className="timeline__det">
                          {t.issues.map((iss, j) => (
                            <div key={j}>{iss.message}</div>
                          ))}
                        </div>
                      )}
                      {t.counts && (
                        <div className="timeline__det">
                          {Object.entries(t.counts)
                            .map(([k, v]) => `${EV_TYPE_LABELS[k] || k}: ${v}`)
                            .join(", ")}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              <div className="small muted">
                LLM-вызовов: {d.usage?.llm_calls?.length || 0}, стоимость{" "}
                {d.usage?.cost_rub || 0} ₽, время {d.usage?.elapsed_sec || 0} с.
              </div>
            </details>
          </div>

          {(d.related_events || []).length > 0 && (
            <div className="panel">
              <div className="panel__title">Связанные события</div>
              {d.related_events.map((r) => (
                <p key={r.id} style={{ margin: "0 0 10px" }}>
                  <a href={`#/event/${r.id}`}>{unent(r.title)}</a>
                  <br />
                  <span className="small muted">
                    Общие факторы:{" "}
                    {(r.common_factors || [])
                      .map((f) => factors[f]?.short || factors[f]?.label || f)
                      .join(", ")}{" "}
                    · {IMPACT[r.impact] || ""}
                  </span>
                </p>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
