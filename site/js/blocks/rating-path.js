/* Блок «Путь до оценки» — docs/blocks-rating-path.md */

import { EMPTY } from '../shell/block.js';
import { element, svgNode } from '../ui/dom.js';
import { formatCount, formatImpact, formatRatings, formatVoc, plural } from '../core/format.js';
import { ABOVE, BELOW, MIN_LINK_RATINGS, NEAR, screenKey, listedLinks, ratingPath, sideOf, strengthOf, touches, triggerKey } from '../core/rating-path.js';
import { arcBetween, clampPitch, facing, projectPoint, sphereLayout } from '../core/sphere.js';
import { chartTooltip, showChartTooltip } from '../components/chart-tooltip.js';
import { legendItem, legendList } from '../components/legend.js';
import { segmented } from '../components/segmented.js';
import { selectionChip } from '../components/focus-chip.js';
import { hasFilters } from '../state/event-analysis.js';
import { observeStage } from '../components/stage-observer.js';
import { statusPanel } from '../components/status-panel.js';

const ALL = 'all';
const MODES = [{ value: ALL, label: 'Все' }, { value: BELOW, label: 'Низкие' }, { value: ABOVE, label: 'Высокие' }];
const TONES = { [BELOW]: 'negative', [ABOVE]: 'positive', [NEAR]: 'neutral' };
const KINDS = { screen: 'Экран', trigger: 'Триггер' };
const START = { yaw: 0.4, pitch: 0.25 };
const STEP = 0.2;
const KEY_TURNS = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] };
const DRAG_FROM = 4;
const TURN_MS = 450;
/* Тише этого точка сливается с фоном карточки; около среднего — серый той же доли */
const MIN_TONE = 60;
const LABELS = 12;
const LABEL_CHARS = 26;
const LABEL_CHAR_WIDTH = 6.4;
const LABEL_HEIGHT = 16;

/* Поворот и подсветка переживают перерисовку; выбор — только в своём срезе */
const views = new WeakMap();
function viewOf(block, path) {
  const view = views.get(block) ?? { ...START, mode: ALL, node: null, link: null };
  if (!path.nodes.some(({ key }) => key === view.node)) view.node = null;
  if (!path.links.some(({ key }) => key === view.link)) view.link = null;
  views.set(block, view);
  return view;
}

/* У пути страницы различается конец, у остальных подписей — начало */
function shorten(text) {
  if (text.length <= LABEL_CHARS) return text;
  return text.startsWith('/') ? `…${text.slice(1 - LABEL_CHARS)}` : `${text.slice(0, LABEL_CHARS - 1).trimEnd()}…`;
}

function paintTone(node, value, average) {
  node.classList.add(`tone--${TONES[sideOf(value, average)]}`);
  node.style.setProperty('--path-strength', `${Math.round(MIN_TONE + strengthOf(value, average) * (100 - MIN_TONE))}%`);
}

/* Ромб и круг одной площади: форма различает триггер и экран без цвета */
const outlineOf = (kind, r) => (kind === 'trigger'
  ? `M0 ${-r * 1.25}L${r * 1.25} 0L0 ${r * 1.25}L${-r * 1.25} 0Z`
  : `M${-r} 0A${r} ${r} 0 1 1 ${r} 0A${r} ${r} 0 1 1 ${-r} 0Z`);

const round = (value) => Math.round(value * 10) / 10;
const pathThrough = (points) => points.map(({ x, y }, index) => `${index ? 'L' : 'M'}${round(x)} ${round(y)}`).join('');

/* Дуга делится по видимому краю: дальняя часть — в своём слое, под ближней */
function halves(points) {
  const runs = { front: '', back: '' };
  let run = [points[0]];
  const flush = () => { if (run.length > 1) runs[run.at(-1).z >= 0 ? 'front' : 'back'] += pathThrough(run); };
  for (const point of points.slice(1)) {
    run.push(point);
    if ((point.z >= 0) !== (run[0].z >= 0)) {
      flush();
      run = [point];
    }
  }
  flush();
  return runs;
}

const reducedMotion = () => Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

