import { element } from '../ui/dom.js';

let activeClose = null;
let sequence = 0;
const GAP = 8;
/* Зазор сбоку от курсора: стрелка указателя не ложится на текст */
const SIDE_GAP = 16;

export function closeHoverTooltip() {
  activeClose?.();
}

function tooltipPanel() {
  const panel = element('div', 'summary-tooltip glass');
  panel.id = `summary-tooltip-${++sequence}`;
  panel.setAttribute('role', 'tooltip');
  if (typeof panel.showPopover === 'function') panel.setAttribute('popover', 'manual');
  else {
    panel.classList.add('summary-tooltip--portal');
    panel.hidden = true;
  }
  return panel;
}

function openPanel(panel) {
  if (!panel.parentElement) document.body.append(panel);
  if (panel.hasAttribute('popover')) {
    if (!panel.matches(':popover-open')) panel.showPopover();
  } else panel.hidden = false;
}

function hidePanel(panel) {
  if (panel.hasAttribute('popover')) {
    if (panel.matches(':popover-open')) panel.hidePopover();
  } else {
    panel.hidden = true;
    panel.remove();
  }
}

/** Под целью от `at.left`, у нижнего края окна — над ней, а когда тесно и там и там — сбоку от `at`; в окне целиком. */
export function tooltipPosition({ box, at, size, view }) {
  const inside = (value, length, limit) => Math.max(GAP, Math.min(value, limit - length - GAP));
  const below = box.bottom + GAP;
  const above = box.top - size.height - GAP;
  if (below + size.height <= view.height - GAP) return { x: inside(at.left, size.width, view.width), y: below };
  if (above >= GAP) return { x: inside(at.left, size.width, view.width), y: above };
  const right = at.right + SIDE_GAP;
  const beside = right + size.width <= view.width - GAP ? right : at.left - SIDE_GAP - size.width;
  return { x: inside(beside, size.width, view.width), y: inside(below, size.height, view.height) };
}

function placePanel(panel, box, at) {
  const size = { width: panel.offsetWidth, height: panel.offsetHeight };
  const { x, y } = tooltipPosition({ box, at, size, view: { width: innerWidth, height: innerHeight } });
  panel.style.setProperty('left', `${x}px`);
  panel.style.setProperty('top', `${y}px`);
}

const pointOf = ({ clientX }) => ({ left: clientX, right: clientX });

/**
 * Подсказка в верхнем слое: её не обрезают прокрутка карточки и соседние блоки. Открывается у курсора, с клавиатуры — у цели.
 * Для длинной цели: `follow` — идёт за курсором по горизонтали и пропускает его к строке ниже, `anchor()` — элемент внутри цели, у которого встать при фокусе.
 */
export function hoverTooltip(target, lines, { follow = false, anchor } = {}) {
  const panel = tooltipPanel();
  if (follow) panel.classList.add('summary-tooltip--follow');
  target.setAttribute('aria-description', lines.join('\n'));
  panel.append(...lines.map((line, index) => element('span', index ? 'summary-tooltip__line' : 'summary-tooltip__title', line)));
  // Описание читается даже при закрытой подсказке.
  if (panel.hasAttribute('popover')) target.append(panel);
  let timer;
  let byFocus = false;
  const cancelTimer = () => clearTimeout(timer);
  const close = () => {
    cancelTimer();
    hidePanel(panel);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('scroll', onScroll, true);
    globalThis.removeEventListener?.('resize', close);
    if (activeClose === close) activeClose = null;
  };
  const onKey = event => {
    if (event.key === 'Escape') close();
  };
  const place = (at) => placePanel(panel, target.getBoundingClientRect(), at);
  const anchorBox = () => (anchor?.() ?? target).getBoundingClientRect();
  /* Tab сам прокручивает страницу к цели: подсказка фокуса едет за ней, пока цель в окне */
  const onScroll = () => {
    const { top, bottom } = target.getBoundingClientRect();
    if (byFocus && bottom > 0 && top < innerHeight) place(anchorBox());
    else close();
  };
  const show = (at, focused = false) => {
    cancelTimer();
    if (activeClose === close) return;
    byFocus = focused;
    closeHoverTooltip();
    openPanel(panel);
    activeClose = close;
    place(at);
    document.addEventListener('keydown', onKey);
    document.addEventListener('scroll', onScroll, true);
    globalThis.addEventListener?.('resize', close);
  };
  const leave = () => {
    cancelTimer();
    if (document.activeElement === target) return;
    timer = setTimeout(close, 150);
    timer.unref?.();
  };
  /* `hoverThrough` передаёт наведение событием без координат — тогда, как при фокусе, место у цели */
  target.addEventListener('pointerenter', (event) => show(event.clientX ? pointOf(event) : target.getBoundingClientRect()));
  target.addEventListener('focus', () => show(anchorBox(), true));
  if (follow) {
    target.addEventListener('pointermove', (event) => {
      if (activeClose !== close || panel.contains(event.target)) return;
      byFocus = false;
      place(pointOf(event));
    });
  }
  target.addEventListener('pointerleave', leave);
  target.addEventListener('blur', close);
  panel.addEventListener('pointerenter', cancelTimer);
  panel.addEventListener('pointerleave', leave);
}

