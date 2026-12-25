import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { createSelector } from '../site/js/state/selection.js';
import { customPeriod } from '../site/js/core/period.js';
installFakeDocument();
const { renderConclusion } = await import('../site/js/blocks/conclusion.js');
const OFFLINE = { cached: () => null, knownAvailability: () => false, fetchConclusion: () => assert.fail('unexpected request') };

/* Порог кандидата — 30 оценок: у каждого триггера по 40 оценок за день */
const many = (count, overrides) => Array.from({ length: count }, () => rating(overrides));
function dataset(marks) {
  return [
    ...many(40, { appeal_date: '2026-05-04', segment: 'A', operations: ['A'], mark: 3 }),
    ...many(40, { appeal_date: '2026-05-04', segment: 'B', operations: ['B'], mark: 3 }),
    ...many(40, { appeal_date: '2026-05-05', segment: 'A', operations: ['A'], mark: marks.A }),
    ...many(40, { appeal_date: '2026-05-05', segment: 'B', operations: ['B'], mark: marks.B }),
  ];
}
function context(rows, filters = {}) {
  const period = customPeriod('2026-05-05', '2026-05-05');
  const state = { channel: 'АБМ', filters, focus: '2026-05-04' };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference: {} });
  return { rows, slice: select().rows, previousSlice: select().previous, previousPeriod: select().previousPeriod, state, period, reference: {}, select, label: (_dimension, key) => key, llm: OFFLINE };
}
function render(ctx) {
  const result = { element: { dataset: {}, querySelector: () => null } };
  renderConclusion({ element: result.element, setHead(head) { result.head = head; }, setState(state) { result.state = state; }, setContent(content) { result.content = content; } }, ctx);
  return result;
}

test('J-12 VOC снизился — одна главная причина: антидрайвер, красная карточка, числа в подсказке', () => {
  const down = render(context(dataset({ A: 4, B: 1 })));
  assert.match(down.content.textContent, /VOC снизился — антидрайвер · Триггер/);
  assert.equal(down.content.querySelector('.summary-cause__name').textContent, 'B');
  assert.doesNotMatch(down.content.textContent, /драйвер · Триггер.*\bA\b/, 'драйвер при снижении не показывается');
  assert.equal(down.element.dataset.conclusionTone, 'negative');
  const description = down.content.getAttribute('aria-description');
  assert.match(description, /Триггер: B/);
  assert.match(description, /05.05.26–05.05.26 к 04.05.26–04.05.26/);
  assert.match(description, /Оценок: 40 \(было 40\)/);
  assert.match(description, /VOC параметра: 1,00 \(было 3,00\)/);
  assert.equal(down.content.getAttribute('tabindex'), '0');
  assert.equal(down.head.ai, false);
});

test('Подсказка вывода называет, чьи это числа: канал, выбранный срез, роль страницы', () => {
  const scopeOf = ({ filters = {}, roleFocus } = {}) => {
    const ctx = context(dataset({ A: 4, B: 1 }), filters);
    if (roleFocus) ctx.state.roleFocus = roleFocus;
    return render(ctx).content.getAttribute('aria-description').match(/Вклад в ΔVOC: \S+ \((.+?)\)/)[1];
  };
  /* Фильтр по обоим сегментам не меняет срез: кандидаты те же, а подпись — уже «срез» */
  const filters = { segment: ['A', 'B'] };
  assert.equal(scopeOf(), 'канал АБМ');
  assert.equal(scopeOf({ filters }), 'выбранный срез канала АБМ');
  assert.equal(scopeOf({ roleFocus: 'Бухгалтер' }), 'роль Бухгалтер, канал АБМ');
  assert.equal(scopeOf({ filters, roleFocus: 'Бухгалтер' }), 'выбранный срез роли Бухгалтер, канал АБМ');
});

test('J-12 VOC вырос — драйвер и зелёная карточка; без изменений — сильнейший фактор и нейтральная', () => {
  const up = render(context(dataset({ A: 5, B: 2 })));
  assert.match(up.content.textContent, /VOC вырос — драйвер · Триггер/);
  assert.equal(up.content.querySelector('.summary-cause__name').textContent, 'A');
  assert.equal(up.element.dataset.conclusionTone, 'positive');
  const flat = render(context(dataset({ A: 4, B: 2 })));
  assert.match(flat.content.textContent, /VOC без изменений — сильнейший фактор/);
  assert.equal(flat.element.dataset.conclusionTone, 'neutral');
});

test('J-12 filter recomputes both sides: a dimension fixed by the filter is the slice itself, not a cause', () => {
  const filtered = render(context(dataset({ A: 4, B: 1 }), { trigger: ['A'] }));
  assert.doesNotMatch(filtered.content.textContent, /\bB\b/);
  assert.match(filtered.content.textContent, /Нет факторов изменения VOC/, 'один выбранный триггер весь ΔVOC берёт на себя — это срез, а не причина');
});

test('J-12 no previous period, unchanged values and empty slice have distinct honest states, without tone', () => {
  const ctx = context(dataset({ A: 4, B: 1 }));
  ctx.previousSlice = [];
  const none = render(ctx);
  assert.match(none.content.textContent, /Нет данных предыдущего периода/);
  assert.equal(none.element.dataset.conclusionTone, undefined);
  ctx.previousSlice = ctx.slice;
  assert.match(render(ctx).content.textContent, /Нет факторов изменения VOC/);
  ctx.slice = [];
  assert.equal(render(ctx).state, 'empty');
});
