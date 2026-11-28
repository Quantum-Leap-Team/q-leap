import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/features/insight/insightDecision.ts', import.meta.url))],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});
const { selectInsightAction, insightDisplayTitle, insightImpactText, insightEffectiveDates } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);

assert.equal(insightDisplayTitle('Риск · Проверка платёжных документов', 'risk'), 'Проверка платёжных документов');
assert.equal(insightDisplayTitle('Возможность · Условия финансирования', 'opportunity'), 'Условия финансирования');
assert.equal(insightDisplayTitle('Риск задержки платежей · Обзор рынка', 'risk'), 'Риск задержки платежей · Обзор рынка');

const action = { text: 'Проверить комплект документов', priority: 'high', owner_role: 'treasurer' };
const matching = { ...action, text: 'Сверить документы с требованиями', owner_role: 'cfo' };
const excluded = [
  { ...matching, applicability: { status: 'inapplicable' } },
  { ...matching, applicability_status: 'inapplicable' },
  { ...matching, product: 'Кредит' },
];
assert.equal(selectInsightAction([...excluded, { ...matching, priority: 'medium' }, action], 'cfo'), action);
assert.equal(selectInsightAction([action, matching], 'cfo'), matching);
assert.equal(selectInsightAction(excluded, 'cfo'), undefined);

const impact = 'Срок трансграничного платежа может вырасти, если расчёты идут в юанях.';
const report = {
  event: { published: '2026-11-28', effective_dates: ['2026-12-10'] },
  evidence: { profile: { type: 'company' } },
  consequences: { risks: [{ text: 'Расходы могут вырасти.', evidence: ['profile'] }] },
  business_signal: { headline: 'Ужесточена проверка — ' + impact, effect: impact, applicability: 'conditional' },
};
assert.equal(insightImpactText(report), impact);
assert.equal(insightImpactText({ ...report, business_signal: { ...report.business_signal, effect: undefined } }), impact);
assert.equal(insightImpactText({ ...report, business_signal: undefined }), 'Расходы могут вырасти.');
const verified = { ...report, event: { ...report.event, verified_notice: {} } };
assert.equal(insightImpactText({ ...verified, business_signal: { ...report.business_signal, applicability: 'confirmed' } }), impact);
assert.match(insightImpactText({ ...verified, business_signal: null }), /недостаточно/);

const counterpartyOnly = {
  ...report,
  business_signal: null,
  evidence: { profile: { type: 'counterparty' } },
};
assert.match(insightImpactText(counterpartyOnly), /недостаточно/);
assert.deepEqual(insightEffectiveDates(report), []);
assert.deepEqual(insightEffectiveDates({ ...report, confirmed_effective_dates: ['2026-12-05', '2026-12-05'] }), ['2026-12-05']);

console.log('PASS: report action order, conditional impact and confirmed dates');
