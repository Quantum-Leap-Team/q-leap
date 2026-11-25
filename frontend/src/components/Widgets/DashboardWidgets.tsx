import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import type {
  CalendarEventItem,
  CalendarResponse,
  CompanyContextResponse,
  PeriodBriefResponse,
  ScoredEventItem,
  SearchCorpusResponse,
  SectorBenchmarkResponse,
} from "../../types/api";
import {
  CAL_KIND,
  daysTo,
  fmtDate,
  fmtDay,
  IMPACT,
  monthYear,
  OWNER,
  PERIOD_GEN,
  plural,
  safeUrl,
  SEV,
  short,
  unent,
} from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";
import { AiDisclaimer } from "./Badges";
import { PdfDownloadLink } from "./PdfDownloadLink";

// ---------------------------------------------------------------- "Требует внимания" Card
// Счётчики считаем из той же ленты, что видит пользователь на радаре
// (после фильтра слабой релевантности и скрытий), той же логикой, что табы
// фильтров ленты (RadarPage), — чтобы числа карточки совпадали с числами
// на табах и с результатом перехода по клику (хаб-задача #10).
export const TodoAttentionCard: React.FC<{
  items: ScoredEventItem[];
  asLinks?: boolean;
  onSelectCategory?: (
    cat: "all" | "risk" | "opportunity" | "watch" | "new" | "saved"
  ) => void;
}> = ({ items, asLinks = false, onSelectCategory }) => {
  const navigate = useNavigate();
  const seenPrev = useAppStore((s) => s.seenPrev);
  const savedEvents = useAppStore((s) => s.savedEvents);
  const setFilter = useAppStore((s) => s.setFilter);

  const isNew = (x: ScoredEventItem) =>
    Boolean(
      seenPrev &&
        x.event.published &&
        String(x.event.published).slice(0, 19) > seenPrev
    );
  const nBy = (imp: "risk" | "opportunity" | "watch") =>
    items.filter((x) =>
      imp === "risk"
        ? x.impact === "risk" || x.impact === "mixed"
        : x.impact === imp
    ).length;
  const nNew = items.filter(isNew).length;

  const rows: Array<
    [
      "risk" | "opportunity" | "watch" | "new" | "saved",
      string,
      number,
      boolean
    ]
  > = [
    ["risk", "Риски", nBy("risk"), false],
    ["opportunity", "Возможности", nBy("opportunity"), false],
    ["watch", "Под наблюдением", nBy("watch"), true],
    ...(nNew
      ? ([
          ["new", "Новое с прошлого визита", nNew, false],
        ] as Array<["new", string, number, boolean]>)
      : []),
    ["saved", "Избранное", Object.keys(savedEvents).length, true],
  ];

  return (
    <div className="hero__card todo">
      <h3 title="Категории ленты «Бизнес-радар» за выбранный период — клик открывает нужный фильтр">
        Требует внимания
      </h3>
      {rows.map(([k, label, v, grey]) => {
        const badgeCls = `todo__n${
          grey ? " todo__n--grey" : k === "opportunity" ? " todo__n--green" : ""
        }`;
        if (asLinks) {
          return (
            <a
              key={k}
              href="#/radar"
              className={`todo__item${v ? "" : " is-zero"}`}
              onClick={(e) => {
                e.preventDefault();
                setFilter(k);
                navigate("/radar");
              }}
            >
              <span>{label}</span>
              <span className={badgeCls}>{v}</span>
            </a>
          );
        }
        return (
          <button
            key={k}
            type="button"
            className={`todo__item${v ? "" : " is-zero"}`}
            onClick={() => {
              setFilter(k);
              onSelectCategory?.(k);
            }}
          >
            <span>{label}</span>
            <span className={badgeCls}>{v}</span>
          </button>
        );
      })}
    </div>
  );
};

