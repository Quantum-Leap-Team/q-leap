import { useEffect, useState, type MouseEvent } from "react";
import {
  CheckSquare,
  Info,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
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

function cleanScenarioTitle(label: string): string {
  return label.replace(/\s*\([^)]*\)\s*$/, "").trim();
}

/**
 * Лаконичная строка финансовой оценки, методики расчёта и действия
 * для карточки новости в ленте и правого предпросмотра (без эмодзи и лишних рамок).
 */
export function EventCardFinancialStrip({
  fi,
  inPreview = false,
}: {
  fi?: FinancialImpactEval | null;
  inPreview?: boolean;
}) {
  const [showFormula, setShowFormula] = useState(false);
  if (!fi) return null;

  const isQuant = fi.mode === "quantified" && Boolean(fi.amount_rub && fi.amount_rub > 0);
  const isPositive = fi.outcome_kind === "gain" || fi.outcome_kind === "saving";

  const toggle = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setShowFormula((v) => !v);
  };

  return (
    <div
      className={inPreview ? styles.cardStripPreview : styles.cardStrip}
      onClick={(e) => e.stopPropagation()}
    >
      <div className={styles.cardStripTop}>
        <span
          className={`${styles.moneyBadge} ${
            isQuant ? (isPositive ? styles.badgeGain : styles.badgeLoss) : styles.badgeQual
          }`}
        >
          {isQuant &&
            (isPositive ? (
              <TrendingUp size={13} aria-hidden="true" />
            ) : (
              <TrendingDown size={13} aria-hidden="true" />
            ))}
          <span>{fi.card_badge}</span>
        </span>

        {(fi.formula_trace || fi.qualitative_reason) && (
          <button type="button" className={styles.formulaToggle} onClick={toggle}>
            <Info size={12} aria-hidden="true" />
            <span>{showFormula ? "Скрыть расчёт" : isQuant ? "Формула расчёта" : "Почему без цифр"}</span>
          </button>
        )}
      </div>

      {showFormula && (
        <div className={styles.formulaBox}>
          {isQuant ? (
            <>
              <strong>Проверяемая формула:</strong> {fi.formula_trace}
            </>
          ) : (
            <>
              <strong>Без выдуманных цифр:</strong> {fi.qualitative_reason}
            </>
          )}
        </div>
      )}

      {fi.recommended_action && (
        <div className={styles.actionRow}>
          <span className={styles.actionPrefix}>Действие:</span>
          {fi.recommended_action}
        </div>
      )}
    </div>
  );
}

