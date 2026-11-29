import { DataTable } from "../components/ui/DataTable";
import { PageHeader } from "../components/ui/PageHeader";
import React from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import type { MetricsResponse } from "../types/api";
import { plural } from "../utils/format";
import { useAppStore } from "../store/useAppStore";

const BASIS_LABELS: Record<string, string> = {
  cmi: "обсуждается в отчётах ЦМИ",
  cmi_partial: "мало позиций банка",
  team: "только модель команды",
};

export const QualityPage: React.FC = () => {
  const status = useAppStore((s) => s.status);

  const { data, isLoading } = useQuery({
    queryKey: ["quality-dashboard"],
    queryFn: async () => {
      const [m, tools, audit, reports, prov] = await Promise.all([
        api<MetricsResponse>("/api/v2/metrics"),
        api<{
          policy: string;
          tools: Array<{
            name: string;
            description: string;
            read_only: boolean;
          }>;
        }>("/api/v2/agent/tools"),
        api<{
          items: Array<{
            ts: string;
            session: string;
            tool: string;
            role?: string;
            status: string;
            ms: number;
          }>;
        }>("/api/v2/agent/audit?limit=25"),
        api<{
          mode: string;
          items: Array<{
            title: string;
            date: string;
            chunks: number;
            views: number;
            stale?: boolean;
          }>;
        }>("/api/v2/research/reports"),
        api<{
          factors: { total: number; by_basis?: Record<string, number> };
          sensitivity: string;
          relevance: { method: string };
        }>("/api/v2/model/provenance").catch(() => null),
      ]);
      return { m, tools, audit, reports, prov };
    },
  });

  if (isLoading || !data) {
    return (
      <div>
        <div className="skeleton-row skeleton-row--l" />
        <div className="skeleton-row skeleton-row--l" />
      </div>
    );
  }

  const { m, tools, audit, reports, prov } = data;
  const llm = status?.llm;
  const pct = (v?: number | null) =>
    v == null ? "—" : `${Math.round(v * 100)}%`;

  const spent = llm?.spent_today_rub || 0;
  const limit = llm?.daily_budget_rub || 0;
  const left = Math.max(0, limit - spent);
  const avg = m.ai_components?.cost_rub_avg || 0;
  const pctUsed = limit ? Math.min(100, Math.round((spent / limit) * 100)) : 0;

  const p = m.product;
  const productRows: Array<[string, string | number, string]> = p
    ? [
        [
          "Активных пользователей",
          p.active_users,
          "уникальные логины за 7 дней",
        ],
        [
          "Вернулись повторно",
          pct(p.returning_share),
          "пришли ещё в другой день; цель ≥ 40%",
        ],
        [
          "Из ленты в разбор",
          pct(p.feed_to_insight),
          "визиты в радар, где открыт хотя бы один разбор; цель ≥ 50%",
        ],
        [
          "Медианная позиция открытого",
          p.median_open_rank ?? "—",
          "место события в ленте; цель ≤ 5 — важное наверху",
        ],
        [
          "Разборы с действием",
          pct(p.action_rate),
          "открытые разборы → «В мои действия» или обращение; цель ≥ 15%",
        ],
        ["Обращений в банк", p.bank_requests, "менеджер, звонок, заявка на продукт"],
        [
          "Действия выполнены",
          pct(p.tasks_done_share),
          "доля созданных за период в «Готово»",
        ],
        [
          "«Не про мой бизнес»",
          pct(p.hide_rate),
          "скрытия к открытиям + скрытиям; сигнал ≥ 20%",
        ],
        [
          "Полезные оценки",
          pct(p.useful_share),
          "«Да» среди оценок разбора; цель ≥ 70%",
        ],
        [
          "Скачано PDF",
          p.pdf_exports,
          "разборы, сводки, дайджест, отчёт руководителю",
        ],
      ]
    : [];

  return (
    <div>
      <PageHeader
        title="Качество и бюджет"
        description={<>
            Бюджет моделей, метрики контента, персонализации и AI-компонентов,
            обратная связь пользователей, инструменты агента и журнал обращений.
          </>}
      />

      {llm && (
        <div className="panel budget">
          <div className="panel__title">Бюджет моделей на сегодня</div>
          <div className="budget__bar">
            <span style={{ width: `${pctUsed}%` }} />
          </div>
          <div className="budget__row">
            <span>
              Потрачено{" "}
              <b>
                {spent.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} ₽
              </b>{" "}
              из {limit} ₽ ({pctUsed}%)
            </span>
            <span>
              {avg
                ? `хватит ещё на ≈${Math.floor(left / avg)} ${plural(
                    Math.floor(left / avg),
                    "разбор",
                    "разбора",
                    "разборов"
                  )}`
                : "средняя стоимость разбора появится после первых разборов"}
            </span>
          </div>
          <p className="small muted">
            {llm.available
              ? `Модели: ${llm.main_model} (синтез), ${llm.fast_model} (план и критика).`
              : "Ключ LLM не задан: работают правила и сохранённые ответы моделей."}{" "}
            При исчерпании лимита сервис переходит на детерминированный режим и
            не тратит деньги.
          </p>
        </div>
      )}

      {m.offline_eval && (
        <>
          <div className="panel__title">
            Метрики качества персонализации и инсайтов
          </div>
          <div className="kpis kpis--product">
            <div className="kpi">
              <div className="kpi__v">{pct(m.offline_eval["hit@3"])}</div>
              <div className="kpi__l">Hit Rate@3</div>
              <div className="kpi__h">профильное событие в топ-3</div>
            </div>
            <div className="kpi">
              <div className="kpi__v">{pct(m.offline_eval["hit@5"])}</div>
              <div className="kpi__l">Hit Rate@5</div>
              <div className="kpi__h">профильное событие в топ-5</div>
            </div>
            <div className="kpi">
              <div className="kpi__v">
                {m.offline_eval["ndcg@5"] != null
                  ? m.offline_eval["ndcg@5"].toFixed(3)
                  : "—"}
              </div>
              <div className="kpi__l">NDCG@5</div>
              <div className="kpi__h">точность ранжирования с учётом позиции</div>
            </div>
            <div className="kpi">
              <div className="kpi__v">
                {m.offline_eval.mrr != null
                  ? m.offline_eval.mrr.toFixed(3)
                  : "—"}
              </div>
              <div className="kpi__l">MRR</div>
              <div className="kpi__h">обратный ранг первого попадания</div>
            </div>
            <div className="kpi">
              <div className="kpi__v">{pct(m.offline_eval.diversity)}</div>
              <div className="kpi__l">Разнообразие (Diversity)</div>
              <div className="kpi__h">уникальные темы в топ-5 (MMR)</div>
            </div>
            <div className="kpi">
              <div className="kpi__v">{pct(m.offline_eval.coverage)}</div>
              <div className="kpi__l">Покрытие (Coverage)</div>
              <div className="kpi__h">уникальные события по компаниям</div>
            </div>
            <div className="kpi">
              <div className="kpi__v">
                {m.offline_eval.freshness_days_median != null
                  ? `${m.offline_eval.freshness_days_median} дн.`
                  : "—"}
              </div>
              <div className="kpi__l">Свежесть (Freshness)</div>
              <div className="kpi__h">медианный возраст топ-5</div>
            </div>
            <div className="kpi">
              <div className="kpi__v">{pct(m.offline_eval.top5_overlap)}</div>
              <div className="kpi__l">Пересечение топ-5</div>
              <div className="kpi__h">разных компаний; меньше — лучше</div>
            </div>
            <div className="kpi">
              <div className="kpi__v">
                {m.offline_eval.time_to_insight_sec != null
                  ? `${m.offline_eval.time_to_insight_sec} с`
                  : "—"}
              </div>
              <div className="kpi__l">Time-to-Insight (черновик)</div>
              <div className="kpi__h">время до первого разбора</div>
            </div>
            <div className="kpi">
              <div className="kpi__v">
                {m.ai_components?.latency_sec_avg != null
                  ? `${m.ai_components.latency_sec_avg} с`
                  : "—"}
              </div>
              <div className="kpi__l">Среднее время полного разбора</div>
              <div className="kpi__h">
                с учётом LLM ({m.insights}{" "}
                {plural(m.insights, "разбор", "разбора", "разборов")})
              </div>
            </div>
          </div>
          <p className="small muted" style={{ margin: "-4px 0 20px" }}>
            Измерено на детерминированной выборке (85 514 профилей и архив
            событий), пересчитывается на каждый коммит в CI (
            <code>scripts/eval_quality.py</code> +{" "}
            <code>scripts/quality_gate.py</code>).
          </p>
        </>
      )}

      {m.blind_eval && (
        <div className="panel" style={{ marginTop: 16 }}>
          <div className="panel__title">
            Слепой бенчмарк персонализации (LLM-as-a-Judge + Ablation Study)
          </div>
          <p className="small muted">
            {m.blind_eval.companies_count} реальных компаний (без демо) ×{" "}
            {m.blind_eval.labeled_pairs} пар на срезе{" "}
            {m.blind_eval.news_pool_size} реальных RSS-новостей. Независимые
            судьи: {m.blind_eval.judges.map((j) => j.split("/").pop()).join(", ")}
            . Согласованность (бинарная):{" "}
            <b>{pct(m.blind_eval.agreement.binary_relevant)}</b> (Cohen&apos;s κ
            = <b>{m.blind_eval.agreement.cohens_kappa_binary ?? "—"}</b>).
          </p>
          <DataTable>
            <thead>
              <tr>
                <th>Метод ранжирования</th>
                <th>Precision@5</th>
                <th>Recall@5</th>
                <th>NDCG@5</th>
                <th>Noise@5 (меньше — лучше)</th>
                <th>Пересечение топ-5</th>
              </tr>
            </thead>
            <tbody>
              {m.blind_eval.ablation.map((row) => (
                <tr key={row.method}>
                  <td>
                    <b>{row.method}</b>
                  </td>
                  <td>{pct(row["precision@5"])}</td>
                  <td>{pct(row["recall@5"])}</td>
                  <td>
                    {row["ndcg@5"] != null ? row["ndcg@5"].toFixed(3) : "—"}
                  </td>
                  <td>{pct(row["noise@5"])}</td>
                  <td>{pct(row.top5_overlap)}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </div>
      )}

      {prov && (
        <div className="panel" style={{ marginTop: 16 }}>
          <div className="panel__title">Откуда модель и как она проверена</div>
          <DataTable>
            <thead>
              <tr>
                <th>Что</th>
                <th>Происхождение</th>
                <th>Проверка</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{prov.factors.total} факторов влияния</td>
                <td>Список команды, сверен с отчётами ЦМИ</td>
                <td>
                  {Object.entries(prov.factors.by_basis || {})
                    .map(([k, v]) => `${v} — ${BASIS_LABELS[k] || k}`)
                    .join("; ") || "сверка не запускалась"}
                </td>
              </tr>
              <tr>
                <td>Отраслевые веса</td>
                <td>{prov.sensitivity}</td>
                <td>
                  Разметка разрешённой LLM в нескольких прогонах и ручное
                  утверждение расхождений
                </td>
              </tr>
              <tr>
                <td>Отбор событий</td>
                <td>{prov.relevance.method}</td>
                <td>
                  Качество ранжирования — золотые пары в{" "}
                  <code>scripts/eval_quality.py</code>
                </td>
              </tr>
            </tbody>
          </DataTable>
        </div>
      )}

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panel__title">Независимые LLM-судьи</div>
        {m.judges ? (
          <>
            <p className="small muted">
              {m.judges.insights}{" "}
              {plural(m.judges.insights, "разбор", "разбора", "разборов")},{" "}
              {m.judges.generated_at}, {m.judges.cost_rub} ₽. Оценки 1–5.
            </p>
            <DataTable>
              <thead>
                <tr>
                  <th>Ось</th>
                  {Object.keys(m.judges.summary).map((j) => (
                    <th key={j}>{j.split("/").pop()}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.entries(m.judges.axes).map(([ax, t]) => (
                  <tr key={ax}>
                    <td>{t.split(":")[0]}</td>
                    {Object.values(m.judges!.summary).map((sm, idx) => (
                      <td key={idx}>{sm[ax]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </DataTable>
            {m.judges.issues?.length > 0 && (
              <details className="fold">
                <summary>Замечания судей</summary>
                <ul className="small">
                  {m.judges.issues.map((i, idx) => (
                    <li key={idx}>{i}</li>
                  ))}
                </ul>
              </details>
            )}
          </>
        ) : (
          <p className="small muted">
            Две разрешённые модели (GLM-5.3-Flash и Kimi-K2.6), не участвующие в
            конвейере, оценивают разборы по пяти осям: персонализация,
            обоснованность, позиция банка, действия, ясность. Запуск:{" "}
            <code>python scripts/llm_judge.py</code> (нужен ключ LLM).
          </p>
        )}
      </div>

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panel__title">Замечания критика</div>
        {Object.keys(m.content_quality?.critic_issues || {}).length > 0 ? (
          <DataTable>
            <thead>
              <tr>
                <th>Код</th>
                <th>Количество</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(m.content_quality.critic_issues).map(([c, n]) => (
                <tr key={c}>
                  <td>{c}</td>
                  <td>{n}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        ) : (
          <p className="muted small">Замечаний нет.</p>
        )}
      </div>

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panel__title">
          Аналитика Альфа-Банка в базе знаний
        </div>
        <p className="small muted">Режим поиска: {reports.mode}</p>
        <DataTable>
          <thead>
            <tr>
              <th>Отчёт</th>
              <th>Дата</th>
              <th>Фрагментов</th>
              <th>С позицией банка</th>
            </tr>
          </thead>
          <tbody>
            {reports.items.map((r, idx) => (
              <tr key={idx}>
                <td>
                  {r.title}
                  {r.stale && (
                    <>
                      {" "}
                      <span className="bad">устарел</span>
                    </>
                  )}
                </td>
                <td>{r.date}</td>
                <td>{r.chunks}</td>
                <td>{r.views}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </div>

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panel__title">Инструменты агента</div>
        <p className="small muted">{tools.policy}</p>
        <DataTable>
          <thead>
            <tr>
              <th>Инструмент</th>
              <th>Назначение</th>
              <th>Доступ</th>
            </tr>
          </thead>
          <tbody>
            {tools.tools.map((t) => (
              <tr key={t.name}>
                <td>{t.name}</td>
                <td>{t.description}</td>
                <td>{t.read_only ? "только чтение" : "запись"}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </div>

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panel__title">Журнал обращений к инструментам</div>
        <DataTable>
          <thead>
            <tr>
              <th>Время</th>
              <th>Сессия</th>
              <th>Инструмент</th>
              <th>Роль</th>
              <th>Статус</th>
              <th>мс</th>
            </tr>
          </thead>
          <tbody>
            {audit.items.length > 0 ? (
              audit.items.map((a, idx) => (
                <tr key={idx}>
                  <td>{a.ts}</td>
                  <td>{a.session}</td>
                  <td>{a.tool}</td>
                  <td>{a.role || ""}</td>
                  <td className={a.status === "ok" ? "ok" : "bad"}>
                    {a.status}
                  </td>
                  <td>{a.ms}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={6} className="muted">
                  Пока нет вызовов
                </td>
              </tr>
            )}
          </tbody>
        </DataTable>
      </div>

      {p && (
        <details className="fold" style={{ marginTop: 16 }}>
          <summary>
            Демо-телеметрия (продуктовые метрики за {p.days}{" "}
            {plural(p.days, "день", "дня", "дней")}, событий: {p.events})
          </summary>
          <p className="small muted" style={{ margin: "8px 0 12px" }}>
            В прототипе отражают только тестовые клики команды (реальных
            клиентов банка пока нет). Целевые пороги для пилота — в{" "}
            <code>docs/METRICS.md</code>.
          </p>
          <div className="kpis kpis--product">
            {productRows.map(([l, v, h]) => (
              <div key={l} className="kpi">
                <div className="kpi__v">{v}</div>
                <div className="kpi__l">{l}</div>
                <div className="kpi__h">{h}</div>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
};