function sphere({ path, view, nameOf, onPick }) {
  const stage = element('div', 'rating-path__stage');
  stage.tabIndex = 0;
  stage.setAttribute('role', 'group');
  stage.setAttribute('aria-label', 'Сфера связок. Стрелки вращают её, Escape снимает выбор; те же связки — в списке рядом');
  const svg = svgNode('svg', 'rating-path__svg', { 'aria-hidden': 'true', focusable: 'false' });
  const ball = svgNode('circle', 'rating-path__ball');
  const layers = Object.fromEntries(['backLinks', 'backNodes', 'links', 'nodes', 'labels'].map((name) => [name, svgNode('g', `rating-path__layer rating-path__layer--${name}`)]));
  svg.append(ball, ...Object.values(layers));
  const tip = chartTooltip();
  stage.append(svg, tip);

  const index = new Map(path.nodes.map(({ key }, position) => [key, position]));
  const ends = path.links.map((link) => [index.get(screenKey(link.screen)), index.get(triggerKey(link.trigger))]);
  const places = sphereLayout(path.nodes.length, path.links.map((link, position) => [...ends[position], 1 + Math.log10(link.count)]));
  const maxLink = Math.max(...path.links.map(({ count }) => count));
  const maxNode = Math.max(...path.nodes.map(({ count }) => count));

  const links = path.links.map((link, position) => {
    const parts = { back: svgNode('path', 'rating-path__link'), front: svgNode('path', 'rating-path__link') };
    for (const part of Object.values(parts)) {
      paintTone(part, link.voc, path.average);
      part.style.setProperty('--link-width', `${round(0.75 + 2.25 * Math.sqrt(link.count / maxLink))}px`);
    }
    layers.backLinks.append(parts.back);
    layers.links.append(parts.front);
    return { link, parts, arc: arcBetween(places[ends[position][0]], places[ends[position][1]]) };
  });
  const nodes = path.nodes.map((node, position) => {
    const shape = svgNode('path', 'rating-path__node');
    shape.dataset.key = node.key;
    paintTone(shape, node.voc, path.average);
    const label = svgNode('text', 'rating-path__label', { 'text-anchor': 'middle' });
    label.textContent = shorten(nameOf(node));
    layers.labels.append(label);
    return { node, shape, label, place: places[position], radius: 2.5 + 5 * Math.sqrt(node.count / maxNode) };
  });

  let size = null;
  let hovered = null;
  let frame = null;

  const isLit = (link) => {
    if (view.link) return link.key === view.link;
    if (view.node ?? hovered) return touches(link, view.node ?? hovered);
    return view.mode === ALL || sideOf(link.voc, path.average) === view.mode;
  };
  const narrowed = () => Boolean(view.link || view.node || hovered || view.mode !== ALL);

  function labelNodes(shown, lit) {
    const taken = [];
    const urgency = ({ node }) => (narrowed() ? (node.key === (view.node ?? hovered) ? Infinity : node.count) : Math.abs(node.voc - path.average) * Math.sqrt(node.count));
    const candidates = shown.filter(({ at, item }) => at.z > 0.15 && (!narrowed() || lit.has(item.node.key)))
      .sort((left, right) => urgency(right.item) - urgency(left.item));
    const visible = new Set();
    for (const { item, at, r } of candidates) {
      if (visible.size >= LABELS) break;
      const half = (item.label.textContent.length * LABEL_CHAR_WIDTH) / 2;
      const box = { left: at.x - half, right: at.x + half, top: at.y + r + 2, bottom: at.y + r + 2 + LABEL_HEIGHT };
      if (box.left < 0 || box.right > size.width || taken.some((other) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top)) continue;
      taken.push(box);
      visible.add(item);
      item.label.setAttribute('x', round(at.x));
      item.label.setAttribute('y', round(box.bottom - 4));
    }
    for (const { label, ...item } of nodes) label.classList.toggle('is-shown', [...visible].some((shownItem) => shownItem.node === item.node));
  }

  function draw() {
    frame = null;
    if (!size) return;
    const radius = Math.max(60, Math.min(size.width, size.height) / 2 - 32) / 1.04;
    const center = { x: size.width / 2, y: size.height / 2 };
    const at = (point) => {
      const spot = projectPoint(point, view);
      return { ...spot, x: center.x + spot.x * radius, y: center.y + spot.y * radius };
    };
    svg.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
    for (const [name, value] of Object.entries({ cx: center.x, cy: center.y, r: radius * 1.04 })) ball.setAttribute(name, round(value));

    const lit = new Set();
    for (const { link, parts, arc } of links) {
      const on = isLit(link);
      if (on) lit.add(screenKey(link.screen)).add(triggerKey(link.trigger));
      const runs = halves(arc.map(at));
      for (const name of ['back', 'front']) {
        parts[name].setAttribute('d', runs[name]);
        parts[name].classList.toggle('is-muted', !on);
      }
    }
    const shown = nodes.map((item) => {
      const spot = at(item.place);
      const r = item.radius * spot.scale;
      const layer = spot.z >= 0 ? layers.nodes : layers.backNodes;
      if (item.shape.parentNode !== layer && item.shape.parentElement !== layer) layer.append(item.shape);
      item.shape.setAttribute('d', outlineOf(item.node.kind, round(r)));
      item.shape.setAttribute('transform', `translate(${round(spot.x)} ${round(spot.y)})`);
      item.shape.classList.toggle('is-muted', narrowed() && !lit.has(item.node.key));
      item.shape.classList.toggle('is-selected', item.node.key === view.node);
      return { item, at: spot, r };
    });
    labelNodes(shown, lit);
  }
  const schedule = () => { frame ??= requestAnimationFrame(draw); };

  let turning = 0;
  /* Поворот к выбору показывает, где он на сфере; без движения — сразу на месте */
  function turnTo(point) {
    const target = facing(point, view);
    const from = { yaw: view.yaw, pitch: view.pitch };
    turning += 1;
    const turn = turning;
    if (reducedMotion()) {
      Object.assign(view, target);
      schedule();
      return;
    }
    let started = null;
    const step = (now) => {
      if (turn !== turning || !stage.isConnected) return;
      started ??= now;
      const t = Math.min(1, (now - started) / TURN_MS);
      const eased = 1 - (1 - t) ** 3;
      view.yaw = from.yaw + (target.yaw - from.yaw) * eased;
      view.pitch = from.pitch + (target.pitch - from.pitch) * eased;
      draw();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  const rotate = (yaw, pitch) => {
    turning += 1;
    view.yaw += yaw;
    view.pitch = clampPitch(view.pitch + pitch);
    schedule();
  };

  const keyAt = (event) => event.target.closest?.('.rating-path__node')?.dataset.key ?? null;
  const hover = (key, event) => {
    if (key !== hovered) {
      hovered = key;
      schedule();
    }
    if (!key) {
      tip.hidden = true;
      return;
    }
    const { node } = nodes[index.get(key)];
    const box = stage.getBoundingClientRect();
    showChartTooltip(tip, { x: event.clientX - box.left, y: event.clientY - box.top, content: [
      element('span', 'chart-tooltip__title', nameOf(node)),
      element('span', 'chart-tooltip__value', `${KINDS[node.kind]} · VOC ${formatVoc(node.voc)} · ${formatRatings(node.count)}`),
    ] });
  };
  let drag = null;
  const drop = () => {
    drag = null;
    stage.classList.remove('is-dragged');
  };
  stage.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    drag = { x: event.clientX, y: event.clientY, key: keyAt(event), moved: false };
  });
  stage.addEventListener('pointermove', (event) => {
    /* Кнопку отпустили за сценой до захвата: pointerup сюда не пришёл */
    if (drag && event.buttons === 0) drop();
    if (!drag) {
      if (event.pointerType !== 'touch') hover(keyAt(event), event);
      return;
    }
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < DRAG_FROM) return;
      /* Захват только у движения: нажатие без него остаётся выбором точки */
      stage.setPointerCapture?.(event.pointerId);
      stage.classList.add('is-dragged');
      hover(null, event);
      drag.moved = true;
    }
    const span = Math.max(1, Math.min(size?.width ?? 1, size?.height ?? 1));
    rotate((dx * 3) / span, (dy * 3) / span);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  stage.addEventListener('pointerup', () => {
    const press = drag;
    drop();
    if (press && !press.moved) onPick({ node: press.key });
  });
  stage.addEventListener('pointercancel', drop);
  stage.addEventListener('pointerleave', (event) => { if (!drag) hover(null, event); });
  stage.addEventListener('keydown', (event) => {
    if (KEY_TURNS[event.key] && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      rotate(...KEY_TURNS[event.key]);
    }
  });

  return {
    stage,
    draw: schedule,
    observe: () => observeStage(stage, (next) => { size = next; draw(); }),
    show: () => {
      const link = links.find(({ link: { key } }) => key === view.link);
      const node = nodes[index.get(view.node)];
      if (link) turnTo(link.arc[Math.floor(link.arc.length / 2)]);
      else if (node) turnTo(node.place);
      else schedule();
    },
  };
}