// ---------------------------------------------------------------- "Деньги на кону" Widget
export const MoneyAtStakeWidget: React.FC<{
  items: ScoredEventItem[];
  ctx?: CompanyContextResponse | null;
}> = ({ items, ctx }) => {
  const [infoOpen, setInfoOpen] = useState(false);
  const openDrawer = useAppStore((s) => s.openDrawer);
  if (!ctx?.company) return null;

  const c = ctx.company;
  const effRev = c.effective_revenue ?? c.revenue ?? 0;
  if (effRev < 1_000_000) {
    return (
      <section className="w money">
        <div className="w__head">
          <h3>Деньги на кону</h3>
        </div>
        <p className="small muted" style={{ marginTop: 4 }}>
          В профиле юрлица нет подтверждённых данных о выручке — укажите
          параметры бизнеса для оценки чувствительности в ₽.
        </p>
        <button
          type="button"
          className="btn btn--ghost btn--small"
          style={{ marginTop: 8 }}
          onClick={() =>
            openDrawer({
              kind: "profile_refine",
              title: "Уточнить профиль бизнеса",
              eyebrow: c.demo_label || c.okved || c.id,
              profileCompanyId: c.id,
            })
          }
        >
          Уточнить профиль бизнеса
        </button>
      </section>
    );
  }

  const mln = (v: number) =>
    (v / 1e6).toLocaleString("ru-RU", {
      maximumFractionDigits: v >= 1e9 ? 0 : 1,
    });
  const flags = (c.profile_flags || {}) as Record<string, boolean>;
  const credit =
    Boolean(flags.has_credit) ||
    (c.products || []).some((p) => /кредит|лизинг|овердрафт|гарант/i.test(p));
  const fts = Boolean(flags.has_fts) || (c.fts_countries || []).length > 0;
  const impShare = (c.user_overrides?.import_share_pct ?? 20) / 100;
  const cnt = (re: RegExp) =>
    items.filter(
      (x) =>
        (x.reasons || []).some(
          (r) => r.type === "factor" && r.factor && re.test(r.factor)
        ) &&
        (x.impact === "risk" || x.impact === "mixed")
    ).length;

  const rawRows: Array<[string, number, string, number]> = [];
  if (credit)
    rawRows.push([
      "Ставка +1 п.п.",
      -effRev * 0.15 * 0.01,
      "долг ≈15% оборота",
      cnt(/key_rate|bond/),
    ]);
  if (fts && impShare > 0)
    rawRows.push([
      "Рубль слабее на 10%",
      -effRev * impShare * 0.1,
      `валютный поток ≈${Math.round(impShare * 100)}%`,
      cnt(/fx_|import/),
    ]);
  rawRows.push([
    "Спрос −5%",
    -effRev * 0.05 * 0.1,
    "маржа ≈10%",
    cnt(/demand|growth/),
  ]);

  const rows = rawRows.filter(([, v]) => Math.abs(v) >= 100_000);
  if (!rows.length) return null;

  return (
    <section className="w money">
      <div className="w__head">
        <h3>Деньги на кону</h3>
        <button
          className="info-btn"
          type="button"
          aria-label="Как считается"
          aria-expanded={infoOpen}
          onClick={() => setInfoOpen(!infoOpen)}
        >
          i
        </button>
      </div>
      {c.effective_revenue_basis === "group" && (
        <div className="small muted" style={{ marginBottom: 6 }}>
          Оценка с учётом масштаба группы ({c.group.revenue_fmt})
        </div>
      )}
      {infoOpen && (
        <div className="gauge__info">
          Чувствительность прибыли за год к типовым макросдвигам. Доли долга,
          ВЭД и маржи — расчётные ориентиры; точные параметры можно задать в
          «Уточнить профиль бизнеса» или в калькуляторе «Что если» внутри
          разбора.
        </div>
      )}
      <ul className="money__list">
        {rows.map(([k, v, a, n]) => (
          <li key={k}>
            <div>
              <b>{k}</b>
              <small>
                {a}
                {n ? `, рисков в ленте: ${n}` : ""}
              </small>
            </div>
            <span className="money__v">−{mln(Math.abs(v))} млн ₽</span>
          </li>
        ))}
      </ul>
    </section>
  );
};

