import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  ArrowUpRight,
  CalendarPlus,
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  MessageSquare,
  Plus,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { api } from "../api/client";
import { PdfDownloadLink } from "../components/Widgets/PdfDownloadLink";
import type {
  BankRequestRecord,
  CompanyContextResponse,
  InsightClaim,
  InsightReport,
  TaskRecord,
} from "../types/api";
import {
  CONF,
  dedupeFacts,
  EV_TYPE_LABELS,
  fmtDate,
  fmtDay,
  IMPACT,
  isoNow,
  OWNER,
  safeUrl,
  SEV,
  short,
  unent,
  whyLine,
} from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import {
  ChatLogEntry,
  ChatThread,
  loadChatThreads,
  saveChatThreads,
} from "../components/Modals/FloatingChatAndTour";
import {
  AiDisclaimer,
  getRefInfo,
  ImpactTag,
  InlineCitations,
  OriginTag,
  ScoreBadge,
} from "../components/Widgets/Badges";

interface InlineQaEntry {
  id: string;
  question: string;
  answer?: string;
  origin?: string;
  evidence?: string[];
  error?: string;
  loading?: boolean;
  t: string;
}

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
  } else {
    lines.push("Хотим обсудить, что из инструментов банка поможет.");
  }
  return lines.join(" ");
}

function formatExecutiveCopy(d: InsightReport, compLabel: string): string {
  const lines: string[] = [];
  lines.push(`📌 ${unent(d.headline)}`);
  lines.push(`Компания: ${compLabel} (${d.role_label || "руководитель"})`);
  if (d.what_happened?.summary) {
    lines.push(`\nСуть: ${unent(d.what_happened.summary)}`);
  }
  const topWhy = d.why_it_matters?.[0]?.text;
  if (topWhy) {
    lines.push(`Почему важно: ${unent(topWhy)}`);
  }
  const topRisk = d.consequences?.risks?.[0]?.text;
  const topOpp = d.consequences?.opportunities?.[0]?.text;
  if (topRisk) lines.push(`Риск: ${unent(topRisk)}`);
  else if (topOpp) lines.push(`Возможность: ${unent(topOpp)}`);
  const topBank = d.bank_view?.items?.[0]?.text;
  if (topBank) lines.push(`Позиция Альфа-Банка: ${unent(topBank)}`);
  const acts = (d.actions || []).filter((a) => !a.product).slice(0, 2);
  if (acts.length) {
    lines.push(
      `Действия:\n` + acts.map((a) => `• ${unent(a.text)}`).join("\n")
    );
  }
  return lines.join("\n");
}

type FeedbackRating = 1 | -1;
type FeedbackState = { rating: FeedbackRating | null };

