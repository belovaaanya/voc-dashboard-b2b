import { element } from '../ui/dom.js';
import { milliseconds } from '../ui/motion.js';

const HOST = '.pointer-glow-host';
const MOUSE = '(hover: hover) and (pointer: fine)';
const REDUCED = ['(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)'];
const SETTLED = 0.5;
const LONGEST_FRAME = 50;

/** Шаг к цели за `elapsed` мс: доля пути не зависит от частоты кадров. */
export function followStep(current, target, elapsed, follow) {
  if (!(follow > 0) || Math.abs(target - current) < SETTLED) return target;
  return current + (target - current) * (1 - Math.exp(-elapsed / follow));
}

function layerOf(host) {
  const own = [...host.children].find((child) => child.classList.contains('pointer-glow'));
  if (own) return own;
  const layer = element('span', 'pointer-glow');
  layer.setAttribute('aria-hidden', 'true');
  host.append(layer);
  return layer;
}

/** Мягкое пятно под курсором на карточках `.pointer-glow-host`: один обработчик на страницу. */
export function pointerGlow(root = document, win = globalThis) {
  if (typeof win.matchMedia !== 'function') return;
  const mouse = win.matchMedia(MOUSE);
  const reduced = REDUCED.map((query) => win.matchMedia(query));
  const allowed = (event) => event.pointerType === 'mouse' && mouse.matches && !reduced.some(({ matches }) => matches);

  const lastSpots = new WeakMap();
  let active = null;
  let frame = 0;

  const leave = () => {
    if (!active) return;
    win.cancelAnimationFrame(frame);
    frame = 0;
    lastSpots.set(active.layer, active.spot);
    active.layer.classList.remove('pointer-glow--on');
    active = null;
  };

  const draw = (now) => {
    frame = 0;
    const { host, layer, pointer, follow } = active;
    const box = host.getBoundingClientRect();
    const target = { x: pointer.x - box.left, y: pointer.y - box.top };
    const elapsed = Math.min(LONGEST_FRAME, now - (active.drawnAt ?? now));
    const from = active.spot ?? target;
    const spot = { x: followStep(from.x, target.x, elapsed, follow), y: followStep(from.y, target.y, elapsed, follow) };
    layer.style.setProperty('--pointer-glow-x', `${spot.x}px`);
    layer.style.setProperty('--pointer-glow-y', `${spot.y}px`);
    layer.classList.add('pointer-glow--on');
    const moving = spot.x !== target.x || spot.y !== target.y;
    Object.assign(active, { spot, drawnAt: moving ? now : null });
    if (moving) frame = win.requestAnimationFrame(draw);
  };

  const track = (event) => {
    const host = allowed(event) ? event.target.closest?.(HOST) : null;
    if (!host) {
      leave();
      return;
    }
    if (active?.host !== host) {
      leave();
      const layer = layerOf(host);
      const style = win.getComputedStyle(layer);
      /* Ещё не погасшее пятно догоняет курсор со своего места, а не перепрыгивает */
      const spot = Number(style.opacity) > 0 ? lastSpots.get(layer) ?? null : null;
      active = { host, layer, spot, drawnAt: null, follow: milliseconds(style.getPropertyValue('--motion-follow')) };
    }
    active.pointer = { x: event.clientX, y: event.clientY };
    if (!frame) frame = win.requestAnimationFrame(draw);
  };

  root.addEventListener('pointerover', track, { passive: true });
  root.addEventListener('pointermove', track, { passive: true });
  root.addEventListener('pointerout', (event) => { if (!event.relatedTarget) leave(); }, { passive: true });
}