// ---------------------------------------------------------------- "Позиция Альфа-Банка" Stories Widget
export const BankStoriesWidget: React.FC<{
  ctx?: CompanyContextResponse | null;
}> = ({ ctx }) => {
  const openDrawer = useAppStore((s) => s.openDrawer);
  const companyId = ctx?.company?.id || "";

  const { data: stories, isLoading } = useQuery({
    queryKey: ["bank-stories", companyId],
    enabled: Boolean(ctx && ctx.exposures?.length),
    queryFn: async () => {
      const factors = (ctx?.exposures || []).slice(0, 4);
      const res = await Promise.all(
        factors.map((f) =>
          api<SearchCorpusResponse>(
            `/api/v2/search?kind=bank&q=${encodeURIComponent(f.label)}`
          )
            .then((r) => ({ f, r }))
            .catch(() => null)
        )
      );
      const seen = new Set<string>();
      const out: Array<{
        title: string;
        date?: string;
        text?: string;
        snippet: string;
        factor: string;
      }> = [];
      for (const x of res) {
        if (!x) continue;
        const hit =
          x.r.bank.find((b) => b.has_view && !b.stale && !seen.has(b.title)) ||
          x.r.bank.find((b) => !b.stale && !seen.has(b.title));
        if (!hit) continue;
        seen.add(hit.title);
        out.push({
          ...hit,
          factor: x.f.short || x.f.label,
        });
        if (out.length >= 2) break;
      }
      return out;
    },
  });

  if (isLoading) {
    return (
      <section className="w">
        <div className="w__head">
          <h3>Позиция Альфа-Банка</h3>
        </div>
        <div className="skeleton-row" />
      </section>
    );
  }

  if (!stories || !stories.length) return null;

  return (
    <section className="w">
      <div className="w__head">
        <h3>Позиция Альфа-Банка</h3>
      </div>
      <div className="stories">
        {stories.map((x, i) => (
          <button
            key={i}
            className="story"
            type="button"
            onClick={() =>
              openDrawer({
                kind: "story",
                title: unent(x.title),
                eyebrow: `Альфа-Банк, Центр макроэкономических исследований, ${monthYear(
                  x.date
                )}`,
                story: {
                  title: unent(x.title),
                  date: x.date,
                  text: unent(x.text || x.snippet),
                  factor: x.factor,
                },
              })
            }
          >
            <span>
              <span className="story__kicker">{x.factor}</span>
              <span className="story__title" style={{ display: "block" }}>
                {short(x.title, 70)}
              </span>
            </span>
            <span className="story__date">ЦМИ, {monthYear(x.date)}</span>
          </button>
        ))}
      </div>
    </section>
  );
};

