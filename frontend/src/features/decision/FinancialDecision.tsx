import { useState } from "react";
import { Calculator } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { impactAmount, impactKind } from "./impact";
import styles from "./decision.module.css";

type Kind = NonNullable<ReturnType<typeof impactKind>>;
type Scenario = { label: string; delta: number; action: string };
const SCENARIOS: Record<Kind, { input: string; horizon: string; unit: string; scenarios: Scenario[] }> = {
  rate: {
    input: "Остаток долга с плавающей ставкой, ₽",
    horizon: "за 12 месяцев при постоянном остатке и полном переносе изменения ставки",
    unit: "п.п.",
    scenarios: [
      { label: "Ставка вырастет", delta: 2, action: "Проверьте дату пересмотра и запросите условия фиксации ставки." },
      { label: "Ставка сохранится", delta: 0, action: "Сверьте текущую ставку с бюджетом и графиком платежей." },
      { label: "Ставка снизится", delta: -2, action: "Уточните, когда снижение отразится в платежах по договору." },
    ],
  },
  fx: {
    input: "Рублёвый эквивалент открытых валютных платежей, ₽",
    horizon: "по указанным платежам при неизменных суммах в валюте",
    unit: "%",
    scenarios: [
      { label: "Валюта подорожает", delta: 5, action: "Сверьте сроки платежей и незакрытую валютную позицию." },
      { label: "Курс сохранится", delta: 0, action: "Проверьте, учтены ли банковские комиссии в бюджете." },
      { label: "Валюта подешевеет", delta: -5, action: "Сравните экономию с условиями действующих контрактов." },
    ],
  },
  cost: {
    input: "Бюджет закупок, которых касается новость, ₽",
    horizon: "по указанному бюджету при неизменном объёме закупок",
    unit: "%",
    scenarios: [
      { label: "Цены вырастут", delta: 5, action: "Сверьте долю закупок с открытой ценой и ближайшие даты пересмотра." },
      { label: "Цены сохранятся", delta: 0, action: "Проверьте сроки действия текущих договоров." },
      { label: "Цены снизятся", delta: -5, action: "Проверьте, можно ли пересмотреть цены у поставщиков." },
    ],
  },
};
const rubles = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });

interface Props {
  kind?: Kind;
  action?: string;
  qualitative?: string;
  ask?: (question: string) => Promise<{ answer: string; mode?: string }>;
}

export function FinancialDecision({ kind, action, qualitative, ask }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState(0);
  const [base, setBase] = useState("");
  const [demo, setDemo] = useState(false);
  const [answers, setAnswers] = useState<Record<number, { text: string; error?: boolean }>>({});
  const [pending, setPending] = useState<number | null>(null);
  const config = kind ? SCENARIOS[kind] : undefined;
  const scenario = config?.scenarios[selected];
  const amount = scenario ? impactAmount(base, scenario.delta) : undefined;
  const answer = answers[selected];

  async function explain() {
    if (!ask || !scenario || !config) return;
    const index = selected;
    setPending(index);
    try {
      const result = await ask(`Рассмотри условный сценарий «${scenario.label}» (изменение ${scenario.delta} ${config.unit}) применительно к событию и компании. В трёх коротких пунктах объясни последствия, что проверить и какой первый шаг сделать. Не придумывай остатки, цены и суммы. Это сценарий, а не прогноз.`);
      const text = result.mode === "retrieval"
        ? `AI сейчас недоступен. Что можно проверить по этому сценарию: ${scenario.action}`
        : result.answer;
      setAnswers((previous) => ({ ...previous, [index]: { text } }));
    } catch {
      setAnswers((previous) => ({ ...previous, [index]: { text: "Не удалось получить объяснение. Попробуйте снова.", error: true } }));
    } finally {
      setPending(null);
    }
  }

  return (
    <section className={`panel ${styles.card}`} aria-label="Финансовое влияние">
      <h2><Calculator size={18} aria-hidden="true" /> Финансовое влияние</h2>
      {amount === undefined ? (
        <p>{qualitative || "Оценка в рублях недоступна без данных по затронутым договорам или операциям."}</p>
      ) : (
        <p role="status"><strong>{amount > 0 ? "+" : amount < 0 ? "−" : ""}{rubles.format(Math.abs(amount))} ₽</strong>
          {" "}{amount < 0 ? "экономии" : "к расходам"} {config?.horizon}{demo && " · демопример"}</p>
      )}
      {(action || scenario) && <p><b>Следующий шаг</b> · {scenario && expanded ? scenario.action : action || scenario?.action}</p>}
      {config && scenario && <>
        <Button compact variant="secondary" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Свернуть сравнение" : "Сравнить сценарии"}
        </Button>
        {expanded && <div className={styles.controls}>
          <div className="seg" role="group" aria-label="Сценарий">
            {config.scenarios.map((option, index) => (
              <button className="seg__btn" type="button" key={option.label} aria-pressed={selected === index}
                onClick={() => setSelected(index)}>{option.label} ({option.delta > 0 ? "+" : ""}{option.delta} {config.unit})</button>
            ))}
          </div>
          <label>{config.input}
            <input className="alfa-input" type="number" min="0" step="any" value={base} onChange={(event) => {
              setBase(event.target.value); setDemo(false);
            }} />
          </label>
          {kind === "rate" && <Button compact variant="secondary" onClick={() => { setBase("60000000"); setDemo(true); }}>Заполнить демопример</Button>}
          <details>
            <summary>Как посчитали</summary>
            <p>Введённая сумма × изменение / 100. Источник суммы — {demo ? "условные данные демопримера" : "ваш ввод"}. Допущение: {config.horizon}. Комиссии, налоги и дополнительные условия договора в формулу не входят.</p>
          </details>
          {ask && <Button compact disabled={pending !== null} onClick={() => void explain()}>
            {pending === selected ? "Анализируем…" : "Объяснить последствия с AI"}
          </Button>}
          {answer && <p className={styles.answer} role={answer.error ? "alert" : "status"}>{answer.text}</p>}
        </div>}
      </>}
    </section>
  );
}
