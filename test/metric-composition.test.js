/**
 * Композиция карточек метрик (E-03, J-65): название → число с дельтой рядом → одна строка
 * подписи (объём, пометка выборки). Слот дельты есть и без сравнения.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument, readableText } from './fake-dom.js';
import { ratingsWithMarks } from './helpers/ratings.js';

installFakeDocument();
const { leadNode } = await import('../site/js/blocks/metric-card.js');
const { vocSegment } = await import('../site/js/blocks/voc-segment.js');

const classes = (node) => node.attributes.class.split(' ');

test('J-14 segment ring follows channel plan even when trend is opposite; filters preserve the plan', () => {
  const plan = { channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4, max: 4.5 };
  const legacy = { ...plan, segment: 'ММБ', min: 1, max: 3 };
  const render = (marks, before, reference = { plan: [plan, legacy] }) => {
    let note;
    const block = { setHead(head = {}) { note = head.note; }, setState() {}, setTitle() {}, setContent() {} };
    vocSegment(0)(block, { segments: ['ММБ'], state: { channel: 'АБМ', filters: { os: ['Android'] } },
      period: { from: '2026-05-01', to: '2026-05-31' }, reference, label: (_d, k) => k,
      select: () => ({ rows: ratingsWithMarks(marks), previous: ratingsWithMarks(before) }), setState() {} });
    return note;
  };
  assert.ok(classes(render([4], [5])).includes('tone--quiet'), 'VOC падает, но в плане — нейтральный бейдж, не по тренду (редизайн)');
  assert.ok(classes(render([3], [1])).includes('tone--negative'), 'VOC растёт, но ниже плана');
  assert.ok(classes(render([5], [])).includes('tone--positive'), 'выше плана без сравнения — зелёный');
  assert.equal(render([4], [3], {}), null, 'нет плана — нет выдуманного статуса');
  assert.equal(readableText(render([4], [3])), 'В плане', 'статус словом — бейджем, а не точкой');
  assert.equal(render([1], [3]).getAttribute('aria-label'), 'Сильно ниже плана', 'сила отклонения — в доступном имени бейджа (J-67)');
});

test('слот дельты без сравнения пуст и скрыт от screen reader, но остаётся в композиции (B-07)', () => {
  const empty = leadNode(null);
  assert.ok(classes(empty).includes('metric__lead') && classes(empty).includes('metric__lead--empty'));
  assert.deepEqual([empty.attributes['aria-hidden'], readableText(empty).trim()], ['true', '']);
  const shown = leadNode(0.09);
  assert.ok(classes(shown).includes('metric__lead') && !classes(shown).includes('metric__lead--empty'));
  assert.equal(shown.attributes['aria-hidden'], undefined);
});

function renderSegmentNodes(rows, previous) {
  let content = null;
  const block = { setHead() {}, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
  vocSegment(0)(block, { segments: ['КИБ'], state: { filters: {} }, label: (key, code) => code, select: () => ({ rows, previous }), setState() {} });
  return [...content.children];
}

function renderSegment(rows, previous) {
  let content = null;
  const block = { setHead() {}, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
  const context = { segments: ['КИБ'], state: { filters: {} }, label: (key, code) => code, select: () => ({ rows, previous }), setState() {} };
  vocSegment(0)(block, context);
  const shape = (node) => [classes(node).find((name) => name.startsWith('metric__')), ...[...node.children].map((child) => classes(child).find((name) => name.startsWith('metric__')))];
  return [...content.children].map(shape);
}

test('J-65 малая выборка: число с дельтой, под ним объём и пометка одной подписью', () => {
  assert.deepEqual(renderSegment(ratingsWithMarks([5, 4, 5]), ratingsWithMarks([5, 5])), [
    ['metric__pair', 'metric__value', 'metric__lead'],
    ['metric__caption', 'metric__count'],
  ], '«N оценок» с пометкой и дельтой — одна пара подписи');
  const [, caption] = renderSegmentNodes(ratingsWithMarks([5, 4, 5]), ratingsWithMarks([5, 5]));
  const count = caption.children[0];
  assert.deepEqual([...count.children].map((node) => classes(node).find((name) => name.startsWith('metric__'))), ['metric__meta', 'metric__warning', 'metric__count-delta'],
    '«!» — сразу за «N оценок», перед дельтой оценок: значок у числа, которое объясняет');
  assert.ok(classes(count).includes('metric__count') && classes(count).includes('value-delta'), 'объём с дельтой — неразрывная пара valueDelta');
  assert.ok(classes([...count.children].at(-1)).includes("metric__count-delta") && classes([...count.children].at(-1)).includes("tone--quiet"), 'рост объёма — вторым серым, дельта внутри узла');
});

test('J-65 без предыдущего периода слот дельты рядом с числом остаётся пустым (B-07)', () => {
  const [figure, caption] = renderSegment(ratingsWithMarks(Array(420).fill(5)), []);
  assert.deepEqual(figure, ['metric__pair', 'metric__value', 'metric__lead']);
  /* Пара — общий компонент valueDelta: дельта не уходит под число (аудит 13.11) */
  assert.ok(classes(renderSegmentNodes(ratingsWithMarks(Array(420).fill(5)), [])[0]).includes('value-delta'));
  assert.deepEqual(caption, ['metric__caption', 'metric__count'], 'без сравнения в паре только «N оценок»');
});