// ---------------------------------------------------------------- "Ближайшие даты" Widget
export const UpcomingDatesWidget: React.FC = () => {
  const companyId = useAppStore((s) => s.companyId);
  const demo = useAppStore((s) => s.demo);

  const { data } = useQuery({
    queryKey: ["calendar-widget", companyId, demo],
    enabled: Boolean(companyId),
    queryFn: () =>
      api<CalendarResponse>(
        `/api/v2/calendar?company_id=${encodeURIComponent(
          companyId
        )}&days=90&demo=${demo}`
      ),
  });

  if (!data) return null;
  const xs = data.items
    .filter((x) => x.date >= data.today || x.late)
    .slice(0, 5);
  if (!xs.length) return null;

  const calWhen = (iso: string) => {
    const n = daysTo(iso);
    return n === 0
      ? "сегодня"
      : n > 0
      ? `через ${n} ${plural(n, "день", "дня", "дней")}`
      : `${-n} ${plural(-n, "день", "дня", "дней")} назад`;
  };
  const calHref = (x: CalendarEventItem) =>
    x.kind === "task"
      ? "#/actions"
      : x.event_id
      ? `#/event/${x.event_id}`
      : x.kind === "remind"
      ? "#/calendar"
      : "";

  return (
    <section className="w cal">
      <div className="w__head">
        <h3>Ближайшие даты</h3>
        <a href="#/calendar" aria-label="Календарь">
          ›
        </a>
      </div>
      <ul className="w__list">
        {xs.map((x, idx) => {
          const href = calHref(x);
          const pillLabel = (CAL_KIND[x.kind] || [x.kind])[0];
          return (
            <li key={`${x.date}-${idx}`}>
              <div
                className={`cal__row cal--${x.kind}${
                  x.late ? " cal--late" : ""
                }`}
              >
                <span className="cal__date">
                  {fmtDay(x.date)}
                  <small className={x.late ? "bad" : ""}>
                    {x.late ? "срок прошёл" : calWhen(x.date)}
                  </small>
                </span>
                <span>
                  <span className="cal-pill">{pillLabel}</span>{" "}
                  {href ? (
                    <a href={href}>{short(x.title, 90)}</a>
                  ) : (
                    <b>{short(x.title, 90)}</b>
                  )}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

// ---------------------------------------------------------------- Period Brief Panel Component
export const PeriodBriefPanel: React.FC<{
  brief: PeriodBriefResponse;
  onRadar?: boolean;
  onRebuild?: () => void;
}> = ({ brief, onRadar = true, onRebuild }) => {
  const briefHiddenId = useAppStore((s) => s.briefHiddenId);
  const setBriefHiddenId = useAppStore((s) => s.setBriefHiddenId);

  if (brief.empty) {
    return (
      <div className="state">
        <h3>Нет событий для сводки</h3>
        <p>{brief.message}</p>
      </div>
    );
  }

  if (onRadar && briefHiddenId === brief.id) {
    return (
      <div className="brief-mini">
        <span className="dot dot--low" />
        <span>
          <b>Сводка за {PERIOD_GEN[brief.period]} готова</b>,{" "}
          {short(brief.headline, 90)}
        </span>
        <button
          className="btn btn--ghost btn--small"
          type="button"
          onClick={() => setBriefHiddenId(null)}
        >
          Показать
        </button>
      </div>
    );
  }

  // Build deterministic citation number map across brief
  const citeMap: Record<string, number> = {};
  let citeSeq = 0;
  const citeNum = (id: string) => {
    if (!citeMap[id]) citeMap[id] = ++citeSeq;
    return citeMap[id];
  };

  const renderBriefRefs = (evIds?: string[], bankIds?: string[]) => {
    const validEv = (evIds || []).filter((id) => brief.events?.[id]);
    const validBk = (bankIds || []).filter((id) => brief.bank?.[id]);
    if (!validEv.length && !validBk.length) return null;

    return (
      <span className="cites">
        {validEv.map((id) => {
          const e = brief.events[id];
          const num = citeNum(id);
          return (
            <a
              key={id}
              className="cite cite--news"
              href={`#/event/${e.id}`}
              title={`${e.source_tag || "Новость"}, ${fmtDate(e.published)}: ${short(
                e.title,
                200
              )}`}
            >
              {num}
            </a>
          );
        })}
        {validBk.map((id) => {
          const b = brief.bank[id];
          const num = citeNum(id);
          return (
            <sup
              key={id}
              className="cite cite--bank"
              tabIndex={0}
              title={`Отчёт банка, ${monthYear(b.date)}: ${short(
                b.title,
                70
              )}\n«${short(b.quote, 240)}»`}
            >
              {num}
            </sup>
          );
        })}
      </span>
    );
  };

  const w = (iso?: string) =>
    iso ? `${fmtDate(iso)} ${String(iso).slice(11, 16)}` : "";

  const renderCol = (
    title: string,
    xs?: Array<{
      text: string;
      severity?: string;
      events?: string[];
      bank?: string[];
    }>
  ) => {
    if (!xs || !xs.length) return null;
    return (
      <div className="brief__col">
        <h3>{title}</h3>
        {xs.map((x, i) => (
          <div key={i} className="claim">
            {unent(x.text)}
            {renderBriefRefs(x.events, x.bank)}
            {x.severity && (
              <span className="small muted"> {SEV[x.severity] || ""}</span>
            )}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div>
      {brief.status === "draft" && (
        <div className="banner" role="status">
          <span className="spinner" />
          <div>
            <b>Черновик сводки на правилах.</b> AI собирает связный вывод с
            позицией банка — обычно до минуты; сводка обновится сама.
          </div>
        </div>
      )}
      <div className="panel brief">
        <div className="brief__head">
          <div>
            <div className="brief__kicker">
              Сводка за {PERIOD_GEN[brief.period]}, {w(brief.window?.from)} —{" "}
              {w(brief.window?.to)}
            </div>
            <h2>{unent(brief.headline)}</h2>
          </div>
          <span className="brief__side">
            {onRadar && (
              <button
                className="btn btn--ghost btn--small"
                type="button"
                onClick={() => setBriefHiddenId(brief.id)}
              >
                Скрыть
              </button>
            )}
          </span>
        </div>

        <p className="brief__overview">{unent(brief.overview)}</p>

        {brief.themes?.length > 0 && (
          <div className="brief__themes">
            {brief.themes.map((t, i) => (
              <div key={i} className="theme">
                <div className="theme__row">
                  <span
                    className={`dot dot--${t.impact}`}
                    title={IMPACT[t.impact] || ""}
                  />
                  <strong>{unent(t.title)}</strong>
                </div>
                <p>
                  {unent(t.text)}
                  {renderBriefRefs(t.events, t.bank)}
                </p>
              </div>
            ))}
          </div>
        )}

        <div className="brief__cols">
          {renderCol("Риски", brief.risks)}
          {renderCol("Возможности", brief.opportunities)}
          {renderCol("Позиция Альфа-Банка", brief.bank_view)}
        </div>

        {brief.actions?.length > 0 && (
          <div className="brief__actions">
            <h3>Что сделать</h3>
            {brief.actions.map((a, i) => (
              <div key={i} className="action">
                <div>
                  {unent(a.text)}
                  {renderBriefRefs(a.events, a.bank)}
                </div>
                <span className="owner">
                  {(a.owner_role && OWNER[a.owner_role]) || ""}
                  {a.priority === "high" ? ", в первую очередь" : ""}
                </span>
              </div>
            ))}
          </div>
        )}

        {brief.caveats?.length > 0 && (
          <div className="note">
            {brief.caveats.map((c, i) => (
              <div key={i}>{unent(c)}</div>
            ))}
          </div>
        )}

        <details className="brief__src">
          <summary>
            Источники сводки: {Object.keys(brief.events || {}).length}{" "}
            {plural(
              Object.keys(brief.events || {}).length,
              "событие",
              "события",
              "событий"
            )},
{Object.keys(brief.bank || {}).length}{" "}
            {plural(
              Object.keys(brief.bank || {}).length,
              "отчёт",
              "отчёта",
              "отчётов"
            )}{" "}
            банка
          </summary>
          <ul>
            {Object.entries(brief.events || {})
              .sort(
                (a, b) => (citeMap[a[0]] || 999) - (citeMap[b[0]] || 999)
              )
              .map(([k, e]) => (
                <li key={k}>
                  {citeMap[k] && (
                    <sup className="cite cite--news">{citeMap[k]}</sup>
                  )}{" "}
                  <a href={`#/event/${e.id}`}>{unent(e.title)}</a>{" "}
                  <span className="muted small">
                    {e.source_tag || ""}, {w(e.published)}
                    {e.synthetic ? ", демо" : ""}
                    {e.link && (
                      <>
                        
                       ,{" "}
                        <a
                          href={safeUrl(e.link)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          первоисточник
                        </a>
                      </>
                    )}
                  </span>
                </li>
              ))}
            {Object.entries(brief.bank || {})
              .sort(
                (a, b) => (citeMap[a[0]] || 999) - (citeMap[b[0]] || 999)
              )
              .map(([k, b]) => (
                <li key={k}>
                  {citeMap[k] && (
                    <sup className="cite cite--bank">{citeMap[k]}</sup>
                  )}{" "}
                  {unent(b.title)}{" "}
                  <span className="muted small">
                    {b.date}
                    {b.stale ? ", устарел" : ""}
                  </span>
                </li>
              ))}
          </ul>
        </details>

        <div className="brief__foot">
          <span className="small muted">
            Проанализировано значимых событий: {brief.counts?.considered || 0}
          </span>
          <span
            className="no-print"
            style={{ display: "flex", flexWrap: "wrap", gap: 8 }}
          >
            {onRadar && (
              <a
                className="btn btn--ghost btn--small"
                href={`#/brief/${brief.id}`}
              >
                Открыть отдельно
              </a>
            )}
            {onRebuild && (
              <button
                className="btn btn--ghost btn--small"
                type="button"
                onClick={onRebuild}
              >
                Обновить
              </button>
            )}
            <PdfDownloadLink
              className="btn btn--small"
              href={`/api/v2/briefs/${encodeURIComponent(brief.id)}/pdf`}
            >
              Скачать PDF
            </PdfDownloadLink>
          </span>
        </div>
        <div style={{ marginTop: 12 }}>
          <AiDisclaimer compact />
        </div>
      </div>
    </div>
  );
};

/* =========================================================================
   5. Отраслевой бенчмарк (Peer Benchmark Pulse)
   ========================================================================= */
export const SectorBenchmarkWidget: React.FC<{ companyId: string }> = ({
  companyId,
}) => {
  const openDrawer = useAppStore((s) => s.openDrawer);
  const { data: b } = useQuery({
    queryKey: ["company-benchmark", companyId],
    enabled: Boolean(companyId),
    queryFn: () =>
      api<SectorBenchmarkResponse>(
        `/api/v2/companies/${encodeURIComponent(companyId)}/benchmark`
      ),
  });

  if (!b) return null;

  return (
    <div className="panel bm-widget">
      <div className="panel__title">Отраслевой ориентир</div>
      <div className="small muted" style={{ marginBottom: 8 }}>
        {b.section_name}, {b.peer_count.toLocaleString("ru-RU")}{" "}
        {plural(b.peer_count, "компания", "компании", "компаний")} (
        {b.size_band})
      </div>
      <div className="bm-stat">
        <div className="bm-stat__row">
          <span>Выручка выше</span>
          <b>{Math.round(b.revenue_percentile)}% отрасли</b>
        </div>
        <div className="bm-bar">
          <span
            className="bm-bar__fill"
            style={{ width: `${Math.max(4, Math.min(100, b.revenue_percentile))}%` }}
          />
        </div>
        <div className="small muted">
          Компания: {b.company_revenue_fmt}, медиана: {b.median_revenue_fmt}
        </div>
      </div>

      {b.product_benchmarks.length > 0 && (
        <div className="bm-prods">
          <div className="small muted" style={{ marginBottom: 6 }}>
            Какие инструменты используют аналоги:
          </div>
          {b.product_benchmarks.slice(0, 4).map((p) => (
            <div key={p.product} className="bm-prod">
              <div className="bm-prod__head">
                <span className={p.company_has ? "" : "bm-prod__gap"}>
                  {p.company_has ? "✓ " : "○ "}
                  {p.product}
                </span>
                <b>{Math.round(p.adoption_pct)}%</b>
              </div>
              <div className="bm-bar bm-bar--thin">
                <span
                  className={`bm-bar__fill ${
                    p.company_has ? "bm-bar__fill--ok" : ""
                  }`}
                  style={{ width: `${Math.min(100, p.adoption_pct)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {b.missing_peer_products.length > 0 && (
        <button
          className="btn btn--ghost btn--small bm-cta"
          type="button"
          onClick={() => {
            const topProd = b.missing_peer_products[0].product;
            openDrawer({
              kind: "bank_request",
              title: `Обсудить продукт: ${topProd}`,
              bankRequest: {
                kind: "application",
                product: topProd,
                companyId,
                defaultMessage: `По отраслевому бенчмарку (${b.section_name}) инструмент «${topProd}» используют ${Math.round(
                  b.missing_peer_products[0].adoption_pct
                )}% аналогичных компаний. Хотим обсудить условия подключения.`,
              },
            });
          }}
        >
          Обсудить «{short(b.missing_peer_products[0].product, 34)}»
        </button>
      )}
    </div>
  );
};
