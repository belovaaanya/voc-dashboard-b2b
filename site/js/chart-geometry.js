/* Шкала Y в сотых: круглый шаг из ряда, не больше семи подписей (B-01) */
const STEPS = [5, 10, 20, 25, 50, 100];
const MAX_TICKS = 7;
const MIN_SPAN = 20;
const SCALE = { min: 100, max: 500 };

function shown(value) {
  return Math.round(value * 100) / 100;
}

const hundredths = (value) => Math.round(value * 1e4) / 100;

function domainForStep(low, high, step) {
  let min = Math.max(SCALE.min, Math.floor(low / step) * step);
  let max = Math.min(SCALE.max, Math.ceil(high / step) * step);
  while (max - min < MIN_SPAN) {
    if (min > SCALE.min) min -= step;
    if (max < SCALE.max) max += step;
  }
  return { min, max };
}

export function chartDomain(current, previous = [], plan = null) {
  const values = [...current, ...previous]
    .map(({ voc }) => voc)
    .filter((value) => Number.isFinite(value));
  if (Number.isFinite(plan?.min)) values.push(plan.min);
  if (Number.isFinite(plan?.max)) values.push(plan.max);
  if (!values.length) return { min: 1, max: 5, ticks: [1, 2, 3, 4, 5] };

  const low = Math.floor(hundredths(Math.min(...values)));
  const high = Math.ceil(hundredths(Math.max(...values)));
  const step = STEPS.find((candidate) => {
    const { min, max } = domainForStep(low, high, candidate);
    return (max - min) / candidate + 1 <= MAX_TICKS;
  });
  const { min, max } = domainForStep(low, high, step);

  const ticks = [];
  for (let value = min; value <= max; value += step) ticks.push(value / 100);
  return { min: min / 100, max: max / 100, ticks };
}

export function plotPoints(series, { width, height, min, max }) {
  const last = Math.max(1, series.length - 1);
  return series.map(({ voc }, index) => ({
    index,
    x: shown(series.length === 1 ? width / 2 : (index / last) * width),
    y: Number.isFinite(voc) ? shown(height - ((voc - min) / (max - min)) * height) : null,
    value: Number.isFinite(voc) ? voc : null,
  }));
}

/* Контрольная точка в пределах сегмента: кривая не рисует экстремум, которого нет в данных, и не выходит за шкалу */
const withinSegment = (y, start, end) => Math.min(Math.max(y, Math.min(start.y, end.y)), Math.max(start.y, end.y));

function pathForRun(run) {
  if (run.length === 1) return `M ${run[0].x} ${run[0].y}`;
  let path = `M ${run[0].x} ${run[0].y}`;

  for (let index = 0; index < run.length - 1; index += 1) {
    const before = run[index - 1] ?? run[index];
    const start = run[index];
    const end = run[index + 1];
    const after = run[index + 2] ?? end;
    const control1 = {
      x: shown(start.x + (end.x - before.x) / 6),
      y: shown(withinSegment(start.y + (end.y - before.y) / 6, start, end)),
    };
    const control2 = {
      x: shown(end.x - (after.x - start.x) / 6),
      y: shown(withinSegment(end.y - (after.y - start.y) / 6, start, end)),
    };
    path += ` C ${control1.x} ${control1.y} ${control2.x} ${control2.y} ${end.x} ${end.y}`;
  }
  return path;
}

function continuousRuns(points) {
  const runs = [];
  let run = [];
  for (const point of points) {
    if (point.y === null) {
      if (run.length) runs.push(run);
      run = [];
    } else {
      run.push(point);
    }
  }
  if (run.length) runs.push(run);
  return runs;
}

export function linePaths(points) {
  return continuousRuns(points).map(pathForRun);
}

export function areaPaths(points, baseline) {
  return continuousRuns(points).map((run) => {
    const first = run[0];
    const last = run.at(-1);
    return `${pathForRun(run)} L ${last.x} ${baseline} L ${first.x} ${baseline} Z`;
  });
}

/* Пропуск интервала — пунктирный мост между соседними участками: ряд читается одной линией, а пропуск виден (D-54) */
export function gapPaths(points) {
  const runs = continuousRuns(points);
  return runs.slice(1).map((run, index) => {
    const end = runs[index].at(-1);
    return `M ${end.x} ${end.y} L ${run[0].x} ${run[0].y}`;
  });
}

/* Порядок подписей значений: при коллизии остаётся экстремум — сначала минимум и максимум ряда, затем пики и впадины по выраженности */
export function labelOrder(values) {
  const finite = values.filter(Number.isFinite);
  const [min, max] = [Math.min(...finite), Math.max(...finite)];
  const rank = (index) => {
    const value = values[index];
    const previous = Number.isFinite(values[index - 1]) ? values[index - 1] : value;
    const next = Number.isFinite(values[index + 1]) ? values[index + 1] : value;
    const turn = (value >= previous && value >= next) || (value <= previous && value <= next);
    const level = value === min || value === max ? 2 : turn && (value !== previous || value !== next) ? 1 : 0;
    return level * 10 + Math.abs(value - (previous + next) / 2);
  };
  return values.map((_, index) => index)
    .filter((index) => Number.isFinite(values[index]))
    .sort((left, right) => rank(right) - rank(left) || left - right);
}
