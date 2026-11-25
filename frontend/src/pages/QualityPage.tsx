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
          "подтверждённая задача после открытия разбора",
        ],
        [
          "Конверсия пилота",
          pct(p.pilot_action_conversion?.rate),
          p.pilot_action_conversion?.opened
            ? Object.entries(p.pilot_action_conversion.by_role).map(([role, n]) => `${status?.roles[role] || role}: ${n.acted} из ${n.opened}`).join(" · ")
            : "Нет открытий от реальных клиентов",
        ],
        ["Демо-обращений", p.bank_requests, "сохранены в сервисе без отправки в банк"],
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
      <div className="page-head">
        <div>
          <h1>Качество и бюджет</h1>
          <p>
            Бюджет моделей, метрики контента, персонализации и AI-компонентов,
            обратная связь пользователей, инструменты агента и журнал обращений.
          </p>
        </div>
      </div>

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

      {p && (
        <>
          <div className="panel__title">
            Продуктовые метрики, {p.days}{" "}
            {plural(p.days, "день", "дня", "дней")}, событий в журнале:{" "}
            {p.events}
          </div>
          <div className="kpis kpis--product">
            {productRows.map(([l, v, h]) => (
              <div key={l} className="kpi">
                <div className="kpi__v">{v}</div>
                <div className="kpi__l">{l}</div>
                <div className="kpi__h">{h}</div>
              </div>
            ))}
          </div>
          <p className="small muted" style={{ margin: "-4px 0 20px" }}>
            Формулы, источники данных, пороги и регулярный процесс мониторинга —{" "}
            <code>docs/METRICS.md</code>. В демо это ваши собственные клики, а
            не данные клиентов.
          </p>
        </>
      )}

      <div className="panel__title">Качество AI</div>
      <div className="kpis">
        <div className="kpi">
          <div className="kpi__v">{m.insights}</div>
          <div className="kpi__l">Сформировано разборов</div>
          <div className="kpi__h">
            {m.personalization?.distinct_companies ?? 0}{" "}
            {plural(
              m.personalization?.distinct_companies ?? 0,
              "компания",
              "компании",
              "компаний"
            )}
          </div>
        </div>
        <div className="kpi">
          <div className="kpi__v">
            {pct(m.content_quality?.grounding_ratio_avg)}
          </div>
          <div className="kpi__l">Утверждений с подтверждением</div>
          <div className="kpi__h">Цифры сверены с источниками</div>
        </div>
        <div className="kpi">
          <div className="kpi__v">
            {pct(m.content_quality?.bank_view_coverage)}
          </div>
          <div className="kpi__l">Разборов с позицией банка</div>
        </div>
        <div className="kpi">
          <div className="kpi__v">
            {pct(m.content_quality?.self_correction_rate)}
          </div>
          <div className="kpi__l">Самокоррекций агента</div>
          <div className="kpi__h">Повторный поиск или переписывание</div>
        </div>
        <div className="kpi">
          <div className="kpi__v">
            {m.ai_components?.latency_sec_avg ?? "—"}
          </div>
          <div className="kpi__l">Среднее время, с</div>
        </div>
        <div className="kpi">
          <div className="kpi__v">{m.ai_components?.cost_rub_avg ?? 0} ₽</div>
          <div className="kpi__l">Средняя стоимость разбора</div>
          <div className="kpi__h">
            Всего {m.ai_components?.cost_rub_total ?? 0} ₽
          </div>
        </div>
        <div className="kpi">
          <div className="kpi__v">{pct(m.feedback?.positive_share)}</div>
          <div className="kpi__l">Полезных оценок</div>
          <div className="kpi__h">
            {m.feedback?.total ?? 0}{" "}
            {plural(m.feedback?.total ?? 0, "отзыв", "отзыва", "отзывов")}
          </div>
        </div>
        <div className="kpi">
          <div className="kpi__v">{pct(m.ai_components?.llm_share)}</div>
          <div className="kpi__l">Доля разборов через LLM</div>
        </div>
      </div>

      {prov && (
        <div className="panel" style={{ marginTop: 16 }}>
          <div className="panel__title">Откуда модель и как она проверена</div>
          <table className="t">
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
          </table>
        </div>
      )}

      {m.offline_eval && (
        <div className="panel" style={{ marginTop: 16 }}>
          <div className="panel__title">
            Офлайн-оценка в CI (базовая линия)
          </div>
          <p className="small muted">
            Пересчитывается на каждый коммит в GitHub Actions; ухудшение больше
            0,05 останавливает слияние (scripts/quality_gate.py).
          </p>
          <div className="kpis">
            <div className="kpi">
              <div className="kpi__v">{pct(m.offline_eval["hit@3"])}</div>
              <div className="kpi__l">Нужная новость в топ-3</div>
              <div className="kpi__h">golden-кейсы</div>
            </div>
            <div className="kpi">
              <div className="kpi__v">{pct(m.offline_eval.completeness)}</div>
              <div className="kpi__l">Разборы с полной структурой</div>
            </div>
            <div className="kpi">
              <div className="kpi__v">{pct(m.offline_eval.grounding)}</div>
              <div className="kpi__l">Утверждений со ссылкой</div>
            </div>
            <div className="kpi">
              <div className="kpi__v">
                {pct(m.offline_eval.bank_view_coverage)}
              </div>
              <div className="kpi__l">С позицией банка</div>
            </div>
            <div className="kpi">
              <div className="kpi__v">{pct(m.offline_eval.top5_overlap)}</div>
              <div className="kpi__l">Совпадение топ-5 у разных компаний</div>
              <div className="kpi__h">меньше — лучше</div>
            </div>
          </div>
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
            <table className="t">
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
            </table>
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
          <table className="t">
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
          </table>
        ) : (
          <p className="muted small">Замечаний нет.</p>
        )}
      </div>

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panel__title">
          Аналитика Альфа-Банка в базе знаний
        </div>
        <p className="small muted">Режим поиска: {reports.mode}</p>
        <table className="t">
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
        </table>
      </div>

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panel__title">Инструменты агента</div>
        <p className="small muted">{tools.policy}</p>
        <table className="t">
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
        </table>
      </div>

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panel__title">Журнал обращений к инструментам</div>
        <table className="t">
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
        </table>
      </div>
    </div>
  );
};
