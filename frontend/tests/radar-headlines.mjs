import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/format.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { newsHeadline } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

const inflation = { type: 'factor', factor: 'inflation', impact: 'risk', channel_kind: 'sector' };
const october = { event: { title: 'Инфляция в октябре ускорилась до 6,87%' }, impact: 'risk', reasons: [inflation] };
const november = { ...october, event: { title: 'Годовая инфляция в России ускорилась до 7,17%' } };
assert.notEqual(newsHeadline(october), newsHeadline(november));
assert.equal(newsHeadline(october), `${october.event.title} — давление на маржу и закупочные цены`);
assert.equal(newsHeadline(november), `${november.event.title} — давление на маржу и закупочные цены`);

const proposal = { event: { title: 'Внесён проект закона о маркировке &laquo;Обувь&raquo;' } };
assert.equal(newsHeadline(proposal), 'Внесён проект закона о маркировке «Обувь»');

const rate = {
  event: { title: 'Ключевая ставка изменилась 1 декабря' },
  reasons: [{
    type: 'factor',
    channel_kind: 'user_profile',
    impact: 'risk',
    text: 'Ключевая ставка: в профиле подтверждён кредит с плавающей ставкой',
  }],
};
assert.equal(newsHeadline(rate),
  'Ключевая ставка изменилась 1 декабря — в профиле подтверждён кредит с плавающей ставкой');

const grounded = {
  ...rate,
  ai_headline: 'Ставка повлияет на бизнес',
  business_signal: { headline: '1 декабря меняются платежи по кредитам с плавающей ставкой' },
};
assert.equal(newsHeadline(grounded), grounded.business_signal.headline);
assert.equal(newsHeadline({ ...october, ai_headline: 'В октябре инфляция выросла до 6,87%' }),
  'В октябре инфляция выросла до 6,87% — давление на маржу и закупочные цены');

console.log('PASS: headlines keep the event, date and company evidence without generic duplicates');
