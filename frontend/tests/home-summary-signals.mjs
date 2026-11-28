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
const { homeSummarySignals } = await import(asModule(
  "../src/features/home/homeSummarySignals.ts",
  (source) => source.replace("../../utils/format", format),
));

const item = (id, title, impact = "risk", updates = []) => ({
  event: { id, title }, impact, relevance: 60, story: { updates: updates.map((id) => ({ id })) },
});
const feed = [
  item("inflation", "Выросли издержки"),
  item("payments", "Банки вводят проверку документов", "risk", ["payments-update"]),
  item("follow-up", "Банки уточнили требования к платежам"),
  item("contract", "Снизились тарифы", "opportunity"),
];
const calendar = {
  kind: "norm", applicability_confirmed: true, event_id: "payments-update", date: "2026-12-05",
};
const signal = {
  id: "E1", impact: "risk", headline: "Дополнительная проверка платежей", events: ["E1", "E2"],
  next_step: { owner_role: "treasurer", text: "Сверить даты ближайших платежей." },
};
const brief = {
  status: "final", executive: { signals: [signal] },
  events: { E1: { id: "payments-update" }, E2: { id: "follow-up" } },
};

const unified = homeSummarySignals(feed, calendar, brief);
assert.equal(unified.hasNearestInSummary, true);
assert.deepEqual(unified.risks.map((row) => row.item.event.id), ["payments", "inflation"]);
assert.equal(unified.risks[0].brief, signal);
assert.equal(unified.risks[0].deadline.date, calendar.date);
assert.deepEqual(unified.opportunities.map((row) => row.item.event.id), ["contract"]);

for (const kind of ["task", "remind"]) {
  assert.equal(homeSummarySignals(feed, { ...calendar, kind }, brief).hasNearestInSummary, false);
}
assert.equal(homeSummarySignals(feed, { ...calendar, applicability_confirmed: false }, brief).hasNearestInSummary, false);
assert.equal(homeSummarySignals(feed, { ...calendar, event_id: "another-subject" }, brief).hasNearestInSummary, false);
assert.equal(homeSummarySignals(feed, calendar, { ...brief, status: "draft" }).risks[0].brief, undefined);
assert.equal(homeSummarySignals(feed, calendar).risks[0].brief, undefined);

console.log("PASS: one story across calendar, weekly report and feed; confirmed date, action and separate tasks remain");