const links = (count) => `${formatCount(count)} ${plural(count, ['связка', 'связки', 'связок'])}`;

function linkRow(link, { path, view, label, onPick }) {
  const button = element('button', 'rating-path__row hover-row');
  button.type = 'button';
  button.dataset.link = link.key;
  button.setAttribute('aria-pressed', String(link.key === view.link));
  const name = element('span', 'rating-path__name');
  name.append(element('span', 'rating-path__screen', label('screen', link.screen)), element('span', 'rating-path__trigger', `Триггер: ${label('trigger', link.trigger)}`));
  const value = element('span', `rating-path__voc tone--${TONES[sideOf(link.voc, path.average)]}`, formatVoc(link.voc));
  value.prepend?.(element('span', 'visually-hidden', 'VOC '));
  button.append(name, value, element('span', 'rating-path__meta', formatRatings(link.count)),
    element('span', 'rating-path__meta rating-path__shift', `${formatImpact(link.shift)} к VOC`));
  button.addEventListener('click', () => onPick({ link: link.key === view.link ? null : link.key, node: view.node }));
  const item = element('li');
  item.append(button);
  return item;
}

function listTitle(view) {
  if (view.node) return 'Связки точки, от низкого VOC';
  if (view.mode === ALL) return 'Связки: от снижающих VOC к повышающим';
  return view.mode === ABOVE ? 'Сильнее всего повышают VOC' : 'Сильнее всего снижают VOC';
}

