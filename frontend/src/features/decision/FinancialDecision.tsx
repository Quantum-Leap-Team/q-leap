import { useEffect, useState } from "react";
import { Calculator, CheckSquare, Sparkles } from "lucide-react";
import { Button } from "../../components/ui/Button";
import type { FinancialImpactEval, FinancialImpactScenario } from "../../types/api";
import { impactAmount, impactKind } from "./impact";
import styles from "./decision.module.css";

const rubles = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });

function formatCompactRub(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1e9) {
    return `${(abs / 1e9).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млрд ₽`;
  }
  if (abs >= 1e6) {
    return `${(abs / 1e6).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млн ₽`;
  }
  if (abs >= 1e3) {
    return `${Math.round(abs / 1e3).toLocaleString("ru-RU")} тыс. ₽`;
  }
  return `${rubles.format(abs)} ₽`;
}

// Фолбэк-конфиг на случай, если компонент вызван без серверного financial_impact
type Kind = NonNullable<ReturnType<typeof impactKind>>;
const FALLBACK_SCENARIOS: Record<Kind, { input: string; unit: string; scenarios: FinancialImpactScenario[] }> = {
  rate: {
    input: "Остаток долга с плавающей ставкой, ₽",
    unit: "п.п.",
    scenarios: [
      { id: "up", label: "Ставка вырастет (+2 п.п.)", subtitle: "Ужесточение условий финансирования", delta: 2, unit: "п.п.", effect_kind: "loss", action: "Проверьте дату пересмотра и запросите условия фиксации ставки." },
      { id: "mid", label: "Умеренный сдвиг (+1 п.п.)", subtitle: "Плавная корректировка ставки", delta: 1, unit: "п.п.", effect_kind: "loss", action: "Сверьте текущую ставку с бюджетом и графиком платежей." },
      { id: "down", label: "Ставка снизится (−2 п.п.)", subtitle: "Окно рефинансирования", delta: -2, unit: "п.п.", effect_kind: "saving", action: "Подготовьте рефинансирование текущих линий под более низкую ставку." },
    ],
  },
  fx: {
    input: "Годовой объём валютных платежей, ₽",
    unit: "%",
    scenarios: [
      { id: "up", label: "Валюта подорожает (+10%)", subtitle: "Скачок курса и комиссий без хеджа", delta: 10, unit: "%", effect_kind: "loss", action: "Зафиксируйте курс форвардом по ближайшим поставкам." },
      { id: "mid", label: "Умеренный рост (+5%)", subtitle: "Частичный перенос курса в цены", delta: 5, unit: "%", effect_kind: "loss", action: "Проверьте валютные оговорки в договорах." },
      { id: "save", label: "Хедж / укрепление (−4%)", subtitle: "Экономия на фиксации курса", delta: -4, unit: "%", effect_kind: "saving", action: "Подключите валютный форвард под график контрактов." },
    ],
  },
  cost: {
    input: "Годовой бюджет затронутых закупок, ₽",
    unit: "%",
    scenarios: [
      { id: "up", label: "Цены вырастут (+8%)", subtitle: "Рост издержек без переноса на клиентов", delta: 8, unit: "%", effect_kind: "loss", action: "Сверьте долю закупок с открытой ценой и индексацию прайса." },
      { id: "mid", label: "Базовый рост (+4%)", subtitle: "Умеренная индексация поставщиков", delta: 4, unit: "%", effect_kind: "loss", action: "Проверьте сроки действия текущих договоров." },
      { id: "save", label: "Длинная фиксация (−5%)", subtitle: "Экономия при ранней контрактации", delta: -5, unit: "%", effect_kind: "saving", action: "Зафиксируйте объём закупок по текущим ценам." },
    ],
  },
};

interface Props {
  financialImpact?: FinancialImpactEval | null;
  kind?: Kind;
  action?: string;
  qualitative?: string;
  ask?: (question: string) => Promise<{ answer: string; mode?: string }>;
  onCreateTask?: (actionText: string) => void;
}

