/* Блок «Сдвиг за квартал» по разрезам — docs/blocks-trigger-drift.md */

import { EMPTY } from '../shell/block.js';
import { element, svgNode } from '../ui/dom.js';
import { formatCount, formatDateRange, formatRatings, formatSigned, formatVoc, plural } from '../core/format.js';
import {
  COMMON_NONE, DOWN, DRIFT_MIN_WEEK_RATINGS, DRIFT_WEEKS, DRIFT_Z, FEW, FLAT, HIGH_DOWN, HIGH_UP, LOW_DOWN, LOW_UP, PRODUCT_CUT, ROLE_CUT,
  TRIGGER_CUT, UP, VERSION_DRIFT_CUT, clampToExtent, driftCuts, driftExtent, driftGroups, triggerDrift,
} from '../core/trigger-drift.js';
import { earliestDate } from '../core/dates.js';
import { chartTooltip, showChartTooltip } from '../components/chart-tooltip.js';
import { emptyValue } from '../components/empty-value.js';
import { legendItem, legendList } from '../components/legend.js';
import { selectionChip } from '../components/focus-chip.js';
import { hasFilters } from '../state/event-analysis.js';
import { observeStage } from '../components/stage-observer.js';
import { segmented } from '../components/segmented.js';
import { statusPanel } from '../components/status-panel.js';

const SHIFT_GROUPS = {
  [LOW_DOWN]: 'Ниже канала и ухудшается',
  [HIGH_DOWN]: 'Выше канала, но ухудшается',
  [LOW_UP]: 'Ниже канала, но улучшается',
  [HIGH_UP]: 'Выше канала и улучшается',
};
/* Версия сравнивается с младшей версией, а не со своим прошлым: «ухудшается» про неё неверно */
const VERSION_GROUPS = {
  [LOW_DOWN]: 'Ниже канала и хуже прошлой версии',
  [HIGH_DOWN]: 'Выше канала, но хуже прошлой версии',
  [LOW_UP]: 'Ниже канала, но лучше прошлой версии',
  [HIGH_UP]: 'Выше канала и лучше прошлой версии',
};
const SHIFT_LEGEND = { down: 'Ухудшается', up: 'Улучшается' };

/*
  Слова разреза: таб, заголовок, формы числа, подпись чипа и фразы пояснения, сноски и пустых состояний.
  `dimension` — измерение подписей `label`; у версий подпись — сам ключ «ОС номер»
*/
const CUT_WORDS = {
  [TRIGGER_CUT]: {
    tab: 'Триггеры', genitive: 'триггеров', forms: ['триггер', 'триггера', 'триггеров'], caption: 'Триггер', dimension: 'trigger',
    lead: 'Где каждый триггер относительно остального канала и куда его сдвинуло за квартал.', self: 'с самим триггером',
    alone: 'Портрет сравнивает триггер с остальным каналом, а в срезе почти все оценки — у одних и тех же триггеров. Снимите фильтр по триггеру.',
  },
  [PRODUCT_CUT]: {
    tab: 'Продукты', genitive: 'продуктов', forms: ['продукт', 'продукта', 'продуктов'], caption: 'Продукт', dimension: 'product',
    lead: 'Где каждый продукт относительно остального канала и куда его сдвинуло за квартал.', self: 'с самим продуктом',
    alone: 'Портрет сравнивает продукт с остальным каналом, а в срезе почти все оценки — у одних и тех же продуктов. Снимите фильтр по продукту или триггеру.',
  },
  [ROLE_CUT]: {
    tab: 'Роли', genitive: 'ролей', forms: ['роль', 'роли', 'ролей'], caption: 'Роль', dimension: 'role',
    lead: 'Где каждая роль относительно остального канала и куда её сдвинуло за квартал.', self: 'с самой ролью',
    alone: 'Портрет сравнивает роль с остальным каналом, а в срезе почти все оценки — у одной роли. Снимите фильтр по роли.',
  },
  [VERSION_DRIFT_CUT]: {
    tab: 'Версии', fullTab: 'Версии приложения', genitive: 'версий', forms: ['версия', 'версии', 'версий'], caption: 'Версия', dimension: null,
    lead: 'Где каждая версия приложения относительно остального канала и чем она отличается от прошлой версии той же ОС.',
    alone: 'Портрет сравнивает версию с остальным каналом, а в срезе почти все оценки — у одной версии.',
    groups: VERSION_GROUPS,
    legend: { down: 'Хуже прошлой версии', up: 'Лучше прошлой версии' },
  },
};
const wordsOf = (cut) => ({ groups: SHIFT_GROUPS, legend: SHIFT_LEGEND, ...CUT_WORDS[cut] });

