import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

function asModule(path, replace = (source) => source) {
  const source = replace(readFileSync(new URL(path, import.meta.url), "utf8"));
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
}

const format = asModule("../src/utils/format.ts");
const { briefContent, sameBriefText, bankQuoteAlreadyShown } = await import(asModule(
  "../src/features/brief/briefContent.ts",
  (source) => source.replace("../../utils/format", format),
));

const signal = {
  id: "E1", impact: "risk", headline: "Сроки платежей", explanation: "Проверка платежей занимает больше времени.",
  evidence: ["В профиле есть валютные расчёты"], events: ["E1"], bank: ["B1"],
};

const duplicate = { title: signal.headline, text: signal.explanation, impact: "risk", events: ["E1"], bank: ["B1"] };
const anotherSource = { ...duplicate, events: ["E1", "E2"] };
const distinctAssessment = { ...duplicate, severity: "high" };
const sameTheme = { ...duplicate, text: signal.explanation + " В профиле есть валютные расчёты." };
const additionalTheme = { ...duplicate, text: signal.explanation + " Оплата товара привязана к выпуску партии." };
const action = { text: "Сверить платёжный календарь.", owner_role: "treasurer", priority: "high", events: ["E1"] };
const quote = { text: "Ожидаем более длительных проверок.", bank: ["B1"] };
const brief = {
  executive: { signals: [signal] },
  risks: [duplicate, anotherSource, distinctAssessment],
  themes: [sameTheme, additionalTheme],
  actions: [action, { ...action, events: ["E2"] }, { ...action, owner_role: "cfo" }],
  bank: { B1: { quote: quote.text } },
  bank_view: [quote],
};
const content = briefContent(brief);

assert.deepEqual(content.risks.map(({ events, severity }) => ({ events, severity })), [
  { events: ["E1", "E2"], severity: undefined },
  { events: ["E1"], severity: "high" },
]);
assert.deepEqual(content.topics, [additionalTheme]);
assert.deepEqual(content.actions.map(({ owner_role, events }) => ({ owner_role, events })), [
  { owner_role: "treasurer", events: ["E1", "E2"] },
  { owner_role: "cfo", events: ["E1"] },
]);
assert.equal(sameBriefText(signal.explanation, "  Проверка платежей  занимает больше времени "), true);
assert.equal(sameBriefText(signal.explanation, "Проверка платежей занимает больше времени?"), false);
assert.equal(bankQuoteAlreadyShown(brief, "B1"), true);
assert.equal(bankQuoteAlreadyShown({ ...brief, bank_view: [{ ...quote, text: "Иное заключение." }] }, "B1"), false);

console.log("PASS: duplicate cards and quotes are folded; different conclusions, sources and owners stay");
