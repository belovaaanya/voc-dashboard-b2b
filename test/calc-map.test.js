/** docs/calc-map.md: результаты примеров пересчитываются функциями дашборда, исходные числа читаются из самого документа. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { elementDamage, influenceOf, rankCategories } from '../site/js/core/antidrivers.js';
import { breakdown } from '../site/js/core/breakdown.js';
import { dashboardRows } from '../site/js/core/cashback.js';
import { surveyConversion } from '../site/js/core/conversion.js';
import { ratingsForecast } from '../site/js/core/forecast.js';
import { deltaOf, markDistribution, negativeFeedback, voc } from '../site/js/core/metrics.js';
import { BELOW_PLAN, planStatus } from '../site/js/core/plan.js';
import { rowsOfRole } from '../site/js/core/role-focus.js';
import { sampleSufficiency } from '../site/js/core/sufficiency.js';
import { buildProblemCards, damageOf, negativeBase, negativeShare } from '../site/js/core/verbatim.js';

const DOC = readFileSync(new URL('../docs/calc-map.md', import.meta.url), 'utf8');
const cells = (line) => line.split('|').slice(1, -1).map((cell) => cell.trim());
const tablesOf = (heading) => DOC.split('\n## ').find((part) => part.startsWith(heading)).split('\n\n').filter((part) => part.startsWith('| '))
  .map((part) => part.trim().split('\n').slice(2).map(cells));
const filled = (cell) => (cell === '—' ? null : cell);
const parse = (text) => Number(text.replace(',', '.'));

const [ratingRows, extraRows] = tablesOf('Пример');
const RATINGS = ratingRows.map(([id, role, segment, triggers, mark, feedback, category, problem]) => ({
  voc_ccode: id, channel: 'АБМ', role, segment, appeal_date: '2026-06-05', operations: triggers.split('; '), mark: Number(mark),
  has_feedback: feedback === 'есть', category: filled(category), problem: filled(problem), domain: filled(problem) && 'Документы', problem_type: null,
}));
const EXTRA = Object.fromEntries(extraRows);
const [planMin, planMax] = EXTRA['План'].split('–').map(parse);
const elapsed = EXTRA['Прошло дней июня'];
const verbatim = { items: Object.fromEntries(RATINGS.filter(({ has_feedback: has }) => has).map(({ voc_ccode: id }) => [id, { client_comment: 'Текст' }])) };

const MAP = [...tablesOf('Что видят все')[0], ...tablesOf('Что видно только')[0]]
  .map(([name, , , , example, code]) => ({ name: name.replaceAll('*', ''), result: example.match(/\*\*(.+?)\*\*/)?.[1], code }));

const number = (value, digits) => value.toFixed(digits).replace('.', ',').replace('-', '−');
const percent = (value) => `${number(value, 1)} %`;
const statement = breakdown(RATINGS, (row) => row.operations).find(({ key }) => key === 'Выписка');
const complaints = negativeBase(RATINGS, (row) => [row.category].filter(Boolean));
const errorShare = negativeShare(RATINGS.filter(({ category }) => category === 'Ошибка'), complaints);
const problem = buildProblemCards([], RATINGS, { from: '2026-06-01', to: '2026-06-30' }, verbatim).find(({ key }) => key === 'Не открывается');

const EXPECTED = {
  'VOC роли': number(voc(rowsOfRole(RATINGS, 'АБМ', 'Бухгалтер')), 2),
  'VOC без кэшбека': number(voc(dashboardRows(RATINGS, { includeCashback: false }, {})), 2),
  'Изменение VOC': `+${number(deltaOf(voc(RATINGS), parse(EXTRA['VOC прошлого периода'])), 2)}`,
  План: planStatus(voc(RATINGS), { min: planMin, max: planMax }) === BELOW_PLAN ? 'ниже плана' : 'другое',
  'Мало оценок': sampleSufficiency(RATINGS).sufficient ? 'знака нет' : 'знак есть',
  'Прогноз числа оценок': number(ratingsForecast(RATINGS.length, { preset: 'month', from: '2026-06-01', to: `2026-06-${elapsed}`, complete: false }).forecast, 0),
  'Оценки с ОС': String(negativeFeedback(RATINGS).count),
  'Влияние продукта': number(influenceOf(statement, RATINGS.length, voc(RATINGS)).influence, 3),
  'Конверсия опроса в оценку': percent(surveyConversion(RATINGS, { mau: Number(EXTRA['MAU месяца']) }).find(({ key }) => key === 'rated').share),
  'Урон триггера или продукта': number(elementDamage(statement, RATINGS.length), 3),
  'Доля жалоб категории': percent(rankCategories(RATINGS).find(({ key }) => key === 'Ошибка').share * 100),
  'Доля проблемы': percent(problem.currentShare),
  'VOC канала': number(voc(RATINGS), 2),
  'VOC сегмента': number(voc(RATINGS.filter(({ segment }) => segment === 'СБ')), 2),
  'Распределение оценок': percent(markDistribution(RATINGS).find(({ mark }) => mark === 5).share),
  'Доля негатива': percent(errorShare * 100),
  'Урон категории': number(damageOf(errorShare, complaints), 3),
};

test('результат каждого примера равен расчёту дашборда', () => {
  assert.equal(RATINGS.length, 7, 'positive control: таблица примера прочитана');
  assert.deepEqual(Object.fromEntries(MAP.filter(({ result }) => result).map(({ name, result }) => [name, result])), EXPECTED);
  assert.deepEqual(MAP.filter(({ result }) => !result).map(({ name }) => name), ['Динамика VOC', 'Вклад', 'VOC 2.1'], 'строки без своего примера');
});

test('функция из колонки «В коде» есть в названном файле', async () => {
  for (const { name, code } of MAP) {
    const [, fn, file] = code.match(/^`(\w+)` в \[[\w-]+\.js\]\(\.\.\/([^)]+)\)$/) ?? [];
    assert.ok(fn, `${name}: функция и файл названы`);
    assert.equal(typeof (await import(`../${file}`))[fn], 'function', `${name}: ${fn} в ${file}`);
  }
});
