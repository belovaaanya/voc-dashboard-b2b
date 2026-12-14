/* Статистика обзвона: каждая колонка на синтетике, месяцы периода и подпись незаконченного */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALL_COLUMNS, callOutcome, callStats, periodMonths } from '../site/js/core/call-stats.js';
import { monthLabel } from '../site/js/blocks/call-stats.js';

const FAILED = 'Выявить причину снижения не удалось. Клиент не ответил';
const FAILED_ALT = 'выяснить  причину снижения не удалось — отказ от ОС';
const FOUND = 'Причина: долгая загрузка выписки';

/* Октябрь: 5 оценок, 4 сниженных; попыток 3 (одна с экспертизой у оценки 5 не считается), успешная 1, недозвон 2 */
const ROWS = [
  { voc_ccode: 'a', appeal_date: '2026-10-02', mark: 1 },
  { voc_ccode: 'b', appeal_date: '2026-10-03', mark: 2 },
  { voc_ccode: 'c', appeal_date: '2026-10-10', mark: 3 },
  { voc_ccode: 'd', appeal_date: '2026-10-20', mark: 3 },
  { voc_ccode: 'e', appeal_date: '2026-10-31', mark: 5 },
  /* Ноябрь до 13.11: 2 оценки, обе сниженные, без экспертизы */
  { voc_ccode: 'f', appeal_date: '2026-11-01', mark: 1 },
  { voc_ccode: 'g', appeal_date: '2026-11-13', mark: 2 },
];
const VERBATIM = {
  items: {
    a: { oslk_expertise_name: FOUND },
    b: { oslk_expertise_name: FAILED },
    c: { oslk_expertise_name: FAILED_ALT, client_comment: 'есть комментарий' },
    d: { client_comment: 'только комментарий' },
    e: { oslk_expertise_name: FOUND },
    f: { oslk_expertise_name: '   ' },
  },
};
const PERIOD = { from: '2026-10-01', to: '2026-11-30' };

test('callOutcome: экспертиза с причиной — успех, «выявить / выяснить … не удалось» — недозвон или отказ, пусто — нет попытки', () => {
  assert.equal(callOutcome(FOUND), 'success');
  assert.equal(callOutcome(FAILED), 'failed');
  assert.equal(callOutcome(FAILED_ALT), 'failed');
  assert.equal(callOutcome('  '), null);
  assert.equal(callOutcome(undefined), null);
});

test('periodMonths: месяцы периода, обрезаны периодом и диапазоном выгрузки', () => {
  assert.deepEqual(periodMonths(PERIOD, { from: '2026-10-02', to: '2026-11-13' }), [
    { month: '2026-10', from: '2026-10-02', to: '2026-10-31', partial: true },
    { month: '2026-11', from: '2026-11-01', to: '2026-11-13', partial: true },
  ]);
  assert.deepEqual(periodMonths({ from: '2026-08-01', to: '2026-11-30' }, { from: '2026-10-01', to: '2026-11-30' }).map(({ month }) => month), ['2026-10', '2026-11'], 'месяцев до начала выгрузки нет');
  assert.deepEqual(periodMonths({ from: '2026-09-15', to: '2026-09-30' }), [{ month: '2026-09', from: '2026-09-15', to: '2026-09-30', partial: true }]);
  assert.deepEqual(periodMonths({ from: '2025-12-01', to: '2026-01-31' }).map(({ month }) => month), ['2025-12', '2026-01'], 'переход года');
});

test('callStats: каждая колонка октября', () => {
  const { months } = callStats(ROWS, VERBATIM, PERIOD, { from: '2026-10-01', to: '2026-11-13' });
  const october = months[0];
  assert.equal(october.rated, 5, 'Оценки — все оценки среза');
  assert.equal(october.negative, 4, '1–3 — сниженные');
  assert.equal(october.attempts, 3, 'Попытки — сниженные с непустой экспертизой; оценка 5 и комментарий без экспертизы — нет');
  assert.equal(october.attemptShare, 75, 'Попытки от 1–3');
  assert.equal(october.success, 1, 'Успешные — экспертиза с установленной причиной');
  assert.ok(Math.abs(october.successShare - 100 / 3) < 1e-9, 'Успешные от попыток');
  assert.equal(october.failed, 2, 'Недозвон или отказ — обе формулировки');
  assert.equal(october.success + october.failed, october.attempts);
  assert.deepEqual(CALL_COLUMNS.map(({ key }) => key).filter((key) => !(key in october)), [], 'у месяца есть все колонки');
});

