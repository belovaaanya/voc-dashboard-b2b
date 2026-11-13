/** J-181: числа в подписях блоков склоняются через plural/formatRatings, а не «N оценок» при любом N. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { ratingsWithMarks } from './helpers/ratings.js';

installFakeDocument();
const { renderDistribution } = await import('../site/js/blocks/distribution.js');
const { detailEventChip } = await import('../site/js/components/detail-event-chip.js');

test('J-181 распределение: «1 звезда: 1\u00a0оценка», «2 звезды: 2\u00a0оценки», «5 звёзд», в шапке — склонённое число', () => {
  const view = {};
  renderDistribution({ setHead: (head) => { view.head = head; }, setState() {}, setContent: (node) => { view.chart = node; } },
    { slice: ratingsWithMarks([1, 2, 2, 5]), analyst: true });
  const label = (mark) => view.chart.querySelector(`.distribution-row--${mark}`).getAttribute('aria-label');
  assert.match(label(1), /^1 звезда: 1\u00a0оценка, /);
  assert.match(label(2), /^2 звезды: 2\u00a0оценки, /);
  assert.match(label(5), /^5 звёзд: 1\u00a0оценка, /);
  assert.match(label(3), /^3 звезды: 0\u00a0оценок, /, 'positive control: ноль — родительный множественного');
  assert.equal(view.head.note, '4', 'в шапке — число без слова: «оценок» уже в заголовке');
});

test('J-181 чип события: «1 день», «3 дня»', () => {
  const chip = (days) => detailEventChip({ state: { detailEvent: { channel: 'АБМ', dimension: 'trigger', key: 'A', days } }, label: (_, key) => key, setState() {} });
  assert.match(chip(['2026-05-04']).getAttribute('aria-label'), /, 1 день$/);
  assert.match(chip(['2026-05-04', '2026-05-05', '2026-05-06']).getAttribute('aria-label'), /, 3 дня$/);
});