type Kind = NonNullable<ReturnType<typeof impactKind>>;
const FALLBACK_SCENARIOS: Record<Kind, { input: string; unit: string; scenarios: FinancialImpactScenario[] }> = {
  rate: {
    input: "Остаток долга с плавающей ставкой, ₽",
    unit: "п.п.",
    scenarios: [
      { id: "up", label: "Ужесточение ставки", subtitle: "Ставка растёт или остаётся высокой дольше прогноза", delta: 2, unit: "п.п.", effect_kind: "loss", action: "Проверьте дату пересмотра и запросите условия фиксации ставки." },
      { id: "mid", label: "Умеренный сдвиг", subtitle: "Плавная корректировка стоимости финансирования", delta: 1, unit: "п.п.", effect_kind: "loss", action: "Сверьте текущую ставку с бюджетом и графиком платежей." },
      { id: "down", label: "Снижение ставки", subtitle: "Окно рефинансирования кредитного портфеля", delta: -2, unit: "п.п.", effect_kind: "saving", action: "Подготовьте рефинансирование текущих линий под более низкую ставку." },
    ],
  },
  fx: {
    input: "Годовой объём валютных платежей, ₽",
    unit: "%",
    scenarios: [
      { id: "up", label: "Валютный скачок", subtitle: "Рост курса и комиссий расчётов без хеджирования", delta: 10, unit: "%", effect_kind: "loss", action: "Зафиксируйте курс форвардом по ближайшим поставкам." },
      { id: "mid", label: "Умеренное ослабление", subtitle: "Частичный перенос курсовых издержек в цены", delta: 5, unit: "%", effect_kind: "loss", action: "Проверьте валютные оговорки в действующих договорах." },
      { id: "save", label: "Фиксация / хедж", subtitle: "Защита маржи на ближайший цикл поставок", delta: -4, unit: "%", effect_kind: "saving", action: "Подключите валютный форвард под график контрактов." },
    ],
  },
  cost: {
    input: "Годовой бюджет затронутых закупок, ₽",
    unit: "%",
    scenarios: [
      { id: "up", label: "Рост без переноса", subtitle: "Удорожание закупок полностью ложится на маржу", delta: 8, unit: "%", effect_kind: "loss", action: "Сверьте долю закупок с открытой ценой и индексацию прайса." },
      { id: "mid", label: "Базовая индексация", subtitle: "Частичная компенсация пересмотром условий", delta: 4, unit: "%", effect_kind: "loss", action: "Проверьте сроки действия текущих договоров снабжения." },
      { id: "save", label: "Ранняя контрактация", subtitle: "Экономия за счёт длинной фиксации объёма", delta: -5, unit: "%", effect_kind: "saving", action: "Зафиксируйте объём закупок по текущим ценам." },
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

      const prompt = `Просимулируй для руководителя последствия сценария «${cleanScenarioTitle(sc.label)}» (${sc.subtitle}, изменение ${
        sc.delta > 0 ? "+" : ""
      }${sc.delta}${sc.unit}) по этому событию. ${sumContext} Дай чёткий деловой разбор в 3 коротких пунктах: 1) Влияние на денежный поток и операционную деятельность; 2) Ключевой риск при промедлении; 3) Приоритетное управленческое решение. Без эмодзи и без неподтверждённых цифр.`;

      const result = await ask(prompt);
      const text =
        result.mode === "retrieval"
          ? `Тактика по сценарию «${cleanScenarioTitle(sc.label)}»:\n• Ожидаемый эффект: ${sc.subtitle}.\n• Приоритетный шаг: ${sc.action}`
          : result.answer;
      setAnswers((prev) => ({ ...prev, [index]: { text } }));
    } catch {
      setAnswers((prev) => ({
        ...prev,
        [index]: { text: "Не удалось выполнить расчёт последствий сценария. Попробуйте снова.", error: true },
      }));
    } finally {
      setPending(null);
    }
  }

  const eyebrowLabel =
    rawCalc !== undefined
      ? effKind === "saving"
        ? "Потенциал экономии (годовой горизонт)"
        : effKind === "gain"
        ? "Потенциал дополнительного дохода"
        : "Потенциальные потери / рост издержек"
      : "Качественная оценка влияния";

  return (
    <section className={`panel ${styles.card}`} aria-label="Финансовая оценка и сценарии">
      <div className={styles.headRow}>
        <h2 className={styles.headTitle}>Финансовая оценка и сценарии What-If</h2>
        <span className={styles.honestTag}>
          {rawCalc !== undefined ? "По данным финансового профиля" : "Без неподтверждённых цифр"}
        </span>
      </div>

      {/* Сводная плашка расчёта */}
      <div className={styles.heroImpact}>
        <div className={styles.heroLeft}>
          <span className={styles.heroEyebrow}>{eyebrowLabel}</span>
          {rawCalc !== undefined ? (
            <div
              className={`${styles.heroAmount} ${
                isPositive ? styles.amountGain : styles.amountLoss
              }`}
            >
              {isPositive ? "+" : "−"}
              {formatCompactRub(rawCalc)} / год
            </div>
          ) : (
            <div style={{ fontSize: 15, fontWeight: 600, color: "var(--ink)", marginTop: 2 }}>
              {(financialImpact?.card_badge || "Влияние зависит от объёма затронутых операций").replace(
                /^Качественная оценка:\s*/i,
                ""
              )}
            </div>
          )}
        </div>

        <div className={styles.heroFormula}>
          {rawCalc !== undefined ? (
            <>
              <div>
                <strong>Формула:</strong> {rubles.format(Number(base))} ₽ × {Math.abs(activeScenario.delta)}
                {unit} = {rubles.format(rawCalc)} ₽
              </div>
              <div className="muted" style={{ marginTop: 2 }}>
                {userEditedBase
                  ? "База расчёта задана вручную"
                  : financialImpact?.base_source_label
                  ? `База: ${financialImpact.base_source_label}`
                  : "По указанной сумме операций"}
              </div>
            </>
          ) : (
            <div>
              {financialImpact?.qualitative_reason ||
                qualitative ||
                "В профиле юрлица не раскрыта сумма затронутых договоров. Укажите объём ниже для расчёта в рублях."}
            </div>
          )}
        </div>
      </div>

      {/* 3 сценария в строгом корпоративном стиле */}
      {scenarios.length > 0 && (
        <div className={styles.scenariosGrid} role="group" aria-label="Сценарии What-If">
          {scenarios.map((sc, idx) => {
            const scAmt = impactAmount(base, Math.abs(sc.delta));
            const scPos = sc.effect_kind === "gain" || sc.effect_kind === "saving";
            const isAct = selected === idx;
            const deltaText = `${sc.delta > 0 ? "+" : ""}${sc.delta}${sc.unit}`;
            return (
              <button
                key={sc.id || idx}
                type="button"
                className={`${styles.scenCard} ${isAct ? styles.scenCardActive : ""}`}
                aria-pressed={isAct}
                onClick={() => setSelected(idx)}
              >
                <div>
                  <div className={styles.scenTop}>
                    <span className={styles.scenTitle}>{cleanScenarioTitle(sc.label)}</span>
                    <span className={styles.scenDeltaPill}>{deltaText}</span>
                  </div>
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
      )}

      {/* Уточнение базы + запуск AI-симуляции */}
      <div className={styles.controlsRow}>
        <label className={styles.baseInputLabel}>
          <span>{inputLabel}</span>
          <input
            className="alfa-input"
            type="number"
            min="0"
            step="100000"
            placeholder="Укажите сумму в рублях для расчёта…"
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
                ? "Расчёт последствий…"
                : answer
                ? "Обновить AI-разбор сценария"
                : "Смоделировать последствия с AI"}
            </span>
          </Button>
        )}
      </div>

      {/* Рекомендуемое действие по выбранному сценарию */}
      {activeAction && (
        <div className={styles.actionBar}>
          <div style={{ flex: 1, minWidth: 200, fontSize: 13, lineHeight: 1.45, color: "var(--ink-2)" }}>
            <strong style={{ color: "var(--ink)" }}>Рекомендуемый шаг:</strong> {activeAction}
          </div>
          {onCreateTask && (
            <Button
              compact
              variant="secondary"
              type="button"
              onClick={() => onCreateTask(activeAction)}
            >
              <CheckSquare size={14} aria-hidden="true" />
              <span>В задачи</span>
            </Button>
          )}
        </div>
      )}

      {/* Результат AI-симуляции */}
      {answer && (
        <div className={styles.aiBox} role={answer.error ? "alert" : "status"}>
          <div className={styles.aiBoxHead}>
            Прогноз последствий · сценарий «{cleanScenarioTitle(activeScenario?.label || "")}»
          </div>
          <p className={styles.aiAnswer}>{answer.text}</p>
        </div>
      )}
    </section>
  );
}
