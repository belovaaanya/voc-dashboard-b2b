import { element } from '../ui/dom.js';

let activeClose = null;
let sequence = 0;
const GAP = 8;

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

/* Под целью от `left`, у нижнего края окна — над ней; в окне целиком */
function placePanel(panel, box, left) {
  const x = Math.max(GAP, Math.min(left, innerWidth - panel.offsetWidth - GAP));
  const below = box.bottom + GAP;
  const y = below + panel.offsetHeight <= innerHeight - GAP ? below : Math.max(GAP, box.top - panel.offsetHeight - GAP);
  panel.style.setProperty('left', `${x}px`);
  panel.style.setProperty('top', `${y}px`);
}

/** Подсказка в верхнем слое: её не обрезают прокрутка карточки и соседние блоки. */
export function hoverTooltip(target, lines) {
  const panel = tooltipPanel();
  target.setAttribute('aria-description', lines.join('\n'));
  panel.append(...lines.map((line, index) => element('span', index ? 'summary-tooltip__line' : 'summary-tooltip__title', line)));
  // Описание читается даже при закрытой подсказке.
  if (panel.hasAttribute('popover')) target.append(panel);
  let timer;
  const cancelTimer = () => clearTimeout(timer);
  const close = () => {
    cancelTimer();
    hidePanel(panel);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('scroll', close, true);
    globalThis.removeEventListener?.('resize', close);
    if (activeClose === close) activeClose = null;
  };
  const onKey = event => {
    if (event.key === 'Escape') close();
  };
  const show = () => {
    cancelTimer();
    if (activeClose !== close) closeHoverTooltip();
    openPanel(panel);
    activeClose = close;
    const box = target.getBoundingClientRect();
    placePanel(panel, box, box.left);
    document.addEventListener('keydown', onKey);
    document.addEventListener('scroll', close, true);
    globalThis.addEventListener?.('resize', close);
  };
  const leave = () => {
    cancelTimer();
    if (document.activeElement === target) return;
    timer = setTimeout(close, 150);
    timer.unref?.();
  };
  target.addEventListener('pointerenter', show);
  target.addEventListener('focus', show);
  target.addEventListener('pointerleave', leave);
  target.addEventListener('blur', close);
  panel.addEventListener('pointerenter', cancelTimer);
  panel.addEventListener('pointerleave', leave);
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
      text.textContent = value;
      describe(value);
    }
  }
  const open = (next, left) => {
    if (next !== target) {
      release();
      target = next;
      hint = next.getAttribute('title');
      next.setAttribute('title', '');
      text.textContent = hint;
      describe(hint);
      observer?.observe(next, { attributes: true, attributeFilter: ['title'] });
    }
    if (activeClose !== release) closeHoverTooltip();
    openPanel(panel);
    activeClose = release;
    const box = target.getBoundingClientRect();
    placePanel(panel, box, left ?? box.left);
  };

  root.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'touch') return;
    const next = hintTarget(event.target);
    byFocus = false;
    if (!next) release();
    else if (next !== target) open(next, event.clientX);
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