/* Разрез — память страницы, как у антидрайверов: в URL не пишется, недоступный возвращается к первому */
let selectedCut = TRIGGER_CUT;
/* Углы поля — те же группы разреза: где точка, там и её смысл */
const CORNERS = [
  { group: LOW_UP, x: 'start', y: 'top' },
  { group: HIGH_UP, x: 'end', y: 'top' },
  { group: LOW_DOWN, x: 'start', y: 'bottom' },
  { group: HIGH_DOWN, x: 'end', y: 'bottom' },
];
const TONES = { [DOWN]: 'negative', [UP]: 'positive', [FLAT]: 'neutral', [FEW]: 'neutral' };
const PAD = { left: 48, right: 12, top: 12, bottom: 32 };
const TICKS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1];
const MAX_TICKS = 6;
const LABEL_CHAR_WIDTH = 6.4;
const LABEL_HEIGHT = 14;
const LABEL_GAP = 4;

/* Выбор переживает перерисовку, пока элемент того же разреза есть на портрете */
const views = new WeakMap();
function viewOf(block, drift) {
  const view = views.get(block) ?? { code: null, cut: drift.cut };
  if (view.cut !== drift.cut || !drift.items.some(({ code }) => code === view.code)) view.code = null;
  view.cut = drift.cut;
  views.set(block, view);
  return view;
}

/* «+0,00» читается как рост: значение, которое округляется к нулю, — без знака */
const signed = (value) => formatSigned(Math.round(value * 100) / 100 || 0, 2);
const round = (value) => Math.round(value * 10) / 10;
const pathThrough = (points) => points.map(({ x, y }, index) => `${index ? 'L' : 'M'}${round(x)} ${round(y)}`).join('');

/* Треугольник острием по направлению сдвига, круг — без сдвига: читается без цвета */
function markerPath(verdict, r) {
  if (verdict === DOWN) return `M${-r} ${-r * 0.6}L${r} ${-r * 0.6}L0 ${r}Z`;
  if (verdict === UP) return `M${-r} ${r * 0.6}L${r} ${r * 0.6}L0 ${-r}Z`;
  const small = r * 0.7;
  return `M${-small} 0A${small} ${small} 0 1 1 ${small} 0A${small} ${small} 0 1 1 ${-small} 0Z`;
}

function tickStep(span) {
  return TICKS.find((step) => (2 * span) / step <= MAX_TICKS) ?? TICKS.at(-1);
}

function tooltipOf(item, name, nameOf) {
  const shift = item.against
    ? `К ${nameOf(item.against)} ${signed(item.change)}, на портрете ${signed(item.y)}`
    : `Сдвиг за квартал ${signed(item.y)}`;
  return [
    element('strong', null, name),
    element('span', null, `VOC ${formatVoc(item.voc)} · к остальному каналу ${signed(item.x)}`),
    element('span', null, item.verdict === FEW ? 'Мало оценок для сдвига' : `${shift} · обычный разброс до ±${formatVoc(DRIFT_Z * item.se)}`),
    element('span', null, formatRatings(item.count)),
  ];
}