test('callStats: месяц без попыток — доля успешных не считается, итог — сумма месяцев', () => {
  const { months, total } = callStats(ROWS, VERBATIM, PERIOD, { from: '2026-10-01', to: '2026-11-13' });
  const november = months[1];
  assert.equal(november.to, '2026-11-13');
  assert.deepEqual([november.rated, november.negative, november.attempts, november.attemptShare, november.successShare], [2, 2, 0, 0, null]);
  assert.deepEqual([total.rated, total.negative, total.attempts, total.success, total.failed], [7, 6, 3, 1, 2]);
  assert.equal(total.attemptShare, 50);
});

test('callStats: пустой месяц — нули и доли без базы', () => {
  const { months } = callStats([], { items: {} }, { from: '2026-10-01', to: '2026-10-31' });
  assert.deepEqual(months[0], { month: '2026-10', from: '2026-10-01', to: '2026-10-31', partial: false, rated: 0, negative: 0, attempts: 0, attemptShare: null, success: 0, successShare: null, failed: 0 });
});

test('monthLabel: полный месяц — имя и год, незаконченный — «по ДД.ММ», начатый с середины — «с ДД.ММ»', () => {
  assert.equal(monthLabel({ month: '2026-10', from: '2026-10-01', to: '2026-10-31', partial: false }), 'Октябрь 2026');
  assert.equal(monthLabel({ month: '2026-11', from: '2026-11-01', to: '2026-11-13', partial: true }), 'Ноябрь 2026 · по 13.11');
  assert.equal(monthLabel({ month: '2026-09', from: '2026-09-15', to: '2026-09-30', partial: true }), 'Сентябрь 2026 · с 15.09');
});

test('defaultCallMonth: последний полный месяц; полного нет — последний', async () => {
  const { defaultCallMonth } = await import('../site/js/core/call-stats.js');
  const months = periodMonths(PERIOD, { from: '2026-10-01', to: '2026-11-13' });
  assert.equal(defaultCallMonth(months), '2026-10', 'незаконченный ноябрь — не по умолчанию');
  assert.equal(defaultCallMonth(periodMonths({ from: '2026-11-01', to: '2026-11-30' }, { from: '2026-11-01', to: '2026-11-13' })), '2026-11');
  assert.equal(defaultCallMonth([]), null);
});

test('callFunnel: проценты убывают от 100 % всех оценок, в скобках — доля от предыдущей ступени', async () => {
  const { callFunnel } = await import('../site/js/core/call-stats.js');
  const { months } = callStats(ROWS, VERBATIM, PERIOD, { from: '2026-10-01', to: '2026-11-13' });
  const { steps, branch } = callFunnel(months[0]);
  assert.deepEqual(steps.map(({ key, count }) => [key, count]), [['rated', 5], ['negative', 4], ['attempts', 3], ['success', 1]]);
  assert.deepEqual(steps.map(({ share }) => share), [100, 80, 60, 20], 'доли — от всех оценок, по убыванию');
  assert.deepEqual(steps.slice(0, 2).map(({ step }) => step), [null, null], 'у оценок и 1–3 предыдущая ступень — база');
  assert.deepEqual(steps[2].step, { share: 75, of: '1–3' });
  assert.equal(steps[3].step.of, 'попыток');
  assert.ok(Math.abs(steps[3].step.share - 100 / 3) < 1e-9);
  assert.equal(branch.count, 2);
  assert.equal(branch.share, 40, 'недозвон — тоже от всех оценок');
  assert.ok(Math.abs(branch.step.share - 200 / 3) < 1e-9, 'в скобках — от попыток');
  assert.equal(callFunnel(callStats([], { items: {} }, { from: '2026-10-01', to: '2026-10-31' }).months[0]).steps[0].share, null, 'пустой месяц — без базы');
});