test('J-94 без малой выборки пометки нет; подпись всегда в одну строку, содержимое у нижнего края (B-08)', async () => {
  let content = null;
  const block = { setHead() {}, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
  vocSegment(0)(block, { segments: ['ММБ'], state: { filters: {} }, label: (key, code) => code, select: () => ({ rows: ratingsWithMarks(Array(420).fill(5)), previous: [] }), setState() {} });
  assert.equal(content.querySelector('.metric__warning'), null);
  assert.doesNotMatch(content.getAttribute('aria-label'), /Мало оценок/, 'нет пометки — нечего озвучивать');
  const css = (await import('node:fs')).readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  assert.match(css, /\.metric--segment\s*\{[^}]*justify-content:\s*flex-end/, 'содержимое сегмента прижато к низу');
  assert.doesNotMatch(css, /metric__warning--empty|flex-basis:\s*100%/, 'пометка не занимает отдельную строку: иначе содержимое отрывается от низа');
});

test('большая карточка: объём оценок не дублируется со счётчиком ниже', async () => {
  const { renderVocChannel } = await import('../site/js/blocks/voc-channel.js');
  const render = (slice, previousSlice) => {
    let content = null;
    const block = { setHead() {}, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
    renderVocChannel(block, { slice, previousSlice, state: { channel: 'АБМ', filters: {} }, period: { from: '2026-05-01', to: '2026-05-31' }, reference: null, label: (key, code) => code, dimensions: [] });
    return [...content.children].map((child) => classes(child).find((name) => name.startsWith('metric__')));
  };
  /* Число с дельтой VOC справа сверху, под ним строка — коридор, объём с его дельтой, пометка; без сравнения слот дельты пуст (B-07) */
  assert.deepEqual(render(ratingsWithMarks([5, 4]), ratingsWithMarks([5])), ['metric__pair', 'metric__caption', 'metric__caption']);
  assert.deepEqual(render(ratingsWithMarks(Array(420).fill(5)), []), ['metric__pair', 'metric__caption', 'metric__caption'], 'пустой слот дельты держит место — число не прыгает (B-07)');
});

test('J-14 вторая строка: без кольца; J-65 — дельта рядом с числом', async () => {
  const { tally } = await import('../site/js/blocks/tally.js');
  const heads = [];
  let content;
  const block = { setHead: (head = {}) => heads.push(head), setState() {}, setContent(node) { content = node; } };
  tally('shareLow')(block, { slice: ratingsWithMarks([5, 5, 1]), previousSlice: ratingsWithMarks([5, 4]) });
  const { marker, note } = heads.at(-1);
  assert.equal(marker, undefined);
  assert.equal(note, undefined);
  const [figure] = content.children;
  assert.ok(classes(figure).includes('value-delta--wrap'), 'плитка: не помещаясь, дельта уходит под число (J-96)');
  assert.ok(classes(figure.children[0]).includes('metric__value'));
  assert.ok(classes(figure.children[1]).includes('metric__lead'));
  assert.match(readableText(figure.children[1]), /^\+33,3/);
});

test('слот marker шапки: точка перед заголовком, вызов setHead без аргументов её гасит', async () => {
  const { createBlock } = await import('../site/js/shell/block.js');
  const { statusDot } = await import('../site/js/components/status-dot.js');
  const block = createBlock({ title: 'Доля 5' });
  const [marker, heading] = block.element.querySelector('.card__head').children;
  block.setHead({ marker: statusDot('positive', 'row') });
  assert.deepEqual([classes(marker), classes(heading)], [['card__marker'], ['card__title']]);
  assert.equal(marker.children.length, 1);
  block.setHead();
  assert.equal(marker.children.length, 0);
});

test('J-94 пометка выборки — иконка с именем и подсказкой; фокус своя только вне кнопки; объём — без переноса', async () => {
  const { sufficiencyNode } = await import('../site/js/blocks/metric-card.js');
  const warning = sufficiencyNode(ratingsWithMarks([5, 4, 5]));
  assert.equal(warning.getAttribute('aria-label'), 'Мало оценок');
  assert.equal(warning.getAttribute('role'), 'img');
  assert.equal(warning.getAttribute('aria-description'), 'Мало оценок\nМеньше 400 оценок за период');
  assert.equal(warning.textContent, '', 'видимого текста нет');
  assert.equal(warning.getAttribute('tabindex'), null, 'внутри кнопки карточки фокуса нет');
  assert.equal(sufficiencyNode(ratingsWithMarks([5, 4, 5]), { focusable: true }).getAttribute('tabindex'), '0');
  const css = (await import('node:fs')).readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  assert.match(css, /\.metric__caption > \*\s*\{[^}]*white-space:\s*nowrap/);
});

test('сегмент в имени кнопки фильтра: три карточки различимы', async () => {
  const names = [];
  for (const code of ['ММБ', 'СБ']) {
    const block = { setHead() {}, setTitle() {}, setState() {}, setContent(node) { names.push(node.getAttribute('aria-label')); } };
    vocSegment(0)(block, { segments: [code], state: { filters: {} }, label: (key, value) => (value === 'ММБ' ? 'Малый и микробизнес' : value), select: () => ({ rows: ratingsWithMarks([5, 4]), previous: [] }), setState() {} });
  }
  const small = '. Мало оценок: меньше 400 оценок за период';
  assert.deepEqual(names, [`Отфильтровать дашборд по сегменту ММБ — Малый и микробизнес${small}`, `Отфильтровать дашборд по сегменту СБ${small}`]);
});

test('J-65 пустая карточка метрики держит анатомию: «—» на месте числа, не озвучивается', async () => {
  const css = (await import('node:fs')).readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  const rule = css.match(/\.card--metric \.state--empty\.state--compact::before\s*\{([^}]*)\}/);
  assert.ok(rule, 'прочерк задан для пустого состояния карточек метрик');
  assert.match(rule[1], /content:\s*'—'\s*\/\s*''/, 'альтернативный текст пуст — screen reader читает только «Нет данных за период»');
  assert.doesNotMatch(css, /\.state--error[^{]*::before/, 'ошибка не притворяется пустым значением');
});

test('J-65 прочерк и разделитель — с запасным content для браузеров без alt-текста', async () => {
  const css = (await import('node:fs')).readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  for (const glyph of ['—', '·']) {
    assert.match(css, new RegExp(`content: '${glyph}';\\s*content: '${glyph}' / '';`), `${glyph}: сначала простой content, затем с alt-текстом`);
  }
});

/* Мини-тренд VOC сегмента: три шага периода, VOC над точкой, шаг коротко под линией; шаг без оценок — разрыв */
test('segment trend: три шага периода справа от числа, подписи у крайних точек; без данных — разрыв; меньше двух точек — без тренда', async () => {
  const { trendNode } = await import('../site/js/blocks/metric-card.js');
  const { trendSteps, trendValues } = await import('../site/js/core/segment-trend.js');
  const period = { from: '2026-11-01', to: '2026-11-30' };
  const steps = trendSteps(period);
  assert.deepEqual(steps.map(({ label }) => label), ['сен', 'окт', 'ноя'], 'месяц — три месяца по времени слева направо');
  assert.deepEqual(trendSteps({ from: '2026-10-01', to: '2026-12-31' }).map(({ label }) => label), ['Q2', 'Q3', 'Q4']);
  assert.deepEqual(trendSteps({ from: '2026-11-03', to: '2026-11-13' }).map(({ label }) => label), ['26.10', '02.11', '09.11'], 'произвольный период — недели с понедельника');
  const rows = [...ratingsWithMarks([5, 4], { appeal_date: '2026-09-10' }), ...ratingsWithMarks([5], { appeal_date: '2026-11-04' })];
  const values = trendValues(rows, steps);
  assert.deepEqual(values, [4.5, null, 5], 'октябрь без оценок — разрыв');
  const trend = trendNode(values, steps, 'month');
  assert.ok(classes(trend).includes('metric__trend'));
  assert.match(trend.getAttribute('aria-label'), /по месяцам: сен 4,50, окт нет оценок, ноя 5,00/);
  assert.equal(trendNode([null, null, 5], steps, 'month'), null, 'одна точка — не тренд');

  let content = null;
  const block = { setHead() {}, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
  const select = ({ from }) => ({ rows: from ? rows : rows.filter(({ appeal_date: date }) => date >= period.from), previous: [] });
  vocSegment(0)(block, { analyst: true, segments: ['ММБ'], state: { filters: {} }, period, label: (key, code) => code, select, setState() {} });
  assert.ok(classes(content).includes('metric--with-trend'), 'тренд — своей зоной справа под бейджем');
  assert.deepEqual([...content.children].map((child) => classes(child).find((name) => name.startsWith('metric__'))), ['metric__pair', 'metric__caption', 'metric__trend'], 'число с дельтой и объём слева, тренд — отдельной колонкой');
  const css = (await import('node:fs')).readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  assert.match(css, /\.metric--with-trend > \.metric__trend\s*\{[^}]*grid-column:\s*2;[^}]*grid-row:\s*1 \/ 3/, 'тренд — от бейджа до строки объёма');
  assert.match(css, /\.metric--with-trend\s*\{[^}]*grid-template-columns:\s*max-content minmax\(0, 1fr\)/, 'число с дельтой — по своей ширине, тренду — остаток');
  assert.match(css, /\.metric--with-trend > \.metric__trend\s*\{[^}]*inline-size:\s*fit-content;[^}]*max-inline-size:\s*100%/, 'тренд не шире бейджа и не шире остатка');
  assert.match(css, /\.metric--with-trend > \.metric__trend\s*\{[^}]*min-inline-size:\s*min\(calc\(var\(--space-10\) \* 2\), 100%\)/, 'без бейджа плана тренд не схлопывается в ноль');
  const pairRule = css.match(/\.metric--with-trend > \.metric__pair\s*\{[^}]*\}/)[0];
  assert.doesNotMatch(pairRule, /flex-direction/, 'редизайн: дельта справа сверху от числа');
  assert.match(css, /@container \(width < 232px\)\s*\{\s*\.metric--with-trend > \.metric__pair\s*\{[^}]*flex-direction:\s*column/, 'в узкой карточке дельта — под числом: тренд не сжимается в штрих');
  assert.match(css, /@container \(width < 252px\)\s*\{\s*\.metric--with-trend:has\(\.metric__lead-row\) > \.metric__pair\s*\{[^}]*flex-direction:\s*column/, 'с «?» рядом с дельтой порог выше: тренд не сжимается');
  assert.doesNotMatch(css, /\.metric--big > \.metric__pair\s*\{[^}]*flex-direction:\s*column/, 'у большой карточки дельта справа сверху');
  assert.match(css, /\.metric--with-trend > \.metric__caption\s*\{[^}]*grid-column:\s*1 \/ -1/, '«N оценок» — во всю ширину у нижнего края');

  const full = trendNode([4.5, 4.7, 5], steps, 'month');
  const labels = full.querySelectorAll('.sparkline-labels__value').map((node) => node.textContent);
  assert.deepEqual(labels, ['4,50', '5,00'], 'значения — только у крайних точек');
  assert.deepEqual(full.querySelectorAll('.sparkline-labels__tick').map((node) => node.textContent), ['сен', '', 'ноя'], 'шаги — только у крайних точек');
  const rules = (await import('node:fs')).readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  assert.match(rules, /@container \(width < 56px\)\s*\{\s*\.metric__trend \.sparkline-labels__value--start\s*\{\s*display:\s*none/, 'в узкой зоне — последнее значение и шаги');
  assert.match(rules, /@container \(width < 28px\)\s*\{[^}]*sparkline-labels__plot[^}]*visibility:\s*hidden/, 'совсем узко — тренда нет');
});

test('segment trend: цвет — направление первой и последней точки, не план; без свечения, вертикали и пунктира, точки 3 px, как на всех графиках', async () => {
  const { trendNode } = await import('../site/js/blocks/metric-card.js');
  const { trendDirection, trendSteps } = await import('../site/js/core/segment-trend.js');
  assert.equal(trendDirection([4.9, 4.95, 4.8]), 'down', 'последняя ниже первой — вниз, даже если в середине рост');
  assert.equal(trendDirection([4.7, null, 4.8]), 'up');
  assert.equal(trendDirection([4.8, 4.6, 4.804]), 'flat', 'меньше 0,01 после округления — без изменений');
  assert.equal(trendDirection([null, 4.8, null]), null);
  const steps = trendSteps({ from: '2026-11-01', to: '2026-11-30' });
  const tone = (node) => classes(node.querySelector('.sparkline')).find((name) => name.startsWith('tone--'));
  assert.equal(tone(trendNode([4.9, 4.8, 4.7], steps, 'month', { direction: 'down' })), 'tone--negative');
  assert.equal(tone(trendNode([4.7, 4.8, 4.9], steps, 'month', { direction: 'up' })), 'tone--positive');
  assert.equal(tone(trendNode([4.8, 4.9, 4.8], steps, 'month', { direction: 'flat' })), 'tone--neutral');
  /* Редизайн пользователя: без свечения, пунктира плана и вертикали последней точки; точки 3 × 3 px */
  const trend = trendNode([4.7, 4.8, 4.9], steps, 'month', { direction: 'up' });
  assert.equal(trend.querySelector('.sparkline__line--glow'), null, 'без свечения линии');
  assert.ok(trend.querySelector('.sparkline__area'), 'заливка под линией остаётся');
  assert.equal(trend.querySelector('.sparkline__rule'), null, 'без вертикали последней точки');
  assert.equal(trend.querySelector('.sparkline__level'), null, 'без пунктира плана');
  assert.ok(classes(trend.querySelector('.sparkline-labels')).includes('sparkline-labels--dots-sm'));
  const sparkCss = (await import('node:fs')).readFileSync(new URL('../site/css/components/sparkline.css', import.meta.url), 'utf8');
  assert.match(sparkCss, /\.sparkline-labels--dots-sm \.sparkline__marker \{\s*width: var\(--sparkline-dot-sm\);\s*height: var\(--sparkline-dot-sm\);/);
  assert.match((await import('node:fs')).readFileSync(new URL('../site/css/tokens.css', import.meta.url), 'utf8'), /--sparkline-dot-sm:\s*var\(--chart-dot, 3px\);/);
});

test('segment trend: цвет — ниже плана красный, выше зелёный, в плане и без плана — направление; мало оценок — серый', async () => {
  const { trendTone } = await import('../site/js/blocks/metric-card.js');
  const many = ratingsWithMarks(Array(420).fill(4));
  assert.equal(trendTone(many, { status: 'below', direction: 'up' }), 'negative', 'ниже плана — красный, даже при росте');
  assert.equal(trendTone(many, { status: 'above', direction: 'down' }), 'positive', 'выше плана — зелёный, даже при спаде');
  assert.equal(trendTone(many, { status: 'in', direction: 'up' }), 'positive', 'в плане — по направлению: растёт — зелёный');
  assert.equal(trendTone(many, { status: 'in', direction: 'down' }), 'negative', 'в плане — падает — красный');
  assert.equal(trendTone(many, { direction: 'up' }), 'positive', 'без плана — направление');
  assert.equal(trendTone(many, { direction: 'flat' }), 'neutral');
  assert.equal(trendTone(many), 'neutral');
  assert.equal(trendTone(ratingsWithMarks(Array(12).fill(4)), { status: 'below' }), 'neutral', 'мало оценок — серый, как карточка без свечения');
});

test('segment trend: незаконченный месяц или квартал — последняя точка он сам, неполная', async () => {
  const { trendSteps, trendStep } = await import('../site/js/core/segment-trend.js');
  const { resolvePreset } = await import('../site/js/core/period.js');
  const november = resolvePreset('month', '2026-11-13');
  assert.equal(november.complete, false);
  assert.equal(trendStep(november), 'month');
  assert.deepEqual(trendSteps(november).map(({ label }) => label), ['сен', 'окт', 'ноя'], 'не недели и не три полных до него');
  assert.deepEqual(trendSteps(november).at(-1), { from: '2026-11-01', to: '2026-11-13', label: 'ноя', partial: true }, 'по дату выгрузки, помечена неполной');
  assert.equal(trendSteps(november)[1].partial, undefined, 'полные шаги без пометки');
  const quarter = trendSteps(resolvePreset('quarter', '2026-11-13'));
  assert.deepEqual(quarter.map(({ label }) => label), ['Q2', 'Q3', 'Q4']);
  assert.equal(quarter.at(-1).partial, true);
  const october = trendSteps(resolvePreset('month', '2026-10-31'));
  assert.deepEqual(october.map(({ label }) => label), ['авг', 'сен', 'окт'], 'законченный месяц — как был');
  assert.equal(october.at(-1).partial, undefined);
  assert.equal(trendStep({ from: '2026-11-01', to: '2026-11-13' }), 'week', 'произвольный диапазон с 1-го — недели, как были');
});

test('segment trend: неполная точка полая, её малая выборка — «!» у шага; подпись крайней точки не наезжает на линию', async () => {
  const { trendNode } = await import('../site/js/blocks/metric-card.js');
  const { trendSteps } = await import('../site/js/core/segment-trend.js');
  const { resolvePreset } = await import('../site/js/core/period.js');
  const steps = trendSteps(resolvePreset('month', '2026-11-13'));
  const trend = trendNode([4.9, 4.8, 4.7], steps, 'month', { lastSufficient: false });
  const markers = [...trend.querySelectorAll('.sparkline__marker')];
  assert.deepEqual(markers.map((node) => classes(node).includes('sparkline__marker--partial')), [false, false, true], 'полая — только неполная последняя');
  const endTick = trend.querySelector('.sparkline-labels__tick--end');
  assert.ok([...endTick.children].some((node) => node.attributes?.class?.includes('metric__trend-warning')), '«!» у подписи шага неполной точки');
  assert.match(trend.getAttribute('aria-label'), /ноя \(неполный, мало оценок\) 4,70/);
  assert.equal(trendNode([4.9, 4.8, 4.7], steps, 'month').querySelector('.metric__trend-warning'), null, 'достаточная выборка — без «!»');
  const full = trendSteps(resolvePreset('month', '2026-10-31'));
  assert.equal(trendNode([4.9, 4.8, 4.7], full, 'month', { lastSufficient: false }).querySelector('.metric__trend-warning'), null,
    'законченный шаг — «!» уже у «N оценок» карточки');
  assert.equal(trendNode([4.9, 4.8, 4.7], full, 'month').querySelector('.sparkline__marker--partial'), null);
  /* Линия к последней точке приходит сверху — её подпись под точкой; первая точка выше соседа — над ней */
  const values = [...trend.querySelectorAll('.sparkline-labels__value')];
  assert.deepEqual(values.map((node) => classes(node).includes('sparkline-labels__value--below')), [false, true]);
  const rising = [...trendNode([4.7, 4.8, 4.9], steps, 'month').querySelectorAll('.sparkline-labels__value')];
  assert.deepEqual(rising.map((node) => classes(node).includes('sparkline-labels__value--below')), [true, false], 'рост: линия уходит вверх от первой точки — её подпись снизу');
});

test('segment trend: зона по ширине бейджа плана — невидимая копия бейджа в колонке тренда; без плана копии нет', async () => {
  const period = { from: '2026-11-01', to: '2026-11-30' };
  const rows = [...ratingsWithMarks([5, 4], { appeal_date: '2026-09-10' }), ...ratingsWithMarks([5, 5], { appeal_date: '2026-11-04' })];
  const render = (reference) => {
    let content = null;
    const block = { setHead() {}, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
    const select = ({ from }) => ({ rows: from ? rows : rows.filter(({ appeal_date: date }) => date >= period.from), previous: [] });
    vocSegment(0)(block, { analyst: true, segments: ['ММБ'], state: { channel: 'АБМ', filters: {} }, period, reference, label: (key, code) => code, select, setState() {} });
    return content.querySelector('.metric__trend');
  };
  const plan = { channel: 'АБМ', segment: null, period_from: '2026-11-01', period_to: '2026-11-30', min: 4, max: 4.5 };
  const sizer = render({ plan: [plan] }).querySelector('.metric__trend-sizer');
  assert.ok(sizer, 'копия бейджа задаёт ширину зоны');
  assert.equal(sizer.getAttribute('aria-hidden'), 'true', 'копия не озвучивается');
  assert.match(sizer.textContent, /Выше плана/, 'та же надпись, что у бейджа в шапке — та же ширина');
  assert.equal(render(null).querySelector('.metric__trend-sizer'), null, 'без плана бейджа нет — зона по запасной ширине');
});

test('segment trend: «Для продакта» тренда нет — число, дельта и «N оценок» по макету аналитика; «Для аналитика» тренд есть', () => {
  const period = { from: '2026-11-01', to: '2026-11-30' };
  const rows = [...ratingsWithMarks([5, 4], { appeal_date: '2026-09-10' }), ...ratingsWithMarks([5, 5], { appeal_date: '2026-11-04' })];
  const render = (analyst) => {
    let content = null;
    const block = { setHead() {}, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
    const select = ({ from }) => ({ rows: from ? rows : rows.filter(({ appeal_date: date }) => date >= period.from), previous: [] });
    vocSegment(0)(block, { analyst, segments: ['ММБ'], state: { channel: 'АБМ', filters: {} }, period, reference: null, label: (key, code) => code, select, setState() {} });
    return content;
  };
  const product = render(false);
  assert.equal(product.querySelector('.metric__trend'), null, 'на странице продакта мини-тренда нет');
  assert.ok(!classes(product).includes('metric--with-trend'), 'без зоны тренда справа');
  assert.ok(product.querySelector('.metric__pair'), 'число с дельтой на месте');
  assert.match(readableText(product), /оцен/, '«N оценок» на месте');
  const analyst = render(true);
  assert.ok(analyst.querySelector('.metric__trend'), 'у аналитика мини-тренд остаётся');
  assert.ok(classes(analyst).includes('metric--with-trend'));
});

test('segment trend: общая шкала сегментов — по достаточным выборкам, размах не меньше 0,10, мало-выборочный прижат к краю', async () => {
  const { sharedTrendDomain, clampToDomain, MIN_TREND_SPAN } = await import('../site/js/core/segment-trend.js');
  const domain = sharedTrendDomain([
    { values: [4.67, 4.69, 4.71], sufficient: true },
    { values: [4.6, 4.75, 4.8], sufficient: true },
    { values: [4.56, 4.86, 4.7], sufficient: false },
  ]);
  assert.deepEqual(domain, { min: 4.6, max: 4.8 }, 'КИБ с малой выборкой не растягивает шкалу');
  assert.equal(MIN_TREND_SPAN, 0.1);
  const flat = sharedTrendDomain([{ values: [4.70, 4.71], sufficient: true }]);
  assert.ok(Math.abs(flat.max - flat.min - 0.1) < 1e-9 && Math.abs((flat.max + flat.min) / 2 - 4.705) < 1e-9, '0,01 — не обвал: размах 0,10 вокруг центра');
  assert.deepEqual(sharedTrendDomain([{ values: [4.5, 4.9], sufficient: false }]), { min: 4.5, max: 4.9 }, 'достаточных нет — по всем');
  assert.equal(sharedTrendDomain([{ values: [null, null], sufficient: true }]), null);
  assert.deepEqual(clampToDomain([4.56, null, 4.86], domain), [4.6, null, 4.8], 'точки за краем прижаты, разрыв остаётся');

  const { trendNode } = await import('../site/js/blocks/metric-card.js');
  const { trendSteps } = await import('../site/js/core/segment-trend.js');
  const steps = trendSteps({ from: '2026-11-01', to: '2026-11-30' });
  const trend = trendNode([4.56, 4.7, 4.86], steps, 'month', { domain });
  assert.deepEqual(trend.querySelectorAll('.sparkline-labels__value').map((node) => node.textContent), ['4,56', '4,86'], 'подписи — настоящие значения, не прижатые');
});

test('segment trend: карточки рисуют тренд на общей шкале — плоский ММБ не растянут на всю высоту рядом с крутым СБ', async () => {
  const period = { from: '2026-11-01', to: '2026-11-30' };
  const marks = { 'ММБ': [[5, 4], [5, 4], [5, 4, 4]], 'СБ': [[5, 5, 5], [4, 4], [3, 3, 3]] };
  const months = ['2026-09-10', '2026-10-10', '2026-11-10'];
  const all = Object.entries(marks).flatMap(([segment, byMonth]) => byMonth.flatMap((list, i) => ratingsWithMarks(list.flatMap((m) => Array(200).fill(m)), { segment, appeal_date: months[i] })));
  const select = ({ filters, from }) => {
    const rows = all.filter(({ segment }) => segment === filters.segment[0]);
    return { rows: from ? rows : rows.filter(({ appeal_date: date }) => date >= period.from), previous: [] };
  };
  const ys = (index) => {
    let content = null;
    const block = { setHead() {}, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
    vocSegment(index)({ ...block }, { analyst: true, segments: ['ММБ', 'СБ'], state: { channel: 'АБМ', filters: {} }, period, label: (key, code) => code, select, setState() {} });
    return content.querySelectorAll('.sparkline__marker').map((node) => parseFloat(node.style.getPropertyValue('--y')));
  };
  const flat = ys(0);
  const steep = ys(1);
  assert.equal(flat.length, 3);
  assert.ok(Math.max(...flat) - Math.min(...flat) < 25, 'ММБ (4,50 → 4,33) на общей шкале с СБ (5,00 → 3,00) — почти плоский');
  assert.ok(Math.max(...steep) - Math.min(...steep) > 95, 'СБ — во всю высоту');
});

test('сегмент — одна область нажатия на всю карточку: слой кнопки поверх шапки и бейджа, одна кнопка, кольцо фокуса по карточке', async () => {
  const css = (await import('node:fs')).readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  assert.match(css, /\.card--metric-segment:has\(\.metric__toggle\)\s*\{\s*position:\s*relative/, 'слой кнопки привязан к карточке');
  assert.match(css, /\.metric__toggle::after\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0/, 'слой на всю карточку — заголовок и бейдж нажимаются');
  assert.match(css, /\.metric__toggle \.metric__warning,\s*\.metric__toggle \.metric__forecast,\s*\.metric__toggle \.metric__trend\s*\{[^}]*z-index:\s*1/, 'подсказки — над слоем');
  assert.match(css, /\.metric__toggle:focus-visible::after\s*\{[^}]*box-shadow:\s*0 0 0 var\(--focus-ring\)/, 'кольцо фокуса — по карточке');
  let content = null;
  const block = { setHead() {}, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
  vocSegment(0)(block, { segments: ['ММБ'], state: { filters: {} }, period: { from: '2026-05-01', to: '2026-05-31' }, label: (key, code) => code,
    select: () => ({ rows: ratingsWithMarks([5, 4]), previous: [] }), setState() {} });
  assert.equal(content.tagName.toLowerCase(), 'button', 'одна кнопка — один фокус, Enter и Space');
});

test('бейдж плана под слоем нажатия: подсказка «Сильно ниже плана» открывается наведением сквозь слой, нажатие — у кнопки', async () => {
  const { badgeNode, hoverThrough } = await import('../site/js/blocks/metric-card.js');
  const strong = badgeNode(3, { min: 4, max: 4.5 });
  assert.equal(strong.getAttribute('aria-label'), 'Сильно ниже плана');
  assert.match(strong.getAttribute('aria-description') ?? '', /Сильно ниже плана/, 'своя подсказка вместо title');
  globalThis.PointerEvent ??= class extends Event {};
  const handlers = {};
  const layer = { addEventListener: (type, handler) => { handlers[type] = handler; } };
  const events = [];
  const target = { getBoundingClientRect: () => ({ left: 100, right: 200, top: 10, bottom: 34 }), dispatchEvent: (event) => events.push(event.type) };
  hoverThrough(layer, target);
  handlers.pointermove({ clientX: 50, clientY: 20 });
  handlers.pointermove({ clientX: 150, clientY: 20 });
  handlers.pointermove({ clientX: 160, clientY: 22 });
  handlers.pointermove({ clientX: 150, clientY: 80 });
  handlers.pointermove({ clientX: 150, clientY: 20 });
  handlers.pointerleave();
  assert.deepEqual(events, ['pointerenter', 'pointerleave', 'pointerenter', 'pointerleave'], 'вход и выход — по одному разу на пересечение области бейджа');
  hoverThrough(layer, null);
});

test('бейдж плана — приём плиток тепловой карты: сила по отклонению; «В плане» — нейтральный, без свечения (редизайн)', async () => {
  const { badgeNode } = await import('../site/js/blocks/metric-card.js');
  const plan = { min: 4.8, max: 4.9 };
  const strength = (value) => { const node = badgeNode(value, plan); return [classes(node).find((name) => name.startsWith('tone--')), classes(node).includes('badge--heat'), parseFloat(node.style.getPropertyValue('--badge-strength'))]; };
  assert.deepEqual(strength(4.85), ['tone--quiet', false, NaN], 'в плане — нейтральный бейдж цветом второстепенного текста');
  assert.deepEqual(strength(4.95), ['tone--positive', true, 75], 'выше плана — сильнее');
  assert.deepEqual(strength(5.1), ['tone--positive', true, 100], 'сильно выше — в полную силу');
  assert.deepEqual(strength(4.75), ['tone--negative', true, 75]);
  assert.deepEqual(strength(4.6), ['tone--negative', true, 100]);
  const css = (await import('node:fs')).readFileSync(new URL('../site/css/components/indicators.css', import.meta.url), 'utf8');
  assert.match(css, /\.badge--heat\s*\{[^}]*--pill-rx:\s*calc\(267% - 1\.89 \* var\(--badge-strength, 0%\)\)/, 'та же формула радиуса, что у плитки тепловой карты');
  assert.ok(css.search(/^\.badge\.badge--heat\s*\{\s*--pill-edge:\s*var\(--badge-heat-edge\)/m) > css.search(/^\.badge\s*\{/m), 'край отклонения — токеном, правило ниже .badge');
  assert.match(css, /\.badge\.badge--heat\s*\{[^}]*var\(--badge-heat-center\)[^}]*var\(--badge-heat-mid\)[^}]*var\(--badge-heat-edge\)[^}]*color:\s*var\(--badge-heat-ink, var\(--tone-ink, var\(--tone\)\)\);/, 'заливка и цвет текста — токенами темы');
  assert.match(css, /\.badge--plan\s*\{\s*font:\s*var\(--type-caption-bold\);\s*letter-spacing:\s*var\(--tracking-caption-bold\);/, 'все бейджи плана — одна роль 12 px SemiBold');
  assert.ok([4.85, 4.95, 4.75, 4.6].every((value) => classes(badgeNode(value, plan)).includes('badge--plan')), '«В плане», «Выше», «Ниже», «Сильно ниже» — одним классом');
  const tokens = (await import('node:fs')).readFileSync(new URL('../site/css/tokens.css', import.meta.url), 'utf8');
  const light = tokens.slice(tokens.indexOf(":root[data-theme='light']"));
  assert.match(tokens.slice(0, tokens.indexOf(":root[data-theme='light']")), /--badge-heat-edge:\s*80%;/, 'тёмная — край 80 % тона, по макету');
  assert.match(light, /--badge-heat-center:\s*80%;[\s\S]*--badge-heat-mid:\s*44%;[\s\S]*--badge-heat-edge:\s*9%;[\s\S]*--badge-heat-rx:\s*73%;[\s\S]*--badge-heat-ry:\s*152%;/, 'светлая — плашка по макету: 80 → 9 %, эллипс 73 × 152 %');
  assert.match(tokens.slice(0, tokens.indexOf(":root[data-theme='light']")), /--badge-heat-rx:\s*62%;\s*--badge-heat-ry:\s*104%;[\s\S]*?--badge-heat-at:\s*50% 64%;/, 'тёмная — форма свечения по макету 5362:3962');
  assert.match(css, /radial-gradient\(ellipse var\(--badge-heat-rx\) var\(--badge-heat-ry\) at var\(--badge-heat-at\)/);
  const metrics = (await import('node:fs')).readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  assert.match(metrics, /data-plan-glow\]:not\(:has\(\.state\)\)::after \{[^}]*background: radial-gradient\(var\(--plan-rim-shape\), color-mix\(in srgb, var\(--plan-tone\) var\(--plan-glow-rim\), transparent\), transparent\);/, 'кромка статуса гаснет от угла (макет 5362:3956)');
  assert.match(light, /--plan-glow-rim-shape:\s*ellipse 66% 87% at 100% 0;/, 'светлая — форма кромки по макету 5366:8464');
});

test('VOC ролей: общая шкала плиток включает коридор плана — при шаге «Месяцы» точки все выше плана, а план виден', async () => {
  const { sharedTrendDomain, domainWithBand } = await import('../site/js/core/segment-trend.js');
  const months = sharedTrendDomain([{ values: [4.84, 4.9, 4.96], sufficient: true }]);
  const plan = { min: 4.6, max: 4.8 };
  assert.ok(months.min > plan.max, 'без расширения коридор целиком ниже шкалы');
  assert.deepEqual(domainWithBand(months, plan), { min: 4.6, max: 4.96 }, 'шкала растянута до низа плана');
  assert.deepEqual(domainWithBand({ min: 4.5, max: 4.95 }, plan), { min: 4.5, max: 4.95 }, 'план внутри — шкала прежняя');
  assert.deepEqual(domainWithBand(months, null), months, 'без плана — прежняя шкала');
  assert.equal(domainWithBand(null, plan), null, 'нет точек — шкалу выбирает sparkline');
  const source = await import('node:fs').then((fs) => fs.readFileSync(new URL('../site/js/blocks/digest.js', import.meta.url), 'utf8'));
  assert.match(source, /return domainWithBand\(domain, data\.plan\)/, 'плитки ролей расширяют шкалу до плана');
  assert.doesNotMatch(source, /bandWithin/, 'коридор больше не срезается шкалой');
});

test('Карточка канала: сегмент без плитки («Без сегмента») сужает её, сегмент с плиткой — нет (J-95)', async () => {
  const { channelView, titleOf } = await import('../site/js/blocks/voc-channel.js');
  const slice = [{ id: 'срез' }];
  const previousSlice = [];
  const select = ({ filters }) => ({ rows: [{ id: 'канал' }], previous: [], filters });
  const view = (segment) => channelView({ slice, previousSlice, select, state: { channel: 'АБМ', filters: { segment } } });

  const tile = view(['ММБ']);
  assert.deepEqual(tile.rows, [{ id: 'канал' }], 'ММБ видна в своей плитке — карточка канала считает весь канал');
  assert.ok(!tile.state.filters.segment?.length, 'фильтр сегмента снят');

  const none = view(['Без сегмента']);
  assert.equal(none.rows, slice, '«Без сегмента» без плитки — карточка канала считает выбранный срез');
  const dimensions = [{ key: 'segment' }];
  assert.equal(titleOf(none.state, dimensions, (_key, code) => code).text, 'VOC АБМ, Без сегмента', 'заголовок называет срез');
  assert.equal(view(['ММБ', 'СБ']).rows, slice, 'два сегмента — срез фильтра, как раньше');
});