function portrait({ drift, view, nameOf, onPick, words }) {
  const stage = element('div', 'trigger-drift__stage');
  stage.tabIndex = 0;
  stage.setAttribute('role', 'group');
  stage.setAttribute('aria-label', `Портрет ${words.genitive}. Escape снимает выбор; те же ${words.tab.toLowerCase()} — в списке рядом`);
  const svg = svgNode('svg', 'trigger-drift__svg', { 'aria-hidden': 'true', focusable: 'false' });
  const tip = chartTooltip();
  stage.append(svg, tip);
  const extent = driftExtent(drift);
  const maxCount = Math.max(...drift.items.map(({ count }) => count));
  let size = null;

  function draw() {
    if (!size) return;
    svg.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
    const right = size.width - PAD.right;
    const bottom = size.height - PAD.bottom;
    const sx = (x) => PAD.left + ((clampToExtent(x, extent.x) + extent.x) / (2 * extent.x)) * (right - PAD.left);
    const sy = (y) => PAD.top + ((extent.y - clampToExtent(y, extent.y)) / (2 * extent.y)) * (bottom - PAD.top);
    const grid = svgNode('g', 'trigger-drift__grid');
    const axes = svgNode('g', 'trigger-drift__axes');
    for (const [axis, span] of [['x', extent.x], ['y', extent.y]]) {
      const step = tickStep(span);
      for (let tick = -Math.floor(span / step) * step; tick <= span + 1e-9; tick += step) {
        const zero = Math.abs(tick) < 1e-9;
        const value = zero ? 0 : tick;
        const line = axis === 'x'
          ? svgNode('line', zero ? 'trigger-drift__zero' : 'trigger-drift__line', { x1: round(sx(value)), x2: round(sx(value)), y1: PAD.top, y2: bottom })
          : svgNode('line', zero ? 'trigger-drift__zero' : 'trigger-drift__line', { x1: PAD.left, x2: right, y1: round(sy(value)), y2: round(sy(value)) });
        const text = axis === 'x'
          ? svgNode('text', 'trigger-drift__tick', { x: round(sx(value)), y: bottom + 16, 'text-anchor': 'middle' })
          : svgNode('text', 'trigger-drift__tick', { x: PAD.left - 8, y: round(sy(value)) + 4, 'text-anchor': 'end' });
        text.textContent = zero ? '0' : formatSigned(value, 2);
        grid.append(line);
        axes.append(text);
      }
    }

    const radius = (count) => 3 + 4 * Math.sqrt(count / maxCount);
    const taken = drift.items.map((item) => {
      const r = radius(item.count) + 2;
      return { left: sx(item.x) - r, top: sy(item.y) - r, right: sx(item.x) + r, bottom: sy(item.y) + r };
    });
    const overlaps = (box) => taken.some((other) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top);
    /* Подпись — справа, слева, сверху или снизу от точки, где не налезает; иначе только в подсказке */
    const labelAt = (text, x, y, r) => {
      const width = text.length * LABEL_CHAR_WIDTH;
      const spots = [[x + r + LABEL_GAP, y + 4, 'start'], [x - r - LABEL_GAP, y + 4, 'end'], [x, y - r - LABEL_GAP, 'middle'], [x, y + r + LABEL_HEIGHT, 'middle']];
      for (const [lx, ly, anchor] of spots) {
        const left = anchor === 'start' ? lx : anchor === 'end' ? lx - width : lx - width / 2;
        const box = { left, top: ly - LABEL_HEIGHT + 2, right: left + width, bottom: ly + 2 };
        if (box.left < PAD.left || box.right > right || box.top < PAD.top || box.bottom > bottom || overlaps(box)) continue;
        taken.push(box);
        const [halo, label] = ['trigger-drift__halo', 'trigger-drift__label'].map((className) => {
          const node = svgNode('text', className, { x: round(lx), y: round(ly), 'text-anchor': anchor });
          node.textContent = text;
          return node;
        });
        return { halo, label };
      }
      return null;
    };

    const history = svgNode('g', 'trigger-drift__history');
    if (view.code) {
      const points = drift.historyOf(view.code).filter(({ verdict }) => verdict !== FEW).map((point) => ({ x: sx(point.x), y: sy(point.y) }));
      if (points.length > 1) history.append(svgNode('path', 'trigger-drift__trace', { d: pathThrough(points) }));
    }
    const tails = svgNode('g', 'trigger-drift__tails');
    const marks = svgNode('g', 'trigger-drift__marks');
    /* Ореол — копией под подписью: с `paint-order` и трекингом Safari (окно приложения на macOS) красит ореол знака поверх соседнего */
    const halos = svgNode('g', 'trigger-drift__halos');
    const labels = svgNode('g', 'trigger-drift__labels');
    /* Подтверждённые — сверху и подписываются первыми: на них смотрят */
    const order = [...drift.items].sort((left, right) => Number(left.confirmed) - Number(right.confirmed) || (left.verdict === FEW) - (right.verdict === FEW));
    const muted = (item) => Boolean(view.code) && view.code !== item.code;
    for (const item of order) {
      const tone = `tone--${TONES[item.verdict]}`;
      /* След — точки по неделям, к прошлому мельче и бледнее; только у сдвига: у ровных он лишь шумит */
      const shifted = item.verdict === UP || item.verdict === DOWN;
      const trail = shifted ? item.tail.filter(({ verdict }) => verdict !== FEW) : [];
      trail.forEach((point, index) => {
        const age = (index + 1) / (trail.length + 1);
        const dot = svgNode('circle', ['trigger-drift__trail', tone, muted(item) && 'is-muted'].filter(Boolean).join(' '), {
          cx: round(sx(point.x)), cy: round(sy(point.y)), r: round(1.5 + 2 * age),
        });
        dot.style.setProperty('--age', String(round(age)));
        tails.append(dot);
      });
      const x = sx(item.x);
      const y = sy(item.y);
      const r = radius(item.count);
      const shape = svgNode('path', ['trigger-drift__mark', tone, item.verdict === FEW && 'is-few', (item.verdict === UP || item.verdict === DOWN) && !item.confirmed && 'is-early', item.code === view.code && 'is-selected', muted(item) && 'is-muted'].filter(Boolean).join(' '), {
        d: markerPath(item.verdict, r), transform: `translate(${round(x)} ${round(y)})`,
      });
      shape.dataset.code = item.code;
      shape.addEventListener('pointerenter', () => showChartTooltip(tip, { x, y: y - r - 4, content: tooltipOf(item, nameOf(item.code), nameOf) }));
      shape.addEventListener('pointerleave', () => { tip.hidden = true; });
      shape.addEventListener('click', (event) => {
        event.stopPropagation();
        stage.focus({ preventScroll: true });
        onPick(item.code === view.code ? null : item.code);
      });
      marks.append(shape);
    }
    for (const item of [...order].reverse()) {
      if (!(item.confirmed || item.code === view.code)) continue;
      const placed = labelAt(nameOf(item.code), sx(item.x), sy(item.y), radius(item.count));
      if (!placed) continue;
      halos.append(placed.halo);
      labels.append(placed.label);
    }
    /* Угол — подсказка, та же группа есть в списке: уступает место точкам и их подписям */
    const corners = svgNode('g', 'trigger-drift__corners');
    for (const corner of CORNERS) {
      const width = words.groups[corner.group].length * LABEL_CHAR_WIDTH;
      const left = corner.x === 'start' ? PAD.left + 8 : right - 8 - width;
      const baseline = corner.y === 'top' ? PAD.top + 14 : bottom - 8;
      if (overlaps({ left, top: baseline - LABEL_HEIGHT + 2, right: left + width, bottom: baseline + 2 })) continue;
      const text = svgNode('text', 'trigger-drift__corner', { x: corner.x === 'start' ? PAD.left + 8 : right - 8, y: baseline, 'text-anchor': corner.x });
      text.textContent = words.groups[corner.group];
      corners.append(text);
    }
    svg.replaceChildren(grid, corners, axes, history, tails, marks, halos, labels);
  }

  stage.addEventListener('click', () => { if (view.code) onPick(null); });
  return {
    stage,
    draw,
    observe: () => observeStage(stage, (next) => { size = next; draw(); }),
  };
}

