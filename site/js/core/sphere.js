/* Геометрия графа на единичной сфере: укладка точек, дуги, поворот и перспектива */

const LAYOUT_STEPS = 300;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const CAMERA = 3.6;
export const MAX_PITCH = 1.3;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => {
  const length = Math.hypot(...a) || 1;
  return a.map((value) => value / length);
};

/**
 * Связанные точки сближаются, остальные расталкиваются. Старт — равномерная спираль без случайности:
 * один срез всегда даёт одну картину. `edges` — `[индекс, индекс, вес]`.
 */
export function sphereLayout(count, edges) {
  const points = Array.from({ length: count }, (_, index) => {
    const y = 1 - (2 * (index + 0.5)) / count;
    const radius = Math.sqrt(1 - y * y);
    return [radius * Math.cos(index * GOLDEN_ANGLE), y, radius * Math.sin(index * GOLDEN_ANGLE)];
  });
  for (let step = 0; step < LAYOUT_STEPS; step += 1) {
    const reach = 0.06 * (1 - step / LAYOUT_STEPS) + 0.002;
    const forces = points.map(() => [0, 0, 0]);
    for (let a = 0; a < count; a += 1) {
      for (let b = a + 1; b < count; b += 1) {
        const away = points[a].map((value, axis) => value - points[b][axis]);
        const square = Math.max(0.02, dot(away, away));
        const push = 0.12 / (square * Math.sqrt(square));
        away.forEach((value, axis) => { forces[a][axis] += value * push; forces[b][axis] -= value * push; });
      }
    }
    for (const [a, b, weight] of edges) {
      points[a].forEach((value, axis) => {
        const pull = (points[b][axis] - value) * weight;
        forces[a][axis] += pull;
        forces[b][axis] -= pull;
      });
    }
    points.forEach((point, index) => {
      const length = Math.hypot(...forces[index]) || 1;
      const move = (Math.min(1, length * 0.2) * reach) / length;
      points[index] = unit(point.map((value, axis) => value + forces[index][axis] * move));
    });
  }
  return points;
}

/** Точки дуги большого круга от `from` до `to` включительно. */
export function arcBetween(from, to, steps = 20) {
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(from, to))));
  const sine = Math.sin(angle);
  return Array.from({ length: steps + 1 }, (_, index) => {
    const t = index / steps;
    const [a, b] = sine < 1e-4 ? [1 - t, t] : [Math.sin((1 - t) * angle) / sine, Math.sin(t * angle) / sine];
    return unit(from.map((value, axis) => value * a + to[axis] * b));
  });
}

/** Экран после поворота: x вправо, y вниз в долях радиуса, z > 0 — ближняя сторона. */
export function projectPoint([x, y, z], { yaw, pitch }) {
  const across = x * Math.cos(yaw) + z * Math.sin(yaw);
  const depth = z * Math.cos(yaw) - x * Math.sin(yaw);
  const up = y * Math.cos(pitch) - depth * Math.sin(pitch);
  const near = y * Math.sin(pitch) + depth * Math.cos(pitch);
  const scale = CAMERA / (CAMERA - near);
  return { x: across * scale, y: -up * scale, z: near, scale };
}

export const clampPitch = (pitch) => Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch));

/** Поворот, при котором точка смотрит на зрителя; `yaw` — ближайший к текущему, чтобы не крутить лишний оборот. */
export function facing([x, y, z], from = { yaw: 0 }) {
  const yaw = Math.atan2(-x, z);
  const turns = Math.round((from.yaw - yaw) / (2 * Math.PI));
  return { yaw: yaw + turns * 2 * Math.PI, pitch: clampPitch(Math.atan2(y, Math.hypot(x, z))) };
}
