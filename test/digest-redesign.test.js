/* Дайджест по редизайну недели 16–22.11: общие токены коридора, нейтральная точка «В плане»; ДКО — заливка и у урона, и у доли (правка 17.11) */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './fake-dom.js';

installFakeDocument();
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const DIGEST_CSS = read('site/css/blocks/digest.css');
const DIGEST_JS = read('site/js/blocks/digest.js');

test('точка плана дайджеста: в коридоре — нейтральная, выше и ниже — тоном', async () => {
  const { planDotNode } = await import('../site/js/blocks/metric-card.js');
  const plan = { min: 4.8, max: 4.9 };
  const tone = (value) => planDotNode(value, plan).getAttribute('class').match(/tone--(\w+)/)[1];
  assert.deepEqual([tone(4.85), tone(4.95), tone(4.7)], ['quiet', 'positive', 'negative']);
});

test('коридор линий — общие токены: стопы 0 · 30 % · 75 % · 100 %, прозрачный край без серого', async () => {
  const { sparkline } = await import('../site/js/components/sparkline.js');
  const svg = sparkline([4.8, 4.85, 4.9], { tone: 'neutral', band: { min: 4.8, max: 4.9 } });
  const stops = [];
  const walk = (node) => { if (String(node.getAttribute?.('class') ?? '').includes('sparkline__band-stop')) stops.push(node); [...(node.children ?? [])].forEach(walk); };
  walk(svg);
  assert.deepEqual(stops.map((stop) => stop.getAttribute('offset')), ['0', '0.3', '0.75', '1']);
  const css = read('site/css/components/sparkline.css');
  assert.match(css, /\.sparkline__band-stop--mid\s*\{\s*stop-color: var\(--color-plan-band-mid\);/);
  assert.match(css, /\.sparkline__band-stop--high\s*\{\s*stop-color: var\(--color-plan-band-high\);/);
  assert.equal(stops[2].getAttribute('class'), 'sparkline__band-stop sparkline__band-stop--high');
  assert.match(css, /\.sparkline__band-stop--clear\s*\{\s*stop-color: var\(--color-plan-band-mid\);\s*stop-opacity: 0;/);
  assert.doesNotMatch(DIGEST_CSS, /plan-band|band-stop/, 'у дайджеста своих цветов коридора нет');
});

test('ДКО: урон и доля — по шкале тепловой карты, полосы триггеров тоном, мелкие числа — ink', () => {
  assert.match(DIGEST_JS, /heatPill\(text\(value\), value === null \? null : scale\(category\.shares\[index\]\)\)/, 'доля и урон — по одной шкале, от доли негатива');
  assert.doesNotMatch(DIGEST_JS, /damage \? scale\(/, 'доля не выключена из шкалы');
  assert.doesNotMatch(DIGEST_CSS, /heatmap-cell--(muted|empty)/, 'слабые и пустые — общая серая плитка, своего вида у дайджеста нет');
  assert.match(DIGEST_CSS, /\.digest-hbars__row--up \{\s*--bar-base: var\(--contribution-up-base\);\s*--bar-tip: var\(--contribution-up-tip\);/, 'вклад вверх — зелёной полосой (правка 17.11)');
  assert.match(DIGEST_CSS, /\.digest-hbars__row--down \{\s*--bar-base: var\(--contribution-down-base\);\s*--bar-tip: var\(--contribution-down-tip\);/, 'вклад вниз — красной');
  assert.doesNotMatch(DIGEST_CSS, /color: var\(--color-(positive|negative)\);/, 'текст дайджеста — ink тона, не заливочный цвет');
  assert.doesNotMatch(DIGEST_JS, /legendItem\('План'/, 'план подписан числами под VOC, в легенде — только линии (правка 14.12)');
});

test('дельта VOC у крупных чисел — сильная, как у карточек шапки', () => {
  assert.match(DIGEST_JS, /leadNode\(digest\.voc\.delta, \{ large: true, strong: true \}\)/);
  assert.match(DIGEST_JS, /leadNode\(segment\.delta, \{ strong: true \}\)/);
});

test('линии дайджеста без свечения и пунктиров, точки 3 px', async () => {
  const { sparkline } = await import('../site/js/components/sparkline.js');
  const node = sparkline([4.7, 4.85, 4.95], { tone: 'neutral', wide: true, glow: true, band: { min: 4.8, max: 4.9 }, label: String });
  const classes = [];
  const walk = (item) => { classes.push(String(item.getAttribute?.('class') ?? '')); [...(item.children ?? [])].forEach(walk); };
  walk(node);
  assert.ok(classes.some((name) => name.includes('sparkline__line--zones')), 'positive control: линия зон нарисована');
  assert.ok(!classes.some((name) => name.includes('sparkline__line--glow')), 'свечения нет');
  const css = read('site/css/components/sparkline.css');
  assert.match(css, /\.sparkline-labels--glow \.sparkline__marker \{[^}]*width: var\(--chart-dot, calc\(var\(--space-1\) \* 0\.75\)\);/);
  assert.doesNotMatch(DIGEST_CSS, /\bdashed\b/, 'в карточках дайджеста нет пунктиров');
});

test('шапка дайджеста: месяц не повторяется в заголовке, контролы — своей строкой под названием, итог — ниже них (правка 15.12)', () => {
  assert.match(DIGEST_JS, /block\.setTitle\('VOC-дайджест'\);/, 'месяц выбран в контроле над заголовком');
  assert.doesNotMatch(DIGEST_JS, /`VOC-дайджест · \$\{monthTitle/, 'нет повтора месяца');
  assert.match(DIGEST_CSS, /> #header \{\s*grid-area: 2 \/ 1;/, 'фильтры — вторая строка страницы');
  assert.match(DIGEST_CSS, /\.page > \.digest \{\s*grid-area: 3 \/ 1;/, 'дайджест — под ними: легенда линии не поднимается выше фильтров');
  assert.doesNotMatch(DIGEST_CSS, /\.digest-summary__voc \{\s*padding-block-start:/, 'VOC не держит место под фильтры');
});

test('итог дайджеста на сетке колонок страницы: линия полугода — над карточкой ДКО (правка 17.11)', () => {
  const columns = (rule) => DIGEST_CSS.match(new RegExp(`${rule} \\{[^}]*grid-template-columns: ([^;]+);`))[1];
  assert.equal(columns('\\.digest'), columns('\\.digest-summary'), 'те же доли колонок, что у сегментов, ДКО и триггеров');
  assert.match(DIGEST_CSS, /\.digest \{[^}]*gap: var\(--gap-section\);/);
  assert.match(DIGEST_CSS, /\.digest-summary \{[^}]*gap: var\(--gap-section\);/, 'зазор колонок — как у страницы');
  assert.match(DIGEST_CSS, /\.digest-summary__count,\n\.digest-summary > \.digest-trend \{\s*padding-inline: var\(--card-padding\);/, 'линия и оценки — на линии содержимого карточек под ними');
});

test('дайджест на одном экране: страница — по высоте окна (правка 14.12)', () => {
  assert.match(DIGEST_CSS, /min-height: calc\(100dvh - /, 'окно ниже содержимого прокручивается, ничего не обрезается');
  assert.match(DIGEST_CSS, /\.digest-segment__numbers > :first-child \{\s*margin-block: auto 0;/, 'VOC сегмента — внизу карточки, рядом с оценками');
  assert.match(DIGEST_CSS, /\.digest-spread__star \{\s*flex: none;/, 'звёзды всех оценок — одного размера');
});

test('категории дайджеста: у каждого месяца плитка — от 2 % красной, меньше и пустые — серой, прочерк читается', async () => {
  const { createBlock } = await import('../site/js/shell/block.js');
  const { renderDigestDko } = await import('../site/js/blocks/digest.js');
  const fact = (date, mark, name) => ({ channel: 'АБМ', segment: 'MMB', mark, appeal_date: date, dko_category: name, category_group: 'Группа', has_feedback: true });
  const channelRows = [
    ...Array.from({ length: 12 }, () => fact('2026-05-05', 1, 'Сильная')), ...Array.from({ length: 4 }, () => fact('2026-04-05', 1, 'Сильная')),
    fact('2026-04-06', 4, 'Слабая'), fact('2026-05-06', 4, 'Слабая'), fact('2026-05-07', 1, 'Средняя'),
  ];
  const block = createBlock({ title: 'ДКО' });
  renderDigestDko(block, { channelRows, state: { channel: 'АБМ' }, period: { to: '2026-05-31' }, reference: null });
  const rows = [...[...block.element.querySelector('.digest-table').children].at(-1).children];
  const pills = (name) => [...rows.find((row) => row.textContent.startsWith(name)).querySelectorAll('.digest-pill')];
  const weak = pills('Слабая');
  assert.equal(weak.length, 3, 'плитка — и у пустого марта');
  assert.ok(weak[0].classList.contains('heatmap-cell--empty'));
  assert.equal(weak[0].querySelector('.value-empty').getAttribute('aria-label'), 'нет данных', 'прочерк назван словами');
  assert.ok(weak[2].classList.contains('heatmap-cell--muted') && !weak[2].classList.contains('heatmap-cell--bad'), 'меньше 2 % — серая, без красной рамки');
  assert.ok(weak[1].classList.contains('heatmap-cell--bad'), '5,9 % в апреле — уже подкрашена');
  assert.ok(pills('Сильная').some((node) => node.classList.contains('heatmap-cell--bad')), 'positive control: сильная — красная');
});

test('сегмент дайджеста ведёт на «Главную» с тем же каналом, месяцем и сегментом, чужие фильтры и месяц снимает', async () => {
  const { createBlock } = await import('../site/js/shell/block.js');
  const { digestSegment } = await import('../site/js/blocks/digest.js');
  const saved = globalThis.location;
  globalThis.location = { search: `?${new URLSearchParams({ page: 'digest', channel: 'НИБ', month: '2026-04', os: 'iOS', from: '2026-05-01', to: '2026-05-31', step: 'month', 'problems-step': 'month' })}` };
  const fact = (date) => ({ channel: 'НИБ', segment: 'ММБ', mark: 5, appeal_date: date });
  const calls = [];
  const block = createBlock({ title: 'Сегмент' });
  try {
    digestSegment(0)(block, { channelRows: [fact('2026-04-05'), fact('2026-05-31')], state: { channel: 'НИБ', month: '2026-04' }, period: { to: '2026-05-31' }, reference: null, navigate: (...args) => calls.push(args) });
  } finally {
    globalThis.location = saved;
  }
  const link = block.element.querySelector('.digest-segment__link');
  const params = new URLSearchParams(link.href.split('?')[1]);
  assert.deepEqual([params.get('page'), params.get('channel'), params.get('segment'), params.get('from'), params.get('to'), params.get('cashback'), params.get('os'), params.get('step'), params.get('problems-step')],
    [null, 'НИБ', 'ММБ', '2026-04-01', '2026-04-30', '0', null, null, null]);
  link.dispatch('click', { button: 0 });
  assert.equal(calls[0][0], 'roles');
  assert.deepEqual(calls[0][1].filters, { segment: ['ММБ'] });
});