export function renderRatingPath(block, context) {
  const { slice, label } = context;
  block.setHead();
  if (slice.length === 0) {
    block.setState(EMPTY);
    return;
  }
  const path = ratingPath(slice);
  if (!path.links.length) {
    block.setContent(path.known
      ? statusPanel('rating-path__empty', { title: 'Мало оценок для связок', detail: `Связка видна от ${formatRatings(MIN_LINK_RATINGS)}. Увеличьте период${hasFilters(context.state?.filters) ? ' или снимите часть фильтров' : ''}.` })
      : statusPanel('rating-path__empty', { title: 'Нет экрана клиента', detail: `В выгрузке за этот период не заполнена колонка ${slice[0].channel === 'НИБ' ? 'page_urlpath_full' : 'device_screen_name'}.` }));
    return;
  }
  const view = viewOf(block, path);
  const nameOf = (node) => label(node.kind, node.code);
  const side = element('div', 'rating-path__side');
  const column = element('div', 'rating-path__column');
  column.append(side);

  const onEscape = (event) => {
    if (event.key !== 'Escape' || !(view.node || view.link)) return;
    event.preventDefault();
    onPick({});
  };
  const onPick = ({ node = null, link = null }) => {
    view.node = node;
    view.link = link;
    const focused = document.activeElement?.dataset?.link;
    paintSide();
    if (focused) [...side.querySelectorAll('.rating-path__row')].find((row) => row.dataset.link === focused)?.focus({ preventScroll: true });
    globe.show();
  };
  const globe = sphere({ path, view, nameOf, onPick });

  function paintSide() {
    const node = path.nodes.find(({ key }) => key === view.node);
    const listed = listedLinks(path.links, { average: path.average, node: view.node, side: view.mode === ALL ? null : view.mode });
    const list = element('ol', 'rating-path__list');
    list.append(...listed.map((link) => linkRow(link, { path, view, label, onPick })));
    side.replaceChildren(
      ...(node ? [selectionChip({ caption: KINDS[node.kind], value: nameOf(node), label: `Снять выбор: ${nameOf(node)}`, onClear: () => { onPick({}); globe.stage.focus({ preventScroll: true }); } })] : []),
      element('p', 'rating-path__title', listTitle(view)),
      ...(listed.length ? [list] : [statusPanel('rating-path__empty', { title: 'Таких связок нет', look: 'text' })]),
    );
  }
  const paintHead = () => block.setHead({ controls: segmented({ label: 'Подсветка связок по VOC', options: MODES, selected: view.mode, onSelect: (mode) => {
    Object.assign(view, { mode, node: null, link: null });
    paintHead();
    paintSide();
    globe.draw();
  } }) });

  const main = element('div', 'rating-path__main');
  const hidden = path.strong - path.links.length;
  main.append(
    element('p', 'rating-path__note', `Экран, на котором клиент получил опрос, и триггер опроса. Средний VOC — ${formatVoc(path.average)}. Оценок с известным экраном — ${formatCount(path.known)} из ${formatCount(slice.length)}.${hidden ? ` Показаны ${links(path.links.length)} из ${formatCount(path.strong)}.` : ''}${path.weak ? ` Скрыто: ${links(path.weak)} — меньше ${formatRatings(MIN_LINK_RATINGS)}.` : ''}`),
    globe.stage,
    legendList([legendItem('Экран', 'neutral', 'dot'), legendItem('Триггер', 'neutral', 'diamond'),
      legendItem('VOC ниже среднего', 'negative', 'line'), legendItem('Около среднего', 'neutral', 'line'), legendItem('Выше среднего', 'positive', 'line')], 'rating-path__legend'),
  );
  paintHead();
  paintSide();
  const content = element('div', 'rating-path');
  content.addEventListener('keydown', onEscape);
  content.append(main, column);
  block.setContent(content);
  globe.observe();
}