function itemRow(item, { view, nameOf, onPick, shiftCaption }) {
  const quiet = item.verdict === FLAT || item.verdict === FEW;
  const button = element('button', ['trigger-drift__row hover-row', `tone--${TONES[item.verdict]}`, quiet && 'is-flat'].filter(Boolean).join(' '));
  button.type = 'button';
  button.dataset.code = item.code;
  button.setAttribute('aria-pressed', String(item.code === view.code));
  const shift = element('span', 'trigger-drift__shift');
  shift.append(element('span', 'visually-hidden', shiftCaption), item.verdict === FEW ? emptyValue('мало оценок') : signed(item.y));
  button.append(
    element('span', 'trigger-drift__name', nameOf(item.code)),
    shift,
    element('span', 'trigger-drift__meta', `VOC ${formatVoc(item.voc)} · к остальному каналу ${signed(item.x)} · ${formatRatings(item.count)}`),
  );
  button.addEventListener('click', () => onPick(item.code === view.code ? null : item.code));
  const row = element('li');
  row.append(button);
  return row;
}

function section(title, items, context) {
  const list = element('ol', 'trigger-drift__list');
  list.append(...items.map((item) => itemRow(item, context)));
  return [element('p', 'trigger-drift__title', title), list];
}

const NBSP = '\u00a0';
const elements = (count, forms) => `${formatCount(count)}${NBSP}${plural(count, forms)}`;
const weeks = (count) => `${formatCount(count)}${NBSP}${plural(count, ['неделя', 'недели', 'недель'])}`;

