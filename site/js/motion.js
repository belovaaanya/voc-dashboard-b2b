/*
  Движение подтверждает действие пользователя и смысла не несёт (D-56): выбор
  таба переезжает рамкой, перестроенное содержимое проявляется. При
  prefers-reduced-motion и без Web Animations API ничего не анимируется.
*/

const REDUCED = '(prefers-reduced-motion: reduce)';

export function motionAllowed() {
  return typeof matchMedia === 'function' && !matchMedia(REDUCED).matches;
}

/* Длительность и кривая — токены tokens.css: у движения один дом, как у цвета */
function timing(duration) {
  const tokens = getComputedStyle(document.documentElement);
  return { duration: parseFloat(tokens.getPropertyValue(duration)) || 0, easing: tokens.getPropertyValue('--ease-standard').trim() || 'ease-out' };
}

/** Откуда едет рамка выбора: края прошлого выбранного таба относительно нового. */
export function selectionOffsets(from, to) {
  return { left: from.left - to.left, right: to.right - from.right };
}

/** Рамка выбора (`::before` таба) едет от прошлого таба к новому. */
export function slideSelection(fromRect, tab) {
  if (!fromRect || !tab?.animate || !motionAllowed()) return;
  const { left, right } = selectionOffsets(fromRect, tab.getBoundingClientRect());
  if (Math.abs(left) < 1 && Math.abs(right) < 1) return;
  tab.animate(
    [{ left: `${left}px`, right: `${right}px` }, { left: '0px', right: '0px' }],
    { ...timing('--motion-base'), pseudoElement: '::before' },
  );
}

/* Перестройка всего дашборда стартует не с нуля: иначе каждый клик мигал бы страницей */
const DASHBOARD_FROM = 0.5;

/** Перестроенное содержимое проявляется; `from` — стартовая непрозрачность. */
export function reveal(nodes, from = 0) {
  if (!motionAllowed()) return;
  const options = timing('--motion-base');
  for (const node of nodes) {
    node.animate?.([{ opacity: from, transform: `translateY(${from ? 0 : 4}px)` }, { opacity: 1, transform: 'none' }], options);
  }
}

export function revealDashboard() {
  reveal(document.querySelectorAll('.card__body'), DASHBOARD_FROM);
}
