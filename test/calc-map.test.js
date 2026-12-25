/** docs/calc-map.md: примеры карты пересчитываются функциями дашборда, таблица оценок читается из самого документа. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { elementDamage, influenceOf } from '../site/js/core/antidrivers.js';
import { breakdown } from '../site/js/core/breakdown.js';
import { dashboardRows } from '../site/js/core/cashback.js';
import { surveyConversion } from '../site/js/core/conversion.js';
import { ratingsForecast } from '../site/js/core/forecast.js';
import { markDistribution, negativeFeedbackShare, voc, vocDelta } from '../site/js/core/metrics.js';
import { BELOW_PLAN, planStatus } from '../site/js/core/plan.js';
import { rowsOfRole } from '../site/js/core/role-focus.js';
import { sampleSufficiency } from '../site/js/core/sufficiency.js';
import { damageOf, negativeBase, negativeShare } from '../site/js/core/verbatim.js';

const DOC = readFileSync(new URL('../docs/calc-map.md', import.meta.url), 'utf8');
const cells = (line) => line.split('|').slice(1, -1).map((cell) => cell.trim());
const tableAfter = (heading) => DOC.slice(DOC.indexOf(`\n## ${heading}`)).split('\n\n').find((part) => part.startsWith('| ')).split('\n').slice(2).map(cells);

const RATINGS = tableAfter('Пример').map(([id, role, segment, triggers, mark, feedback, category]) => ({
  voc_ccode: id, channel: 'АБМ', role, segment, operations: triggers.split('; '), mark: Number(mark), has_feedback: feedback === 'есть',
  category: category === '—' ? null : category,
}));
const MAP = tableAfter('Карта').map(([name, , , example, code]) => ({ name: name.replaceAll('*', ''), result: example.match(/\*\*(.+?)\*\*/)?.[1], code }));

const number = (value, digits) => value.toFixed(digits).replace('.', ',').replace('-', '−');
const percent = (value) => `${number(value, 1)} %`;
const statement = breakdown(RATINGS, (row) => row.operations).find(({ key }) => key === 'Выписка');
const complaints = negativeBase(RATINGS, (row) => [row.category].filter(Boolean));
const errorShare = negativeShare(RATINGS.filter(({ category }) => category === 'Ошибка'), complaints);
const previous = [5, 4, 3, 2].map((mark) => ({ mark }));

const EXPECTED = {
  'VOC канала': number(voc(RATINGS), 2),
  'VOC роли': number(voc(rowsOfRole(RATINGS, 'АБМ', 'Бухгалтер')), 2),
  'VOC сегмента': number(voc(RATINGS.filter(({ segment }) => segment === 'СБ')), 2),
  'VOC без кэшбека': number(voc(dashboardRows(RATINGS, { includeCashback: false }, {})), 2),
  'Число оценок': String(RATINGS.length),
  'Изменение VOC': `+${number(vocDelta(RATINGS, previous), 2)}`,
  'Распределение оценок': percent(markDistribution(RATINGS).find(({ mark }) => mark === 5).share),
  'Доля оценок 1–3 с ОС': percent(negativeFeedbackShare(RATINGS)),
  План: planStatus(voc(RATINGS), { min: 3.8, max: 4 }) === BELOW_PLAN ? 'ниже плана' : 'другое',
  'Мало оценок': sampleSufficiency(RATINGS).sufficient ? 'пометки нет' : 'пометка есть',
  'Прогноз числа оценок': number(ratingsForecast(RATINGS.length, { preset: 'month', from: '2026-06-01', to: '2026-06-10', complete: false }).forecast, 0),
  'Конверсия опроса в оценку': percent(surveyConversion(RATINGS, { mau: 200, surveyed: 50 }).find(({ key }) => key === 'rated').share),
  'Влияние триггера или продукта': number(influenceOf(statement, RATINGS.length, voc(RATINGS)).influence, 2),
  'Урон триггера или продукта': number(elementDamage(statement, RATINGS.length), 2),
  'Доля негатива категории': percent(errorShare * 100),
  'Урон категории негатива': number(damageOf(errorShare, complaints), 2),
};

test('пример каждой строки карты равен расчёту дашборда', () => {
  assert.equal(RATINGS.length, 7, 'positive control: таблица примера прочитана');
  const shown = Object.fromEntries(MAP.filter(({ result }) => result).map(({ name, result }) => [name, result]));
  assert.deepEqual(shown, EXPECTED);
  assert.deepEqual(MAP.filter(({ result }) => !result).map(({ name }) => name), ['VOC 2.1 роли (в разработке)'], 'без примера — только VOC 2.1');
});

test('функции из колонки «Где в коде» есть в названных файлах', async () => {
  let checked = 0;
  for (const { name, code } of MAP) for (const [, fn, file] of code.matchAll(/`(\w+)` в \[[\w-]+\.js\]\(\.\.\/([^)]+)\)/g)) {
    checked += 1;
    assert.equal(typeof (await import(`../${file}`))[fn], 'function', `${name}: ${fn} в ${file}`);
  }
  assert.equal(checked, MAP.length - 1, 'у каждой строки, кроме числа оценок, названа функция');
});
