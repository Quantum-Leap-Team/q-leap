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

const calendar = asModule("../src/features/calendar/hiddenCalendarItems.ts");
const { holdingCompanyRows, holdingDeadline, holdingRevenue, holdingSignals, holdingTasks } = await import(asModule(
  "../src/features/home/holdingHomeData.ts", (source) => source.replace("../calendar/hiddenCalendarItems", calendar),
));
const { restoreCompanyId, restoreHomeMode } = await import(asModule("../src/store/homeMode.ts"));

const a = { id: "a", demo_label: "Альфа", revenue: 30 };
const b = { id: "b", demo_label: "Бета", revenue: 70 };
const c = { id: "c", okved: "Химия" };
const ids = [a.id, b.id, c.id];
const stat = (id, index) => ({ id, risk: { index } });
assert.deepEqual(holdingCompanyRows([a, b, c], [stat("a", 2), stat("b", 90), stat("outside", 100)])
  .map(({ id }) => id), ["b", "a", "c"]);
assert.equal(holdingRevenue([a, b]), 100);
assert.equal(holdingRevenue([a, c]), null);

assert.equal(restoreHomeMode(ids, undefined, "owner"), "holding");
assert.equal(restoreHomeMode(ids, undefined, "cfo"), "company");
assert.equal(restoreHomeMode(ids, "company", "owner"), "company");
assert.equal(restoreHomeMode([a.id], "holding", "owner"), "company");
assert.equal(restoreCompanyId(ids, b.id, false), b.id);
assert.equal(restoreCompanyId(ids, "outside", false), a.id);
assert.equal(restoreCompanyId(ids, "outside", true), "outside");

const signals = ["a", "outside", "b", "a", "a", "b", "c"].map((lead_company_id, index) => ({
  lead_company_id, event_id: index,
}));
assert.deepEqual(holdingSignals(signals, ids).map((signal) => signal.event_id), [0, 2, 3, 4, 5]);

const task = (id, company_id, due, status = "doing") => ({ id, company_id, due, status });
assert.deepEqual(holdingTasks([
  task(1, "a", "2026-12-10"), task(2, "outside", "2026-11-25"), task(3, "b", "2026-12-09", "done"),
  task(4, "b", "2026-12-08"), task(5, "a", null), task(6, "b", "2026-12-08"),
], ids).map(({ id }) => id), [4, 6, 1]);

const origin = (companyId, items) => ({ companyId, data: { today: "2026-11-28", items } });
const norm = (date, title, applicability_confirmed = true) => ({ kind: "norm", date, title, applicability_confirmed });
const calendars = [origin("a", [norm("2026-11-27", "Прошедший срок"), norm("2026-11-29", "Требует уточнения", false),
  norm("2026-12-09", "Скрытый срок")]), origin("b", [norm("2026-12-10", "Срок для Беты"),
  { kind: "task", date: "2026-12-11", title: "Задача Беты" }])];
const deadline = holdingDeadline(calendars, { a: ["norm:2026-12-09:Скрытый срок"] });
assert.equal(deadline.companyId, "b");
assert.equal(deadline.item.title, "Срок для Беты");
assert.equal(holdingDeadline([], {}), undefined);

console.log("PASS: holding perimeter, saved mode, priority order, open tasks and nearest confirmed deadline");