async function funnelOf(month) {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { funnelNode } = await import('../site/js/blocks/call-stats.js');
  const node = funnelNode({ month: '2026-05', attemptShare: null, successShare: null, ...month });
  const text = (selector) => node.querySelectorAll(selector).map((item) => item.textContent.replace(/\s/g, ' '));
  return { node, text };
}

test('CALL-F1 воронка — общая с конверсией: форма по корню доли, малые доли с двумя знаками, недозвон — остаток попыток вне потока', async () => {
  const { flowHeights, funnelFlow } = await import('../site/js/components/funnel-flow.js');
  const { node, text } = await funnelOf({ rated: 10000, negative: 2500, attempts: 400, success: 25, failed: 375 });
  assert.deepEqual(text('.funnel-chip'), ['100,0 %', '25,0 %', '4,0 %', '0,25 %', '3,8 %']);
  assert.deepEqual(text('.funnel-summary__value'), ['0,25 %'], 'итог — та же доля, что в чипе успешных');
  assert.deepEqual(text('.funnel-step__note').filter(Boolean), ['16,0 % от 1–3', '6,3 % от попыток', 'ещё 93,8 % попыток']);
  const heights = flowHeights([10000, 2500, 400, 25].map((count) => ({ count })));
  assert.deepEqual(heights, [1, 0.5, 0.2, 0.05], 'корень доли, а не прямая доля');
  const path = (svg) => svg.querySelector('.funnel-flow__core').getAttribute('d');
  assert.equal(path(node), path(funnelFlow(heights, [1, 1, 1, 1])), 'в потоке четыре ступени, без недозвона');
  const steps = node.querySelectorAll('.funnel-step');
  assert.deepEqual(steps.map((step) => step.attributes.class.includes('funnel-step--branch')), [false, false, false, false, true]);
  assert.ok(steps[4].querySelector('.funnel-chip--quiet'));
  assert.match(steps[4].title, /^Остаток попыток: /);
});

test('CALL-F2 нули: без сниженных — нить до конца; без попыток доли от них нет; пустой месяц — без итога и потока', async () => {
  const none = await funnelOf({ rated: 50, negative: 0, attempts: 0, success: 0, failed: 0 });
  const { flowHeights } = await import('../site/js/components/funnel-flow.js');
  assert.deepEqual(flowHeights([{ count: 50 }, { count: 0 }]), [1, 0.02], 'ноль — нить, а не обрыв');
  assert.ok(none.node.querySelectorAll('.funnel-flow__core').length > 0);
  assert.deepEqual(none.text('.funnel-step__note'), ['', '', '', '', ''], 'делить не на что, но строка держит высоту карточки');
  assert.deepEqual(none.text('.funnel-summary__value'), ['0,00 %']);
  const empty = await funnelOf({ rated: 0, negative: 0, attempts: 0, success: 0, failed: 0 });
  assert.equal(empty.node.querySelectorAll('.funnel-flow__core').length, 0);
  assert.equal(empty.node.querySelector('.funnel-summary'), null);
  assert.equal(empty.node.querySelectorAll('.value-empty').length, 5, 'доли — прочерком');
  assert.doesNotMatch(empty.node.textContent, /NaN|null|undefined/);
});

test('CALL-F3 сетка: поток — под четырьмя ступенями, ответвление — отступом, под подписями есть строка доли', async () => {
  const { readRepo, cssOnly } = await import('./helpers/source-scan.js');
  const css = (file) => cssOnly(readRepo(file)).replace(/\s+/g, ' ');
  assert.match(css('site/css/blocks/call-stats.css'), /\.call-funnel > \.call-funnel__flow \{ grid-column: 1 \/ 5; \}/);
  const component = css('site/css/components/funnel-flow.css');
  assert.match(component, /\.funnel-step--branch \{ margin-inline-start: /);
  assert.match(component, /\.funnel-step__note \{[^}]*min-height: 1lh/);
  const { node } = await funnelOf({ rated: 10, negative: 4, attempts: 2, success: 1, failed: 1 });
  assert.ok(node.attributes.class.split(' ').includes('funnel--notes'));
});