export const InsightPage: React.FC<{ mode: "event" | "insight" }> = ({
  mode,
}) => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const me = useAppStore((s) => s.me);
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
  const closeChat = useAppStore((s) => s.closeChat);
  const showToast = useAppStore((s) => s.showToast);

  const [stageIdx, setStageIdx] = useState(0);
  const [report, setReport] = useState<InsightReport | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [reminded, setReminded] = useState(false);

  // Inline Q&A chat state
  const [qaItems, setQaItems] = useState<InlineQaEntry[]>([]);
  const [qaInput, setQaInput] = useState("");
  const [qaBusy, setQaBusy] = useState(false);

  // What-If interactive state
  const [wiDebt, setWiDebt] = useState<number>(0);
  const [wiRate, setWiRate] = useState<number>(1);
  const [wiImp, setWiImp] = useState<number>(0);
  const [wiFx, setWiFx] = useState<number>(10);
  const [wiCov, setWiCov] = useState<number>(60);

  const feedbackId = report?.id;
  const feedbackUser = me?.user.id;
  const canRate = Boolean(feedbackId && feedbackUser && me?.companies.some((c) => c.id === report?.company_id));
  const feedbackQuery = useQuery({
    queryKey: ["insight-feedback", feedbackUser, feedbackId],
    enabled: canRate,
    staleTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      api<FeedbackState>(`/api/v2/feedback/${encodeURIComponent(feedbackId!)}`, { signal }),
  });
  const feedbackRating = feedbackQuery.data?.rating ?? null;
  const feedbackInFlight = useRef(false);
  const feedbackMutation = useMutation({
    mutationFn: ({ insightId, rating }: { insightId: string; login: string; rating: FeedbackRating }) =>
      api<FeedbackState>("/api/v2/feedback", {
        method: "POST",
        body: { insight_id: insightId, rating },
      }),
    onMutate: (vote) => queryClient.cancelQueries({ queryKey: ["insight-feedback", vote.login, vote.insightId] }),
    onSuccess: (result, vote) => {
      queryClient.setQueryData(["insight-feedback", vote.login, vote.insightId], result);
      const affected = ["feed", "portfolio", "portfolio-matrix", "quality-dashboard"];
      void queryClient.invalidateQueries({ predicate: ({ queryKey }) => affected.some((key) => key === queryKey[0]) });
      showToast("Оценка сохранена");
    },
    onError: (err, vote) => {
      void queryClient.invalidateQueries({ queryKey: ["insight-feedback", vote.login, vote.insightId] });
      showToast(`Не удалось сохранить оценку: ${err.message}`, true);
    },
    onSettled: () => {
      feedbackInFlight.current = false;
    },
  });
  const feedbackDisabled = !canRate || feedbackQuery.isPending || feedbackQuery.isError || feedbackMutation.isPending;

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
    setCopied(false);
    setReminded(false);
    setQaItems([]);
    setQaInput("");
    setQaBusy(false);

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
    const rev = ctx.company.effective_revenue ?? ctx.company.revenue ?? 0;
    const mln = (v: number) => Math.round(v / 1e6);
    const flags = (ctx.company.profile_flags || {}) as Record<string, boolean>;
    const hasCredit =
      Boolean(flags.has_credit) ||
      (ctx.company.products || []).some((p) =>
        /кредит|лизинг|овердрафт/i.test(p)
      );
    const hasFts =
      Boolean(flags.has_fts) || (ctx.company.fts_countries || []).length > 0;
    const impShare = (ctx.company.user_overrides?.import_share_pct ?? 20) / 100;
    setWiDebt(hasCredit ? Math.max(20, mln(rev * 0.15)) : 0);
    setWiImp(hasFts && impShare > 0 ? Math.max(20, mln(rev * impShare)) : 0);
  }, [ctx]);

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
              <ScoreBadge score={q.relevance} />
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

  const d = report;
  const ev = d.event;
  const knownComp = me?.companies?.find((c) => c.id === d.company.id);
  const compHumanName =
    knownComp?.demo_label ||
    ctx?.company?.demo_label ||
    short(ctx?.company?.okved || d.company.id, 56);

  const actionsNoProduct = [...(d.actions || []).filter((a) => !a.product)].sort(
    (a, b) => Number(b.owner_role === role) - Number(a.owner_role === role)
  );
  const products = (d.actions || []).filter((a) => a.product);
  const evList = Object.entries(d.evidence || {}).filter(([, v]) => v.used);
  const facts = dedupeFacts(d.what_happened?.facts, [
    ev.title,
    d.what_happened?.summary,
  ]);
  const risks = d.consequences?.risks || [];
  const opportunities = d.consequences?.opportunities || [];
  const hasBothConsequences = risks.length > 0 && opportunities.length > 0;

  // Deterministic citation numbers across all claims
  const citeMap: Record<string, number> = {};
  let citeSeq = 0;
  const registerCites = (ids?: string[]) => {
    for (const cid of ids || []) {
      if (!citeMap[cid]) citeMap[cid] = ++citeSeq;
    }
  };
  facts.forEach((f) => registerCites(f.evidence));
  (d.why_it_matters || []).forEach((x) => registerCites(x.evidence));
  risks.forEach((x) => registerCites(x.evidence));
  opportunities.forEach((x) => registerCites(x.evidence));
  actionsNoProduct.forEach((a) => registerCites(a.evidence));
  (d.bank_view?.items || []).forEach((b) => registerCites(b.evidence));
  evList.forEach(([eid]) => {
    if (!citeMap[eid]) citeMap[eid] = ++citeSeq;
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
                evidenceMap={d.evidence}
                citeNumberMap={citeMap}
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
  const channelPills = (d.relevance?.reasons || [])
    .filter((r) => r.label)
    .slice(0, 4);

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
  const rateCost = showRate ? (wiDebt * wiRate) / 100 : 0;
  const fxCost = showFx ? (wiImp * wiFx) / 100 : 0;
  const totalWiCost = rateCost + fxCost;
  const fmtWiRub = (m: number) =>
    `${m >= 0 ? "−" : "+"}${Math.abs(m).toLocaleString("ru-RU", {
      maximumFractionDigits: 1,
    })} млн ₽`;
  const wiShare = rev
    ? ` (${(((totalWiCost * 1e6) / rev) * 100).toLocaleString("ru-RU", {
        maximumFractionDigits: 1,
      })}% выручки)`
    : "";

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
          ? "Уже в «Моих действиях»"
          : `Добавлено в задачи до ${fmtDay(r.task.due)}`,
        false,
        { label: "Открыть", href: "#/actions" }
      );
    } catch (e) {
      showToast(`Не удалось добавить: ${(e as Error).message}`, true);
    }
  };

  const handleFeedback = (rating: FeedbackRating) => {
    if (feedbackDisabled || feedbackInFlight.current || feedbackRating === rating || !feedbackUser) return;
    feedbackInFlight.current = true;
    feedbackMutation.mutate({ insightId: d.id, login: feedbackUser, rating });
  };

  const handleCopyBrief = async () => {
    const text = formatExecutiveCopy(d, compHumanName);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      showToast("Краткое резюме скопировано в буфер обмена");
      setTimeout(() => setCopied(false), 2400);
    } catch {
      showToast("Не удалось скопировать текст", true);
    }
  };

  const handleRemindCalendar = async () => {
    if (reminded) return;
    try {
      const r = await api<{ duplicate?: boolean }>("/api/v2/reminders", {
        method: "POST",
        body: {
          company_id: d.company.id,
          title: unent(d.headline || ev.title),
          note: short(unent(d.what_happened?.summary || ""), 260),
          event_id: d.event_id,
          insight_id: d.id,
          priority: d.severity === "high" ? "high" : "medium",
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

  const handleAskInline = async (presetQuestion?: string) => {
    const q = (presetQuestion ?? qaInput).trim();
    if (!q || qaBusy) return;
    if (!presetQuestion) setQaInput("");
    const entryId = `qa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = isoNow();
    setQaItems((prev) => [
      ...prev,
      { id: entryId, question: q, loading: true, t: now },
    ]);
    setQaBusy(true);
    try {
      const res = await api<{
        answer: string;
        origin?: string;
        evidence?: string[];
      }>(`/api/v2/insights/${encodeURIComponent(d.id)}/ask`, {
        method: "POST",
        body: { question: q },
      });
      registerCites(res.evidence);
      setQaItems((prev) =>
        prev.map((item) =>
          item.id === entryId
            ? {
                ...item,
                answer: res.answer,
                origin: res.origin || "ai",
                evidence: res.evidence || [],
                loading: false,
              }
            : item
        )
      );
    } catch (e) {
      setQaItems((prev) =>
        prev.map((item) =>
          item.id === entryId
            ? {
                ...item,
                error: (e as Error).message || "Не удалось получить ответ",
                loading: false,
              }
            : item
        )
      );
    } finally {
      setQaBusy(false);
    }
  };

  const handleOpenInChats = () => {
    const now = isoNow();
    const threadId = `ins_thread_${d.id}`;
    const existingThreads = loadChatThreads();
    const existing = existingThreads.find((t) => t.id === threadId);

    const contextAnswer = [
      `Разбор события: «${unent(d.headline || ev.title)}» (${compHumanName}).`,
      d.what_happened?.summary ? unent(d.what_happened.summary) : "",
      d.why_it_matters?.[0]?.text
        ? `Значение для бизнеса: ${unent(d.why_it_matters[0].text)}`
        : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const baseEntries: ChatLogEntry[] = [
      {
        role: "ai",
        r: {
          answer: contextAnswer,
          sources: ev.link
            ? [
                {
                  n: 1,
                  title: unent(ev.title),
                  quote: short(unent(d.what_happened?.summary || ""), 180),
                  source: ev.source_tag || "СМИ",
                  date: ev.published ? fmtDate(ev.published) : "",
                  event_id: ev.id,
                  link: ev.link,
                },
              ]
            : [],
        },
        t: existing?.createdAt || now,
      },
    ];

    for (const qa of qaItems) {
      if (qa.loading) continue;
      baseEntries.push({
        role: "user",
        text: qa.question,
        t: qa.t,
      });
      if (qa.answer) {
        baseEntries.push({
          role: "ai",
          r: { answer: unent(qa.answer), sources: [] },
          t: qa.t,
        });
      } else if (qa.error) {
        baseEntries.push({
          role: "ai",
          error: qa.error,
          t: qa.t,
        });
      }
    }

    const nextThread: ChatThread = {
      id: threadId,
      companyId: d.company.id,
      folderId: existing?.folderId || "",
      title: `Разбор: ${short(unent(d.headline || ev.title), 44)}`,
      customTitle: true,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      entries:
        existing && existing.entries.length > baseEntries.length
          ? existing.entries
          : baseEntries,
    };

    const rest = existingThreads.filter((t) => t.id !== threadId);
    saveChatThreads([nextThread, ...rest]);
    closeChat();
    navigate("/chat");
  };

  // Counterparties list for clean sidebar display
  const cpHits = new Set((d.counterparty_impact || []).map((h) => h.id));
  const allCounterparties = [
    ...(ctx?.counterparties?.suppliers || []).slice(0, 4).map((n) => ({
      ...n,
      rel: "Поставщик",
      hit: cpHits.has(n.id),
    })),
    ...(ctx?.counterparties?.customers || []).slice(0, 4).map((n) => ({
      ...n,
      rel: "Покупатель",
      hit: cpHits.has(n.id),
    })),
    ...(ctx?.company?.group?.members || []).slice(0, 3).map((n) => ({
      ...n,
      rel: "Компания группы",
      hit: cpHits.has(n.id),
    })),
  ].sort((a, b) => Number(b.hit) - Number(a.hit));

  return (
    <div className="ins-page">
      {/* Чистая навигация назад */}
      <div className="ins-topbar no-print">
        <a className="back" href="#/radar">
          ← Бизнес-радар
        </a>
      </div>

      {d.status === "draft" && (
        <div className="banner" id="draftBanner" role="status">
          <span className="spinner" />
          <div>
            <b>Предварительный разбор готов.</b> AI углубляет формулировки и
            сверяет выводы с источниками в фоне — страница обновится сама.
          </div>
        </div>
      )}

      {/* Шапка документа (Executive Summary) */}
      <header className="ins-doc-head">
        <div className="ins-doc-head__eyebrow">
          <span className="ins-doc-head__comp">
            {compHumanName}
            <span className="muted"> ({d.company.id})</span>
          </span>
          {d.role_label && <span>{d.role_label}</span>}
          <span>
            {ev.is_synthetic
              ? "Демо-сценарий"
              : ev.source_tag || "Источник СМИ"}
            {ev.published ? `, ${fmtDate(ev.published)}` : ""}
          </span>
          {ev.link && (
            <a
              className="ins-doc-head__ext"
              href={safeUrl(ev.link)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Первоисточник <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
        </div>

        <h1 className="ins-doc-head__title">{unent(d.headline)}</h1>

        <div className="ins-kpis-row">
          <ImpactTag impact={d.impact} />
          {d.severity && (
            <span className="ins-meta-pill">
              Значимость: {(SEV[d.severity] || d.severity).toLowerCase()}
            </span>
          )}
          {d.horizon && (
            <span className="ins-meta-pill">
              Горизонт: {String(d.horizon).replace(/\s*\(.*\)\s*$/, "")}
            </span>
          )}
          <span
            className="ins-meta-pill ins-meta-pill--trust"
            title={(d.confidence?.reasons || []).join("\n")}
          >
            <ShieldCheck size={13} aria-hidden="true" />
            {d.mode === "llm" ? (
              <>
                Обоснованность:{" "}
                {(CONF[d.confidence?.level] || "Средняя").toLowerCase()} (
                {evList.length}{" "}
                {evList.length === 1
                  ? "источник"
                  : evList.length < 5
                  ? "источника"
                  : "источников"}
                )
              </>
            ) : (
              <>
                Проверено по источникам: {evList.length}{" "}
                {evList.length === 1
                  ? "сноска"
                  : evList.length < 5
                  ? "сноски"
                  : "сносок"}
              </>
            )}
          </span>
        </div>

        {d.what_happened?.summary && (
          <p className="ins-doc-head__lead">{unent(d.what_happened.summary)}</p>
        )}

        {/* Заметная панель действий внутри шапки документа */}
        <div className="ins-doc-head__toolbar no-print">
          <PdfDownloadLink
            className="btn ins-doc-btn ins-doc-btn--primary"
            id="reportBtn"
            href={`/api/v2/insights/${encodeURIComponent(d.id)}/pdf`}
          >
            <Download size={16} aria-hidden="true" />
            <span>Скачать отчёт PDF</span>
          </PdfDownloadLink>

          <button
            type="button"
            className="ins-doc-btn"
            onClick={handleCopyBrief}
          >
            {copied ? (
              <Check size={16} aria-hidden="true" />
            ) : (
              <Copy size={16} aria-hidden="true" />
            )}
            <span>
              {copied ? "Резюме скопировано" : "Скопировать резюме"}
            </span>
          </button>

          <button
            type="button"
            className={`ins-doc-btn ${reminded ? "is-done" : ""}`}
            onClick={handleRemindCalendar}
            disabled={reminded}
          >
            {reminded ? (
              <Check size={16} aria-hidden="true" />
            ) : (
              <CalendarPlus size={16} aria-hidden="true" />
            )}
            <span>
              {reminded ? "Добавлено в календарь" : "Напомнить в календаре"}
            </span>
          </button>
        </div>

        {(facts.length > 0 ||
          (d.what_happened?.unknowns || []).length > 0) && (
          <details className="ins-subtle-fold">
            <summary>
              {facts.length
                ? `Факты из первоисточника (${facts.length})`
                : "Ограничения данных"}
            </summary>
            <div className="ins-subtle-fold__body">
              {facts.length > 0 && renderClaimList(facts, "fact")}
              {(d.what_happened?.unknowns || []).length > 0 && (
                <div className="ins-caveat">
                  <b>Требует уточнения:</b>{" "}
                  {d.what_happened.unknowns.map(unent).join("; ")}
                </div>
              )}
            </div>
          </details>
        )}
      </header>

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

            {renderClaimList(d.why_it_matters || [], "ai")}
          </section>

          {/* Блок 2: Последствия и сценарии */}
          {(risks.length > 0 ||
            opportunities.length > 0 ||
            (d.scenarios || []).length > 0) && (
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

              {(d.scenarios || []).length > 0 && (
                <div className="ins-scenarios">
                  {d.scenarios.map((s, idx) => (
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
          {((d.bank_view?.items || []).length > 0 ||
            d.bank_view?.note ||
            (d.historical_precedents || []).length > 0) && (
            <section className="ins-sec ins-sec--bank">
              <div className="ins-sec__head">
                <h2>Оценка аналитиков Альфа-Банка</h2>
                <span className="ins-sec__badge">ЦМИ Альфа-Банка</span>
              </div>

              {(d.bank_view?.items || []).map((b, idx) => {
                const src = (b.evidence || [])
                  .map((eid) => d.evidence?.[eid])
                  .find((e) => e && e.type === "bank_research");
                return (
                  <blockquote key={idx} className="bank-quote">
                    <div>
                      {unent(b.text)}
                      <InlineCitations
                        ids={b.evidence}
                        claimText={b.text}
                        evidenceMap={d.evidence}
                        citeNumberMap={citeMap}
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

              {d.bank_view?.note && (
                <div className="ins-caveat">{unent(d.bank_view.note)}</div>
              )}

              {(d.historical_precedents || []).length > 0 && (
                <div className="ins-prec">
                  <div className="ins-prec__title">
                    Исторический ориентир из архива ЦМИ
                  </div>
                  <div className="ins-prec__list">
                    {(d.historical_precedents || []).map((hp) => (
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
          <section className="ins-sec">
            <div className="ins-sec__head">
              <h2>Рекомендуемые действия</h2>
            </div>

            {actionsNoProduct.length > 0 ? (
              <div className="ins-actions">
                {actionsNoProduct.map((a, idx) => {
                  const alreadyInTasks = tasks.some(
                    (t) =>
                      t.company_id === d.company.id &&
                      t.text === a.text &&
                      t.status !== "done"
                  );
                  return (
                    <div key={idx} className="ins-act-row">
                      <div className="ins-act-row__body">
                        <div className="ins-act-row__txt">
                          {unent(a.text)}
                          <InlineCitations
                            ids={a.evidence}
                            claimText={a.text}
                            evidenceMap={d.evidence}
                            citeNumberMap={citeMap}
                          />
                        </div>
                        <div className="ins-act-row__meta">
                          {a.owner_role && (
                            <span className="owner">
                              {OWNER[a.owner_role] || a.owner_role}
                            </span>
                          )}
                          {a.priority === "high" && (
                            <span className="ins-prio-tag">Приоритетно</span>
                          )}
                          {a.applicability_note && (
                            <span className="small muted">
                              {unent(a.applicability_note)}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        className={`btn btn--small ${
                          alreadyInTasks ? "btn--ghost" : "btn--ghost"
                        } ins-act-row__btn`}
                        type="button"
                        disabled={alreadyInTasks}
                        onClick={() => handleAddAction(a)}
                      >
                        {alreadyInTasks ? (
                          <>
                            <Check size={14} aria-hidden="true" />
                            <span>В задачах</span>
                          </>
                        ) : (
                          <>
                            <Plus size={14} aria-hidden="true" />
                            <span>В задачи</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="muted small">Специальных действий не требуется.</p>
            )}

            {products.length > 0 ? (
              <div className="ins-products">
                {products.map((a, idx) => (
                  <div key={idx} className="product">
                    <div>
                      <div className="product__label">Инструмент Альфа-Банка</div>
                      <div className="product__name">{unent(a.product)}</div>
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
              </div>
            ) : (
              <div className="ins-mgr-bar no-print">
                <span className="small muted">
                  Нужна консультация по влиянию события на ковенанты, лимиты или
                  расчёты?
                </span>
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
              </div>
            )}

            {(eventTasks.length > 0 || eventReqs.length > 0) && (
              <div id="evDone" className="evdone-box">
                <div className="panel__title">Взято в работу по этому событию</div>
                <ul className="evdone">
                  {eventTasks.map((t) => (
                    <li key={`t-${t.id}`} className={`evdone--${t.status}`}>
                      {t.status === "done" ? "✓" : "○"} {unent(t.text)}{" "}
                      <span className="small muted">
                        ({t.status === "done" ? "готово" : "в работе"}
                        {t.due && t.status !== "done"
                          ? `, до ${fmtDay(t.due)}`
                          : ""}
                        )
                      </span>
                    </li>
                  ))}
                  {eventReqs.map((x) => (
                    <li key={`r-${x.id}`}>
                      ✉ {x.title}
                      {x.product ? `: ${x.product}` : ""}{" "}
                      <span className="small muted">
                        ({x.ticket}, {x.status_label})
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {(d.open_questions || []).length > 0 && (
              <details className="ins-subtle-fold">
                <summary>
                  Вопросы для внутренней проверки ({d.open_questions.length})
                </summary>
                <ul className="ins-oq-list">
                  {d.open_questions.map((q, idx) => (
                    <li key={idx}>{unent(q)}</li>
                  ))}
                </ul>
              </details>
            )}
          </section>

          {/* Заметный блок оценки полезности после прочтения разбора */}
          <div className="ins-feedback-card no-print">
            <div className="ins-feedback-card__copy">
              <b>Был ли этот разбор полезен для вас?</b>
              <span>{canRate
                ? `Оценка влияет на порядок рекомендаций для компании «${compHumanName}»`
                : "Оценивать можно разборы по компаниям из своего профиля."}</span>
              {canRate && feedbackQuery.isError && (
                <span role="status">
                  Не удалось загрузить оценку.{" "}
                  <button type="button" className="btn btn--ghost" onClick={() => void feedbackQuery.refetch()}>
                    Повторить
                  </button>
                </span>
              )}
            </div>
            <div
              className="ins-feedback-card__btns"
              role="group"
              aria-label="Оценить полезность разбора"
              aria-busy={canRate && (feedbackQuery.isPending || feedbackMutation.isPending)}
            >
              <button
                type="button"
                aria-pressed={feedbackRating === 1}
                disabled={feedbackDisabled}
                className={`ins-fb-btn ${
                  feedbackRating === 1 ? "is-good" : ""
                }`}
                onClick={() => handleFeedback(1)}
              >
                <ThumbsUp size={15} aria-hidden="true" />
                <span>Полезно</span>
              </button>
              <button
                type="button"
                aria-pressed={feedbackRating === -1}
                disabled={feedbackDisabled}
                className={`ins-fb-btn ${
                  feedbackRating === -1 ? "is-bad" : ""
                }`}
                onClick={() => handleFeedback(-1)}
              >
                <ThumbsDown size={15} aria-hidden="true" />
                <span>Не про мой бизнес</span>
              </button>
            </div>
          </div>

          {/* Полноценный встроенный чат по событию + переход в раздел «Чаты» */}
          <section className="ins-qa-card no-print">
            <div className="ins-qa-card__head">
              <div className="ins-qa-card__title">
                <span className="ins-qa-card__ava" aria-hidden="true">
                  <MessageSquare size={16} />
                </span>
                <div>
                  <h3>Чат с AI-ассистентом по этому событию</h3>
                  <p>
                    Ответы опираются на первоисточник, профиль компании и
                    аналитику Альфа-Банка
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="ins-qa-goto"
                onClick={handleOpenInChats}
              >
                <span>Открыть в «Чатах»</span>
                <ArrowUpRight size={15} aria-hidden="true" />
              </button>
            </div>

            <div className="ins-qa-chips">
              {[
                "Объясни проще в 3 пунктах",
                "Что это значит для собственника?",
                "Какие контрагенты затронуты?",
                "Какой прогноз у Альфа-Банка?",
              ].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="ins-ask-chip"
                  disabled={qaBusy}
                  onClick={() => handleAskInline(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>

            {qaItems.length > 0 && (
              <div className="ins-qa-log" aria-live="polite">
                {qaItems.map((entry) => (
                  <React.Fragment key={entry.id}>
                    <div className="ins-qa-msg ins-qa-msg--user">
                      {entry.question}
                    </div>
                    {entry.loading ? (
                      <div className="ins-qa-msg ins-qa-msg--ai ins-qa-msg--busy">
                        <span className="spinner" />
                        <span>
                          Сверяю ответ с источниками разбора и аналитикой ЦМИ…
                        </span>
                      </div>
                    ) : entry.error ? (
                      <div className="ins-qa-msg ins-qa-msg--ai ins-qa-msg--err">
                        {entry.error}
                      </div>
                    ) : (
                      <div className="ins-qa-msg ins-qa-msg--ai">
                        {entry.origin && (
                          <div className="ins-qa-msg__origin">
                            <OriginTag origin={entry.origin} />
                          </div>
                        )}
                        <div className="ins-qa-msg__body">
                          {unent(entry.answer || "")}
                          <InlineCitations
                            ids={entry.evidence}
                            claimText={entry.answer || ""}
                            evidenceMap={d.evidence}
                            citeNumberMap={citeMap}
                          />
                        </div>
                      </div>
                    )}
                  </React.Fragment>
                ))}
              </div>
            )}

            <form
              className="ins-qa-form"
              onSubmit={(e) => {
                e.preventDefault();
                handleAskInline();
              }}
            >
              <input
                type="text"
                className="ins-qa-input"
                placeholder="Задайте вопрос по этому разбору, цифрам или рискам…"
                value={qaInput}
                onChange={(e) => setQaInput(e.target.value)}
                disabled={qaBusy}
                maxLength={500}
              />
              <button
                type="submit"
                className="btn ins-qa-send"
                disabled={qaBusy || !qaInput.trim()}
              >
                <ArrowUp size={16} aria-hidden="true" />
                <span>Спросить</span>
              </button>
            </form>
          </section>

          {/* Тихий подвал: дисклеймер + технический паспорт проверки для жюри */}
          <footer className="ins-foot">
            <AiDisclaimer compact />
            <details className="ins-audit-fold no-print">
              <summary>
                Паспорт проверки и трасса AI-агента (
                {d.mode === "llm" ? "AI + критик" : "детерминированные правила"})
              </summary>
              <div className="ins-audit-fold__body">
                {(d.confidence?.reasons || []).length > 0 && (
                  <p className="small muted" style={{ marginBottom: 8 }}>
                    Основание оценки надёжности:{" "}
                    {(d.confidence?.reasons || []).map(unent).join("; ")}.
                  </p>
                )}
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
                  Вызовов LLM: {d.usage?.llm_calls?.length || 0}, время расчёта:{" "}
                  {d.usage?.elapsed_sec || 0} с.
                </div>
              </div>
            </details>
          </footer>
        </div>

        {/* Правая контекстная колонка (Perplexity / AlphaSense style) */}
        <aside className="ins-side">
          {/* 1. Источники разбора на уровне глаз */}
          {evList.length > 0 && (
            <div className="panel ins-sources-card">
              <div className="panel__title">
                Источники разбора ({evList.length})
              </div>
              <ul className="ins-src-list">
                {evList
                  .slice()
                  .sort(
                    (a, b) => (citeMap[a[0]] || 999) - (citeMap[b[0]] || 999)
                  )
                  .map(([eid, v]) => {
                    const rInfo = getRefInfo(eid, d.evidence);
                    return (
                      <li key={eid}>
                        <button
                          type="button"
                          className="ins-src-item"
                          onClick={() =>
                            openDrawer({
                              kind: "evidence",
                              title: unent(v.title),
                              evidenceId: eid,
                              evidence: v,
                            })
                          }
                        >
                          {citeMap[eid] && (
                            <sup className={`cite cite--${rInfo.cls}`}>
                              {citeMap[eid]}
                            </sup>
                          )}
                          <span className="ins-src-item__body">
                            <span className="ins-src-item__title">
                              {short(unent(v.title), 72)}
                            </span>
                            <span className="ins-src-item__meta">
                              {EV_TYPE_LABELS[v.type] || v.type}
                              {v.date ? `, ${v.date}` : ""}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
              </ul>
            </div>
          )}

          {/* 2. Компактный калькулятор эффекта в ₽ («Что если») */}
          {(showRate || showFx) &&
            (() => {
              const wiInner = (
                <>
                  <div className="ins-wi-fields">
                    {showRate && (
                      <>
                        <label className="ins-wi-lbl">
                          <span>Долг с плавающей ставкой, млн ₽</span>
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
                        <label className="ins-wi-lbl">
                          <span>
                            Сдвиг ставки:{" "}
                            <b>
                              {wiRate > 0 ? "+" : ""}
                              {wiRate} п.п.
                            </b>
                          </span>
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
                        <label className="ins-wi-lbl">
                          <span>Валютные закупки в год, млн ₽</span>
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
                        <label className="ins-wi-lbl">
                          <span>
                            Сдвиг курса:{" "}
                            <b>
                              {wiFx > 0 ? "+" : ""}
                              {wiFx}%
                            </b>
                          </span>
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
                    <label className="ins-wi-lbl">
                      <span>
                        Доля защиты (хедж): <b>{wiCov}%</b>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={10}
                        value={wiCov}
                        onChange={(e) =>
                          setWiCov(parseFloat(e.target.value) || 0)
                        }
                      />
                    </label>
                  </div>

                  <div className="ins-wi-res">
                    <div className="ins-wi-res__row">
                      <span>Без защиты (год)</span>
                      <b className={totalWiCost > 0 ? "wi-bar__bad" : ""}>
                        {fmtWiRub(totalWiCost)}
                        {wiShare}
                      </b>
                    </div>
                    {(() => {
                      const cov = wiCov / 100;
                      const prod =
                        showRate && showFx
                          ? "Хеджирование ставки (IRS) и курса (форвард)"
                          : showRate
                          ? "Процентный своп (IRS) / кэп по ставке"
                          : "Валютный форвард / опцион Альфа-Банка";
                      const fmtAbs = (m: number) =>
                        `${Math.abs(m).toLocaleString("ru-RU", {
                          maximumFractionDigits: 1,
                        })} млн ₽`;
                      if (totalWiCost > 0.05 && cov > 0) {
                        const grossProtected = totalWiCost * cov;
                        const hedgeFee =
                          Math.round(grossProtected * 0.12 * 10) / 10;
                        const netSaved = Math.max(0, grossProtected - hedgeFee);
                        const residual = Math.max(0, totalWiCost - netSaved);
                        const summary = `По расчёту в разборе: открытый риск ≈ ${fmtAbs(
                          totalWiCost
                        )}/год. При хеджировании ${wiCov}% через «${prod}» защищённый поток ≈ ${fmtAbs(
                          netSaved
                        )}/год. Просим индикативные условия.`;
                        return (
                          <>
                            <div className="ins-wi-res__row">
                              <span>С защитой ({wiCov}%)</span>
                              <b className="wi-bar__ok">−{fmtAbs(residual)}</b>
                            </div>
                            <div className="ins-wi-res__saved">
                              Защищённый поток: <b>+{fmtAbs(netSaved)} / год</b>
                            </div>
                            <button
                              className="btn btn--small"
                              style={{ width: "100%", marginTop: 8 }}
                              type="button"
                              onClick={() =>
                                openDrawer({
                                  kind: "bank_request",
                                  title: `Заявка: ${prod}`,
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
                              Запросить условия защиты
                            </button>
                          </>
                        );
                      }
                      return null;
                    })()}
                  </div>
                </>
              );

              if (role === "accountant") {
                return (
                  <details className="panel ins-wi-card ins-wi-card--fold">
                    <summary className="panel__title ins-wi-fold__sum">
                      <span>Калькулятор хеджирования (для CFO и казначея)</span>
                      <ChevronDown size={14} aria-hidden="true" />
                    </summary>
                    <div className="ins-wi-fold__body">{wiInner}</div>
                  </details>
                );
              }
              return (
                <div className="panel ins-wi-card">
                  <div className="panel__title">
                    Оценка эффекта в ₽ (Что если)
                  </div>
                  {wiInner}
                </div>
              );
            })()}

          {/* 3. Связи и контрагенты — только если реально есть в данных */}
          {allCounterparties.length > 0 && (
            <div className="panel">
              <div className="panel__title">Контрагенты и группа</div>
              <ul className="ins-cp-list">
                {allCounterparties.slice(0, 6).map((cp) => (
                  <li key={`${cp.rel}-${cp.id}`}>
                    <button
                      type="button"
                      className={`ins-cp-item ${cp.hit ? "is-hit" : ""}`}
                      onClick={() =>
                        openDrawer({
                          kind: "counterparty",
                          title: `${cp.rel} ${cp.id}`,
                          counterparty: {
                            companyId: d.company.id,
                            cpId: cp.id,
                            label: cp.rel,
                          },
                        })
                      }
                    >
                      <div>
                        <div className="ins-cp-item__top">
                          <b>{cp.section_name || cp.okved || cp.id}</b>
                          {cp.hit && (
                            <span className="ins-cp-hit">Затронут</span>
                          )}
                        </div>
                        <div className="small muted">
                          {cp.rel}, {cp.id}
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 4. Связанные события */}
          {(d.related_events || []).length > 0 && (
            <div className="panel">
              <div className="panel__title">Похожие события</div>
              <div className="ins-rel-list">
                {d.related_events.slice(0, 4).map((r) => (
                  <a
                    key={r.id}
                    className="ins-rel-item"
                    href={`#/event/${r.id}`}
                  >
                    <span>{short(unent(r.title), 84)}</span>
                    <small className="muted">
                      {(r.common_factors || [])
                        .slice(0, 2)
                        .map((f) => factors[f]?.short || f)
                        .join(", ")}
                      {r.impact && IMPACT[r.impact]
                        ? `, ${IMPACT[r.impact]}`
                        : ""}
                    </small>
                  </a>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
