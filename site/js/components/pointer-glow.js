import { element } from '../ui/dom.js';
import { milliseconds } from '../ui/motion.js';

const SPOT_HOST = 'pointer-glow-host';
const LEAN_HOST = 'pointer-lean-host';
const HOSTS = `.${SPOT_HOST}, .${LEAN_HOST}`;
const MOUSE = '(hover: hover) and (pointer: fine)';
const REDUCED = ['(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)'];
const SETTLED = 0.5;
const LONGEST_FRAME = 50;
const HOME = { x: 0, y: 0 };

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

/* Пятно — от левого верхнего угла карточки; купол — сдвиг от своего места у середины нижней кромки */
function targetOf(motion, box) {
  const { pointer } = motion;
  if (motion.lean) return { x: pointer.x - box.left - box.width / 2, y: pointer.y - box.top - box.height };
  return { x: pointer.x - box.left, y: pointer.y - box.top };
}

/**
 * Отклик карточки на курсор, один обработчик на страницу: на `.pointer-glow-host` за курсором идёт мягкое пятно
 * и гаснет на уходе; на `.pointer-lean-host` свечение самой карточки тянется к курсору и возвращается на место.
 */
export function pointerGlow(root = document, win = globalThis) {
  if (typeof win.matchMedia !== 'function') return;
  const mouse = win.matchMedia(MOUSE);
  const reduced = REDUCED.map((query) => win.matchMedia(query));
  const still = () => reduced.some(({ matches }) => matches);
  const allowed = (event) => event.pointerType === 'mouse' && mouse.matches && !still();

  const lastSpots = new WeakMap();
  const leaning = new Map();
  let active = null;
  let frame = 0;

  const write = (motion, { x, y }) => {
    const [target, name] = motion.lean ? [motion.host, 'lean'] : [motion.layer, 'glow'];
    target.style.setProperty(`--pointer-${name}-x`, `${x}px`);
    target.style.setProperty(`--pointer-${name}-y`, `${y}px`);
  };

  const step = (motion, target, now, follow) => {
    const elapsed = Math.min(LONGEST_FRAME, now - (motion.drawnAt ?? now));
    const from = motion.spot ?? target;
    motion.spot = { x: followStep(from.x, target.x, elapsed, follow), y: followStep(from.y, target.y, elapsed, follow) };
    write(motion, motion.spot);
    const moving = motion.spot.x !== target.x || motion.spot.y !== target.y;
    motion.drawnAt = moving ? now : null;
    return moving;
  };

  const draw = (now) => {
    frame = 0;
    let moving = false;
    if (active) {
      moving = step(active, targetOf(active, active.host.getBoundingClientRect()), now, active.follow);
      if (!active.lean) active.layer.classList.add('pointer-glow--on');
    }
    for (const motion of leaning.values()) {
      if (motion === active) continue;
      if (step(motion, HOME, now, still() ? 0 : motion.back)) moving = true;
      else leaning.delete(motion.host);
    }
    if (moving) frame = win.requestAnimationFrame(draw);
  };

  const schedule = () => { if (!frame) frame = win.requestAnimationFrame(draw); };

  const leave = () => {
    if (!active) return;
    if (active.lean) {
      active.drawnAt = null;
      schedule();
    } else {
      win.cancelAnimationFrame(frame);
      frame = 0;
      lastSpots.set(active.layer, active.spot);
      active.layer.classList.remove('pointer-glow--on');
      if (leaning.size) schedule();
    }
    active = null;
  };

  const enter = (host) => {
    if (host.classList.contains(LEAN_HOST)) {
      const style = win.getComputedStyle(host);
      const motion = leaning.get(host) ?? { host, lean: true, spot: { ...HOME }, drawnAt: null };
      Object.assign(motion, {
        follow: milliseconds(style.getPropertyValue('--motion-follow')),
        back: milliseconds(style.getPropertyValue('--motion-return')),
        drawnAt: null,
      });
      leaning.set(host, motion);
      return motion;
    }
    const layer = layerOf(host);
    const style = win.getComputedStyle(layer);
    /* Ещё не погасшее пятно догоняет курсор со своего места, а не перепрыгивает */
    const spot = Number(style.opacity) > 0 ? lastSpots.get(layer) ?? null : null;
    return { host, layer, spot, drawnAt: null, follow: milliseconds(style.getPropertyValue('--motion-follow')) };
  };

  const track = (event) => {
    const host = allowed(event) ? event.target.closest?.(HOSTS) : null;
    if (!host) {
      leave();
      return;
    }
    if (active?.host !== host) {
      leave();
      active = enter(host);
    }
    active.pointer = { x: event.clientX, y: event.clientY };
    schedule();
  };

  root.addEventListener('pointerover', track, { passive: true });
  root.addEventListener('pointermove', track, { passive: true });
  root.addEventListener('pointerout', (event) => { if (!event.relatedTarget) leave(); }, { passive: true });
}