const CLIP_DEPTH = 2;
const cuts = (node) => {
  const { textOverflow, webkitLineClamp } = getComputedStyle(node);
  if (textOverflow !== 'ellipsis' && !(Number(webkitLineClamp) > 0)) return false;
  return node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1;
};

const clipped = (node) => {
  if (typeof getComputedStyle !== 'function') return false;
  const around = [node, ...node.querySelectorAll('*')];
  for (let parent = node.parentElement, depth = 0; parent && depth < CLIP_DEPTH; parent = parent.parentElement, depth += 1) around.push(parent);
  return around.some(cuts);
};
/* Неразрывные пробелы и разделители между тегами — не отличие текста */
const bare = (text) => text.replace(/[\s·]+/g, '');

/** Полный текст `overflowTitle` уже виден целиком: многоточия нет ни у узла, ни внутри, ни у ближайших родителей. */
export function shownInFull(node, hint) {
  if (node.dataset?.overflowTitle === undefined || typeof getComputedStyle !== 'function') return false;
  /* «Выписк…раздела»: обрезано посередине самим текстом (antidrivers.js) */
  return bare(node.textContent).includes(bare(hint)) && !clipped(node);
}

/** Текст подсказки: обрезанное имя строки (`data-overflow-lead`) — первой строкой, пока оно обрезано. */
export function hintText(node, hint) {
  const lead = node.dataset?.overflowLead;
  return lead && clipped(node) ? `${lead}\n${hint}` : hint;
}

/**
 * Атрибут `title` — той же подсказкой и сразу: свою браузер показывает с задержкой.
 * На время показа `title` пуст — пустой гасит нативную; его смену или снятие кодом ловит MutationObserver.
 */
export function titleTooltips(root = document) {
  const panel = tooltipPanel();
  const text = element('span', 'summary-tooltip__text');
  panel.append(text);
  let target = null;
  let hint = '';
  let byFocus = false;
  let described = false;
  const observer = globalThis.MutationObserver ? new MutationObserver(() => absorb()) : null;

  const hintTarget = (node) => {
    for (let current = node; current?.getAttribute; current = current.parentElement) {
      if (current === target) return target;
      const value = current.getAttribute('title');
      if (value) return current;
      if (value === '') return null;
    }
    return null;
  };
  const hide = () => {
    hidePanel(panel);
    if (activeClose === release) activeClose = null;
  };
  /* Пока `title` пуст, screen reader читает подсказку из `aria-description` */
  const describe = (value) => {
    if (described || !target.hasAttribute('aria-description')) {
      target.setAttribute('aria-description', value);
      described = true;
    }
  };
  const release = () => {
    hide();
    observer?.disconnect();
    if (target?.getAttribute('title') === '') target.setAttribute('title', hint);
    if (described) target?.removeAttribute('aria-description');
    target = null;
    described = false;
  };
  /* Код сменил или снял `title`, пока подсказка открыта */
  function absorb() {
    const value = target?.getAttribute('title');
    if (value === null) {
      hint = '';
      release();
    } else if (value) {
      hint = value;
      target.setAttribute('title', '');
      text.textContent = hintText(target, value);
      if (!shownInFull(target, value)) describe(value);
    }
  }
  const open = (next, at) => {
    if (next !== target) {
      release();
      target = next;
      hint = next.getAttribute('title');
      next.setAttribute('title', '');
      text.textContent = hintText(next, hint);
      if (!shownInFull(next, hint)) describe(hint);
      observer?.observe(next, { attributes: true, attributeFilter: ['title'] });
    }
    if (activeClose !== release) closeHoverTooltip();
    if (shownInFull(target, hint)) return;
    openPanel(panel);
    activeClose = release;
    const box = target.getBoundingClientRect();
    placePanel(panel, box, at ?? box);
  };

  root.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'touch') return;
    const next = hintTarget(event.target);
    byFocus = false;
    if (!next) release();
    else if (next !== target) open(next, event.clientX === undefined ? undefined : pointOf(event));
  });
  root.addEventListener('pointerout', (event) => {
    if (!event.relatedTarget && !byFocus) release();
  });
  root.addEventListener('pointerdown', hide);
  root.addEventListener('focusin', (event) => {
    if (!event.target.matches?.(':focus-visible')) return;
    const next = hintTarget(event.target);
    if (!next) return;
    byFocus = true;
    open(next);
  });
  root.addEventListener('focusout', () => {
    if (byFocus) release();
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide();
  });
  root.addEventListener('scroll', hide, true);
}