export function FinancialDecision({
  financialImpact,
  kind,
  action,
  qualitative,
  ask,
  onCreateTask,
}: Props) {
  const scenarios: FinancialImpactScenario[] =
    financialImpact?.scenarios?.length
      ? financialImpact.scenarios
      : kind
      ? FALLBACK_SCENARIOS[kind].scenarios
      : [];

  const defaultIdx = scenarios.length > 1 ? 1 : 0;
  const [selected, setSelected] = useState(defaultIdx);
  const [base, setBase] = useState<string>(
    financialImpact?.base_rub ? String(financialImpact.base_rub) : ""
  );
  const [userEditedBase, setUserEditedBase] = useState(false);
  const [answers, setAnswers] = useState<Record<number, { text: string; error?: boolean }>>({});
  const [pending, setPending] = useState<number | null>(null);

  useEffect(() => {
    setSelected(scenarios.length > 1 ? 1 : 0);
    setBase(financialImpact?.base_rub ? String(financialImpact.base_rub) : "");
    setUserEditedBase(false);
    setAnswers({});
  }, [financialImpact?.factor, financialImpact?.base_rub, scenarios.length]);

  const activeScenario = scenarios[selected] || scenarios[0];
  const unit = activeScenario?.unit || financialImpact?.unit || (kind ? FALLBACK_SCENARIOS[kind].unit : "%");
  const inputLabel =
    financialImpact?.input_label || (kind ? FALLBACK_SCENARIOS[kind].input : "Сумма затронутых операций за год, ₽");

  const rawCalc = activeScenario ? impactAmount(base, Math.abs(activeScenario.delta)) : undefined;
  const effKind = activeScenario?.effect_kind || financialImpact?.outcome_kind || "loss";
  const isPositive = effKind === "gain" || effKind === "saving";

  const activeAction = activeScenario?.action || financialImpact?.recommended_action || action;
  const answer = answers[selected];

  async function runSimulation(index: number) {
    const sc = scenarios[index];
    if (!ask || !sc) return;
    setPending(index);
    try {
      const sumContext =
        rawCalc !== undefined
          ? `Расчётный масштаб эффекта по формуле: ${formatCompactRub(rawCalc)} в год (${
              effKind === "saving" ? "экономия" : effKind === "gain" ? "дополнительный доход" : "рост расходов/потери"
            }).`
          : "Финансовые обороты в профиле не раскрыты, оценивай качественно без выдумывания сумм в рублях.";

      const prompt = `Просимулируй для руководителя последствия сценария What-If «${sc.label}» (${sc.subtitle}, сдвиг ${
        sc.delta > 0 ? "+" : ""
      }${sc.delta}${sc.unit}) по этому событию. ${sumContext} Дай чёткий ответ в 3 коротких пунктах: 1) Что произойдёт с деньгами и операциями бизнеса; 2) Главный риск промедления; 3) Какое конкретное решение принять сегодня. Не выдумывай неподтверждённые цифры баланса.`;

      const result = await ask(prompt);
      const text =
        result.mode === "retrieval"
          ? `Рекомендуемая тактика по сценарию «${sc.label}»:\n• Эффект: ${sc.subtitle}.\n• Действие руководителя: ${sc.action}`
          : result.answer;
      setAnswers((prev) => ({ ...prev, [index]: { text } }));
    } catch {
      setAnswers((prev) => ({
        ...prev,
        [index]: { text: "Не удалось выполнить AI-симуляцию сценария. Попробуйте ещё раз.", error: true },
      }));
    } finally {
      setPending(null);
    }
  }

  return (
    <section className={`panel ${styles.card}`} aria-label="Финансовое влияние и What-If сценарии">
      <div className={styles.headRow}>
        <h2 className={styles.headTitle}>
          <Calculator size={18} aria-hidden="true" />
          Финансовый эффект и What-If сценарии
        </h2>
        <span className={styles.honestTag}>
          {rawCalc !== undefined ? "Проверяемая формула по данным компании" : "Качественная оценка · без выдуманных цифр"}
        </span>
      </div>

      {/* Главное табло: сколько бизнес может потерять / заработать / сэкономить */}
      <div className={styles.heroImpact}>
        {rawCalc !== undefined ? (
          <div>
            <div
              className={`${styles.heroAmount} ${
                isPositive ? styles.amountGain : styles.amountLoss
              }`}
            >
              {isPositive ? "+" : "−"}
              {formatCompactRub(rawCalc)} / год{" "}
              <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--ink-2)" }}>
                ({effKind === "saving" ? "потенциал экономии" : effKind === "gain" ? "потенциал дохода" : "потенциальные потери"})
              </span>
            </div>
            <div className="muted small" style={{ marginTop: 4 }}>
              Формула: {rubles.format(Number(base))} ₽ × {Math.abs(activeScenario.delta)}
              {unit} = {rubles.format(rawCalc)} ₽ ·{" "}
              {userEditedBase
                ? "база уточнена вами вручную"
                : financialImpact?.base_source_label
                ? `источник базы: ${financialImpact.base_source_label}`
                : "по введённой сумме"}
            </div>
          </div>
        ) : (
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14.5, fontWeight: 700, color: "var(--ink)" }}>
              {financialImpact?.card_badge || "Качественная оценка влияния на бизнес"}
            </div>
            <div className="muted small" style={{ marginTop: 4 }}>
              {financialImpact?.qualitative_reason ||
                qualitative ||
                "В профиле юрлица не раскрыта сумма затронутых операций — введите объём ниже для точного расчёта в рублях."}
            </div>
          </div>
        )}
      </div>

      {/* 3 релевантных сценария What-If в один ряд */}
      {scenarios.length > 0 && (
        <div>
          <div className="muted small" style={{ fontWeight: 600, marginBottom: 7 }}>
            Выберите сценарий, чтобы пересчитать деньги и просимулировать последствия с AI:
          </div>
          <div className={styles.scenariosGrid} role="group" aria-label="Сценарии What-If">
            {scenarios.map((sc, idx) => {
              const scAmt = impactAmount(base, Math.abs(sc.delta));
              const scPos = sc.effect_kind === "gain" || sc.effect_kind === "saving";
              const isAct = selected === idx;
              return (
                <button
                  key={sc.id || idx}
                  type="button"
                  className={`${styles.scenCard} ${isAct ? styles.scenCardActive : ""}`}
                  aria-pressed={isAct}
                  onClick={() => setSelected(idx)}
                >
                  <div>
                    <div className={styles.scenTitle}>{sc.label}</div>
                    <div className={styles.scenSub}>{sc.subtitle}</div>
                  </div>
                  {scAmt !== undefined && (
                    <div
                      className={styles.scenSum}
                      style={{ color: scPos ? "var(--green)" : "var(--red)" }}
                    >
                      {scPos ? "+" : "−"}
                      {formatCompactRub(scAmt)} / год
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Поле корректировки базы (для прозрачности и ввода при нехватке данных) */}
      <div className={styles.controlsRow}>
        <label className={styles.baseInputLabel}>
          <span>{inputLabel}</span>
          <input
            className="alfa-input"
            type="number"
            min="0"
            step="100000"
            placeholder="Введите сумму в рублях для точного расчёта…"
            value={base}
            onChange={(e) => {
              setBase(e.target.value);
              setUserEditedBase(true);
            }}
          />
        </label>

        {ask && activeScenario && (
          <Button
            compact
            disabled={pending !== null}
            onClick={() => void runSimulation(selected)}
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>
              {pending === selected
                ? "AI симулирует последствия…"
                : answer
                ? "Пересчитать симуляцию с AI"
                : "Просимулировать последствия с AI"}
            </span>
          </Button>
        )}
      </div>

      {/* Рекомендуемое действие по выбранному сценарию */}
      {activeAction && (
        <div className={styles.actionBar}>
          <div style={{ flex: 1, minWidth: 200, fontSize: 13.5, lineHeight: 1.4 }}>
            <strong>Рекомендуемое действие:</strong> {activeAction}
          </div>
          {onCreateTask && (
            <Button
              compact
              variant="secondary"
              type="button"
              onClick={() => onCreateTask(activeAction)}
            >
              <CheckSquare size={14} aria-hidden="true" />
              <span>В Мои действия</span>
            </Button>
          )}
        </div>
      )}

      {/* Результат AI-симуляции выбранного сценария */}
      {answer && (
        <div className={styles.aiBox} role={answer.error ? "alert" : "status"}>
          <div style={{ fontSize: 11.5, fontWeight: 700, textTransform: "uppercase", color: "var(--ink-3)" }}>
            ✨ AI-симуляция сценария «{activeScenario?.label}»
          </div>
          <p className={styles.aiAnswer}>{answer.text}</p>
        </div>
      )}
    </section>
  );
}