/* Переключатель разреза — тот же компонент и порядок, что у антидрайверов; остаётся и при пустом портрете */
function cutTabs(cuts, block, context) {
  return segmented({
    label: 'Разрез сдвига',
    options: cuts.map((cut) => ({ value: cut, label: CUT_WORDS[cut].tab, title: CUT_WORDS[cut].fullTab })),
    selected: selectedCut,
    onSelect: (value) => {
      selectedCut = value;
      renderTriggerDrift(block, context);
    },
  });
}

const toolbarOf = (tabs) => {
  const toolbar = element('div', 'trigger-drift__toolbar');
  toolbar.append(tabs);
  return toolbar;
};

function statusContent(tabs, panel) {
  const content = element('div', 'trigger-drift trigger-drift--status');
  content.append(toolbarOf(tabs), panel);
  return content;
}

const minimum = () => formatRatings(DRIFT_MIN_WEEK_RATINGS * DRIFT_WEEKS);

export function renderTriggerDrift(block, context) {
  const { slice, label, period, rows } = context;
  const channel = context.state?.channel ?? null;
  const cuts = driftCuts(rows, channel);
  if (!cuts.includes(selectedCut)) selectedCut = cuts[0];
  const cut = selectedCut;
  const words = wordsOf(cut);
  block.setTitle(`Сдвиг ${words.genitive} за квартал`);
  block.setHead();
  if (slice.length === 0) {
    block.setState(EMPTY);
    return;
  }
  const tabs = cutTabs(cuts, block, context);
  const history = context.select({ from: earliestDate(rows) || period.from, to: period.to }).rows;
  const drift = triggerDrift(history, { to: period.to, cut, reference: context.reference ?? null, channel });
  const isVersion = cut === VERSION_DRIFT_CUT;
  if (drift.status === 'short') {
    block.setContent(statusContent(tabs, statusPanel('trigger-drift__empty', {
      title: 'Мало истории для квартала',
      detail: `Портрету нужно ${weeks(drift.needed)}: квартал, такой же квартал перед ним и неделя на подтверждение. В выгрузке до конца периода — ${weeks(drift.weeks)}.`,
    })));
    return;
  }
  if (drift.status === 'alone') {
    block.setContent(statusContent(tabs, statusPanel('trigger-drift__empty', { title: 'Не с чем сравнить', detail: words.alone })));
    return;
  }
  if (drift.status === 'few') {
    const rule = isVersion
      ? `Сдвиг считается, когда у версии от ${minimum()} за квартал, а у прошлой версии той же ОС — от ${minimum()} за полгода.`
      : `Сдвиг считается, когда у ${words.forms[1]} от ${minimum()} и в этом квартале, и в прошлом.`;
    block.setContent(statusContent(tabs, statusPanel('trigger-drift__empty', {
      title: `Мало оценок у ${words.genitive}`,
      detail: `${rule}${hasFilters(context.state?.filters) ? ' Снимите часть фильтров.' : ''}`,
    })));
    return;
  }

  const view = viewOf(block, drift);
  const nameOf = (code) => (words.dimension ? label(words.dimension, code) : code);
  const side = element('div', 'trigger-drift__side');
  const column = element('div', 'trigger-drift__column');
  column.append(side);
  const onPick = (code) => {
    const active = document.activeElement;
    /* Чип исчезает вместе с выбором: фокус переходит на строку снятого триггера */
    const focused = active?.closest?.('.focus-chip') ? view.code : active?.dataset?.code;
    view.code = code;
    paintSide();
    if (focused) [...side.querySelectorAll('.trigger-drift__row')].find((row) => row.dataset.code === focused)?.focus({ preventScroll: true });
    chart.draw();
  };
  const chart = portrait({ drift, view, nameOf, onPick, words });
  const rowContext = { view, nameOf, onPick, shiftCaption: isVersion ? 'К прошлой версии ' : 'Сдвиг за квартал ' };

  function paintSide() {
    const groups = driftGroups(drift.items);
    const early = drift.items.filter((item) => !item.confirmed && (item.verdict === UP || item.verdict === DOWN));
    const rest = drift.items.filter((item) => item.verdict === FLAT || item.verdict === FEW)
      .sort((left, right) => (left.verdict === FEW) - (right.verdict === FEW) || right.count - left.count);
    const selected = drift.items.find(({ code }) => code === view.code);
    side.replaceChildren(
      ...(selected ? [selectionChip({ caption: words.caption, value: nameOf(selected.code), label: `Снять выбор: ${nameOf(selected.code)}`, onClear: () => onPick(null) })] : []),
      ...(groups.length
        ? groups.flatMap(({ group, items }) => section(words.groups[group], items, rowContext))
        : [statusPanel('trigger-drift__empty', { title: 'Заметных сдвигов нет', detail: 'Все сдвиги в пределах обычного разброса или держатся одну неделю.', look: 'text' })]),
      ...(early.length ? section('Первая неделя, ждём подтверждения', early, rowContext) : []),
      ...(rest.length ? section('Без заметного сдвига', rest, rowContext) : []),
    );
  }

  const hidden = drift.items.filter(({ verdict }) => verdict === FEW).length;
  const main = element('div', 'trigger-drift__main');
  /* Общий сдвиг не вычтен (меньше трёх элементов со сравнением) — пояснение этого не обещает */
  const subtracted = drift.commonBasis !== COMMON_NONE;
  const axes = isVersion
    ? `Справа — выше канала, слева — ниже; вверху — лучше прошлой версии, внизу — хуже.${subtracted ? ' Обычная разница соседних версий вычтена: видно, что случилось с самой версией.' : ''}`
    : `Справа — выше канала, слева — ниже; вверху — улучшается, внизу — ухудшается.${subtracted ? ` Общее изменение канала вычтено: видно, что случилось ${words.self}.` : ''}`;
  const window = isVersion
    ? [
      `Квартал ${formatDateRange(drift.now.from, drift.now.to)}; прошлая версия — ближайшая младшая версия той же ОС с ${minimum()} за ${formatDateRange(drift.before.from, drift.now.to)}.`,
      drift.commonBasis === COMMON_NONE
        ? 'Версий со сравнением меньше трёх — обычная разница с прошлой версией не вычитается: по двум не отличить общее от своего.'
        : `Обычная разница с прошлой версией — ${signed(drift.common)}, на портрете вычтена.`,
    ]
    : [
      `Квартал ${formatDateRange(drift.now.from, drift.now.to)} против ${formatDateRange(drift.before.from, drift.before.to)}.`,
      drift.commonBasis === COMMON_NONE
        ? `${words.genitive[0].toUpperCase()}${words.genitive.slice(1)} со сравнением меньше трёх — общий сдвиг не вычитается: по двум не отличить общее от своего.`
        : `Общий сдвиг ${words.genitive} канала за квартал — ${signed(drift.common)}, на портрете вычтен.`,
    ];
  const few = isVersion ? `меньше ${minimum()} за квартал или нет прошлой версии с ${minimum()}` : `меньше ${minimum()} в одном из кварталов`;
  main.append(
    element('p', 'trigger-drift__lead', `${words.lead} ${axes}`),
    toolbarOf(tabs),
    chart.stage,
    legendList([
      legendItem(words.legend.down, 'negative', 'down'),
      legendItem(words.legend.up, 'positive', 'up'),
      legendItem('Без заметного сдвига', 'neutral', 'dot'),
    ], 'trigger-drift__legend'),
    element('p', 'trigger-drift__note', [
      ...window,
      `Цветом — сдвиг больше обычного разброса две недели подряд; полый знак — первая неделя. Бледные точки — след сдвинувшихся ${words.genitive} за последние ${weeks(DRIFT_WEEKS)}, размер — число оценок.`,
      hidden ? `Серым кругом без заливки — ${elements(hidden, words.forms)}: ${few}, сдвиг не считается.` : '',
    ].filter(Boolean).join(' ')),
  );
  paintSide();
  const content = element('div', 'trigger-drift');
  content.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !view.code) return;
    event.preventDefault();
    onPick(null);
  });
  content.append(main, column);
  block.setContent(content);
  chart.observe();
}

