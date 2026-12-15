import { milliseconds } from '../ui/motion.js';

const LEAN_HOST = 'pointer-lean-host';
const CORNER = 'pointer-lean-host--corner';
const MOUSE = '(hover: hover) and (pointer: fine)';
const REDUCED = ['(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)'];
const SETTLED = 0.5;
const LONGEST_FRAME = 50;
const HOME = { x: 0, y: 0 };
/* Угол тянется к курсору на эту долю пути и дальше своего предела не уходит */
const CORNER_PULL = 0.2;

/** Шаг к цели за `elapsed` мс: доля пути не зависит от частоты кадров. */
export function followStep(current, target, elapsed, follow) {
  if (!(follow > 0) || Math.abs(target - current) < SETTLED) return target;
  return current + (target - current) * (1 - Math.exp(-elapsed / follow));
}

/** Сдвиг свечения нижнего левого угла к курсору: не дальше `reach` вправо и вверх и никогда за кромку карточки. */
export function cornerLean(pointer, box, reach) {
  const towards = (distance) => Math.min(Math.max(distance, 0) * CORNER_PULL, reach);
  return { x: towards(pointer.x - box.left), y: -towards(box.top + box.height - pointer.y) };
}

/* Купол — сдвиг от своего места у середины нижней кромки */
function targetOf({ pointer, reach }, box) {
  if (reach !== null) return cornerLean(pointer, box, reach);
  return { x: pointer.x - box.left - box.width / 2, y: pointer.y - box.top - box.height };
}

/**
 * Отклик карточки на курсор, один обработчик на страницу: свечение самой карточки `.pointer-lean-host` тянется к курсору
 * и возвращается на место; с `--corner` — угол, в пределах `--pointer-lean-reach`.
 */
export function pointerGlow(root = document, win = globalThis) {
  if (typeof win.matchMedia !== 'function') return;
  const mouse = win.matchMedia(MOUSE);
  const reduced = REDUCED.map((query) => win.matchMedia(query));
  const still = () => reduced.some(({ matches }) => matches);
  const allowed = (event) => event.pointerType === 'mouse' && mouse.matches && !still();

  const leaning = new Map();
  let active = null;
  let frame = 0;

  const step = (motion, target, now, follow) => {
    const elapsed = Math.min(LONGEST_FRAME, now - (motion.drawnAt ?? now));
    const from = motion.spot;
    motion.spot = { x: followStep(from.x, target.x, elapsed, follow), y: followStep(from.y, target.y, elapsed, follow) };
    motion.host.style.setProperty('--pointer-lean-x', `${motion.spot.x}px`);
    motion.host.style.setProperty('--pointer-lean-y', `${motion.spot.y}px`);
    const moving = motion.spot.x !== target.x || motion.spot.y !== target.y;
    motion.drawnAt = moving ? now : null;
    return moving;
  };

  const draw = (now) => {
    frame = 0;
    let moving = false;
    if (active) moving = step(active, targetOf(active, active.host.getBoundingClientRect()), now, active.follow);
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
    active.drawnAt = null;
    active = null;
    schedule();
  };

  const enter = (host) => {
    const style = win.getComputedStyle(host);
    const motion = leaning.get(host) ?? { host, spot: { ...HOME } };
    Object.assign(motion, {
      reach: host.classList.contains(CORNER) ? parseFloat(style.getPropertyValue('--pointer-lean-reach')) || 0 : null,
      follow: milliseconds(style.getPropertyValue('--motion-follow')),
      back: milliseconds(style.getPropertyValue('--motion-return')),
      drawnAt: null,
    });
    leaning.set(host, motion);
    return motion;
  };

  const track = (event) => {
    const host = allowed(event) ? event.target.closest?.(`.${LEAN_HOST}`) : null;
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
