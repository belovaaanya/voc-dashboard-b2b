import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markSample } from '../site/js/core/anomalies.js';
import {
  CRITICAL_DROP_ALPHA, CRITICAL_DROP_FDR, CRITICAL_DROP_MIN_WINDOW_RATINGS, CRITICAL_DROP_Z, dropTail, dropVerdicts,
  dropVerdictsAcross, hasDropWindow,
} from '../site/js/core/critical-drop.js';
import { benjaminiHochberg, normalTail } from '../site/js/core/significance.js';

/* marks({ 5: 95, 4: 5 }) — день из 95 пятёрок и 5 четвёрок */
const marks = (spec) => Object.entries(spec).flatMap(([mark, count]) => Array(count).fill(Number(mark)));
const day = (spec) => markSample(marks(spec));
const window = (spec, length = 10) => Array.from({ length }, () => day(spec));
const verdictOf = (history, last) => dropVerdicts([...history, last]).at(-1);
const windowCounts = (history) => history.reduce((pool, sample) => {
  for (const mark of [1, 2, 3, 4, 5]) pool.counts[mark] += sample.counts[mark];
  return pool;
}, { counts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } });

test('D-62 точная вероятность совпадает с полным перебором', () => {
  const counts = { 1: 2, 2: 1, 3: 3, 4: 4, 5: 90 };
  const ratings = 100;
  const share = (mark) => (counts[mark] + 0.5) / (ratings + 2.5);
  const all = [1, 2, 3, 4, 5];
  for (const lost of [1, 2, 4, 7, 12]) {
    let brute = 0;
    for (const a of all) for (const b of all) for (const c of all) {
      if (15 - a - b - c >= lost) brute += share(a) * share(b) * share(c);
    }
    assert.ok(Math.abs(dropTail(counts, ratings, 3, lost) - brute) < 1e-12, `потеряно ${lost}`);
  }
  assert.equal(dropTail(counts, ratings, 3, 0), 1, 'без потерь падения нет');
});

test('D-62 одна четвёрка среди пятёрок не снижение', () => {
  const verdict = verdictOf(window({ 5: 40 }), day({ 5: 33, 4: 1 }));
  assert.equal(verdict.direction, null);
  assert.ok(verdict.value < verdict.mean, 'VOC дня ниже окна, но это не снижение');
});

test('D-62 малый день: падение большое, но случайное, снижением не считается', () => {
  const history = window({ 5: 88, 4: 5, 3: 3, 2: 2, 1: 2 });
  assert.equal(verdictOf(history, day({ 5: 9, 1: 1 })).direction, null, 'одна единица на 10 оценок');
});

test('D-62 настоящее падение находится; граница значимости проверена с двух сторон', () => {
  const history = window({ 5: 88, 4: 5, 3: 3, 2: 2, 1: 2 });
  const fell = verdictOf(history, day({ 5: 60, 4: 10, 3: 10, 2: 10, 1: 10 }));
  assert.equal(fell.direction, 'below');
  assert.equal(fell.streak, 1);
  assert.equal(fell.windowValues, 10);
  assert.ok(Math.abs(fell.mean - 4.75) < 1e-9, 'база — средняя всех оценок окна');
  assert.ok(fell.delta < 0);

  const { counts } = history.reduce((pool, sample) => {
    for (const mark of [1, 2, 3, 4, 5]) pool.counts[mark] += sample.counts[mark];
    return pool;
  }, { counts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } });
  assert.ok(dropTail(counts, 1000, 100, 100) < CRITICAL_DROP_ALPHA, 'positive control: вероятность ниже порога');
  assert.ok(dropTail(counts, 1000, 100, 27) > CRITICAL_DROP_ALPHA, 'обычный день выше порога');
  assert.equal(verdictOf(history, day({ 5: 88, 4: 5, 3: 3, 2: 2, 1: 2 })).direction, null);
});

test('D-62 значимое падение меньше 0,1 не показывается', () => {
  const history = window({ 5: 4900, 4: 100 });
  const small = verdictOf(history, day({ 5: 4600, 4: 400 }));
  assert.ok(Math.abs(small.delta) < 0.1, 'падение меньше порога');
  assert.equal(small.direction, null);
  const large = verdictOf(history, day({ 5: 4300, 4: 700 }));
  assert.ok(Math.abs(large.delta) >= 0.1, 'positive control: падение выше порога');
  assert.equal(large.direction, 'below');
});

test('D-62 граница падения 0,1 включительно и без двоичного шума', () => {
  const history = window({ 5: 100 });
  const boundary = verdictOf(history, day({ 5: 900, 4: 100 }));
  assert.ok(Math.abs(boundary.delta + 0.1) < 1e-9);
  assert.equal(boundary.direction, 'below');
});

test('D-62 меньше 30 оценок в окне вердикта о снижении нет', () => {
  const lastBelow = CRITICAL_DROP_MIN_WINDOW_RATINGS - 1;
  const fall = day({ 1: 100 });
  const thin = [day({ 5: lastBelow - 1 }), day({ 5: 1 })];
  assert.equal(verdictOf(thin, fall).direction, null);
  const enough = [day({ 5: lastBelow }), day({ 5: 1 })];
  assert.equal(verdictOf(enough, fall).direction, 'below', 'positive control: на границе окно уже достаточно');
});

test('D-62 большой день считается нормальным приближением и не падает на ровном окне', () => {
  const allFives = verdictOf(window({ 5: 100 }), day({ 5: 700, 1: 300 }));
  assert.equal(allFives.direction, 'below', 'окно без разброса не прячет падение большого дня');
  const history = window({ 5: 88, 4: 5, 3: 3, 2: 2, 1: 2 });
  assert.equal(verdictOf(history, day({ 5: 880, 4: 50, 3: 30, 2: 20, 1: 20 })).direction, null, 'ровный большой день');
  assert.equal(verdictOf(history, day({ 5: 700, 4: 100, 3: 100, 2: 50, 1: 50 })).direction, 'below');
});

test('D-62 разброс дней окна сверх случайного поднимает порог большого дня', () => {
  const stable = window({ 5: 900, 4: 100 });
  const unstable = Array.from({ length: 10 }, (_, index) => day(index % 2 ? { 5: 980, 4: 20 } : { 5: 820, 4: 180 }));
  const fall = day({ 5: 750, 4: 250 });
  assert.equal(verdictOf(stable, fall).direction, 'below', 'positive control: на ровном окне падение значимо');
  assert.equal(verdictOf(unstable, fall).direction, null, 'такой разброс бывает и без событий');
});

test('D-62 база — средняя всех оценок окна, а не среднее дневных значений', () => {
  const verdict = verdictOf([day({ 5: 90 }), day({ 1: 10 })], day({ 5: 10 }));
  assert.ok(Math.abs(verdict.mean - 4.6) < 1e-9, `средняя оценок 4,6, а не 3: ${verdict.mean}`);
});

test('D-62 порог большого дня проверен с двух сторон: z, вклад окна и нижняя граница множителя', () => {
  const history = window({ 5: 88, 4: 5, 3: 3, 2: 2, 1: 2 });
  const fours = (lost) => verdictOf(history, day({ 5: 301 - lost, 4: lost })).direction;
  assert.equal(fours(111), null, 'z чуть ниже 2,326; ровное окно не обнуляет ошибку, а N входит в неё');
  assert.equal(fours(112), 'below', 'z чуть выше 2,326');
});

test('J-92 на границе 300 и 301 оценки дня правило не скачет', () => {
  /* Малое окно: на обеих сторонах границы его неопределённость учитывается одинаково */
  const history = window({ 5: 18, 4: 1, 2: 1 });
  assert.equal(verdictOf(history, day({ 5: 201, 4: 99 })).direction, null, '300 оценок');
  assert.equal(verdictOf(history, day({ 5: 202, 4: 99 })).direction, null, '301 оценка');
  const fall = (extra) => day({ 5: 100 + extra, 3: 100, 1: 100 });
  assert.equal(verdictOf(history, fall(0)).direction, 'below', 'positive control: 300 оценок, настоящее падение');
  assert.equal(verdictOf(history, fall(1)).direction, 'below', 'positive control: 301 оценка, настоящее падение');
});

test('J-92 снижение не держится на одной оценке', () => {
  const fives = window({ 5: 50 });
  assert.equal(verdictOf(fives, day({ 1: 1 })).direction, null, 'день из одной единицы');
  assert.equal(verdictOf(fives, day({ 5: 1, 4: 1 })).direction, null, 'одна четвёрка на дне из двух оценок');
  assert.equal(verdictOf(window({ 5: 500 }), day({ 5: 1, 4: 1 })).direction, null, 'и на большом окне из пятёрок');
  assert.equal(verdictOf(window({ 5: 45, 4: 3, 3: 1, 2: 1 }), day({ 1: 1 })).direction, null, 'и на обычном окне');
  assert.equal(verdictOf(window({ 5: 500 }), day({ 5: 1, 1: 2 })).direction, 'below', 'positive control: две низкие оценки уже не случайность');
});

test('J-92 порог вероятности малого дня проверен с двух сторон', () => {
  assert.equal(CRITICAL_DROP_ALPHA, 0.01, 'порог закреплён числом: ниже он берётся из этой константы');
  const history = window({ 5: 88, 4: 5, 3: 3, 2: 2, 1: 2 });
  const { counts } = windowCounts(history);
  /* Без самой низкой оценки остаётся 39 оценок и lost − 4 потерянных баллов */
  let lost = 1;
  while (dropTail(counts, 1000, 39, lost) >= CRITICAL_DROP_ALPHA) lost += 1;
  const threshold = lost + 4;
  const withLost = (points) => day({ 5: 40 - 1 - (points - 4), 4: points - 4, 1: 1 });
  assert.equal(verdictOf(history, withLost(threshold)).direction, 'below', `потеряно ${threshold}: вероятность ниже порога`);
  assert.equal(verdictOf(history, withLost(threshold - 1)).direction, null, `потеряно ${threshold - 1}: уже выше порога`);
});

test('J-92 длинное падение на большом разрезе не обрывается: идущая серия не считается обычным разбросом', () => {
  for (const scale of [1, 3, 10, 30]) {
    const flat = { 5: 88 * scale, 4: 5 * scale, 3: 3 * scale, 2: 2 * scale, 1: 2 * scale };
    const crash = { 5: 60 * scale, 4: 10 * scale, 3: 10 * scale, 2: 10 * scale, 1: 10 * scale };
    const verdicts = dropVerdicts([...window(flat), ...window(crash, 6)]).slice(10);
    assert.deepEqual(verdicts.map(({ streak }) => streak), [1, 2, 3, 4, 5, 6], `${100 * scale} оценок в день`);
  }
});

test('J-92 база окна сползает: уровень, державшийся всё окно, снижением не остаётся', () => {
  const flat = { 5: 880, 4: 50, 3: 30, 2: 20, 1: 20 };
  const crash = { 5: 600, 4: 100, 3: 100, 2: 100, 1: 100 };
  const verdicts = dropVerdicts([...window(flat), ...window(crash, 12)]).slice(10);
  assert.equal(verdicts[0].direction, 'below');
  assert.equal(verdicts.at(-1).direction, null, 'новый уровень стал обычным: окно целиком на нём');
});

test('J-92 обычный разброс дней поднимает порог и малого дня, большой день упирается в него', () => {
  const unstable = Array.from({ length: 10 }, (_, index) => day(index % 2 ? { 5: 290, 4: 10 } : { 5: 240, 4: 60 }));
  const stable = window({ 5: 265, 4: 35 });
  const fall = day({ 5: 220, 4: 80 });
  assert.equal(verdictOf(stable, fall).direction, 'below', 'positive control: на ровном окне значимо');
  assert.equal(verdictOf(unstable, fall).direction, null, '300 оценок: такой день бывает и без событий');
});

test('J-92 повторяющаяся просадка — обычный разброс разреза и не зависит от дня начала ряда', () => {
  const high = { 5: 800, 4: 200 };
  const low = { 5: 500, 4: 500 };
  for (const phase of [0, 1, 2, 3, 4]) {
    const series = Array.from({ length: 40 }, (_, index) => day((index + phase) % 5 === 0 ? low : high));
    const flagged = dropVerdicts(series).slice(20).filter((verdict) => verdict?.direction).length;
    assert.equal(flagged, 0, `каждый пятый день ниже, сдвиг ${phase}`);
  }
  const saw = Array.from({ length: 30 }, (_, index) => day(index < 2 || index % 2 === 0 ? high : low));
  assert.equal(dropVerdicts(saw).slice(14).filter((verdict) => verdict?.direction).length, 0, 'пила с двух верхних дней');
});

test('J-92 пропуск дня не обрывает исключение идущей серии из разброса', () => {
  const flat = { 5: 880, 4: 50, 3: 30, 2: 20, 1: 20 };
  const crash = { 5: 600, 4: 100, 3: 100, 2: 100, 1: 100 };
  const verdicts = dropVerdicts([...window(flat), day(crash), day(crash), null, day(crash), day(crash)]);
  assert.equal(verdicts[12], null);
  assert.equal(verdicts[13].direction, 'below');
  assert.equal(verdicts[14].direction, 'below', 'дни до пропуска не стали обычным разбросом');
  assert.equal(verdicts[13].streak, 1, 'серия для показа пропуском обрывается');
});

test('J-92 разброс дней считается методом моментов: Q, C и k − 1 закреплены независимым расчётом', () => {
  const history = Array.from({ length: 10 }, (_, index) => day(index % 3 === 0 ? { 5: 700, 4: 300 } : index % 3 === 1 ? { 5: 850, 4: 150 } : { 5: 400, 4: 100 }));
  const last = day({ 5: 300, 4: 200 });
  const verdict = verdictOf(history, last);
  const counts = windowCounts(history).counts;
  const ratings = Object.values(counts).reduce((total, count) => total + count, 0);
  const mean = Object.entries(counts).reduce((total, [mark, count]) => total + mark * count, 0) / ratings;
  const sample = Object.entries(counts).reduce((total, [mark, count]) => total + count * (mark - mean) ** 2, 0) / (ratings - 1);
  const shares = Object.entries(counts).map(([mark, count]) => [Number(mark), (count + 0.5) / (ratings + 2.5)]);
  const smoothedMean = shares.reduce((total, [mark, share]) => total + mark * share, 0);
  const sigma = Math.max(sample, shares.reduce((total, [mark, share]) => total + share * (mark - smoothedMean) ** 2, 0));
  const weights = history.map(({ n }) => n / sigma);
  const sumW = weights.reduce((a, b) => a + b, 0);
  const center = history.reduce((total, { mean: value }, index) => total + weights[index] * value, 0) / sumW;
  const q = history.reduce((total, { mean: value }, index) => total + weights[index] * (value - center) ** 2, 0);
  const c = sumW - weights.reduce((a, b) => a + b * b, 0) / sumW;
  const tau = Math.max(0, (q - (history.length - 1)) / c);
  assert.ok(tau > 0, 'positive control: разброс есть');
  const expected = (last.mean - mean) / Math.sqrt(sigma / last.n + sigma / ratings + tau);
  assert.ok(Math.abs(verdict.deviation - expected) < 1e-9, `${verdict.deviation} против ${expected}`);
});

test('J-92 порог z стоит ровно на 2,326', () => {
  const history = window({ 5: 9, 4: 1 });
  const results = [];
  for (let lost = 500; lost < 4500; lost += 4) {
    const verdict = verdictOf(history, day({ 5: 5000 - lost, 4: lost }));
    if (verdict.delta <= -0.1) results.push(verdict);
  }
  const below = results.filter((verdict) => verdict.direction);
  assert.ok(below.length > 0 && below.length < results.length, 'positive control: обе стороны порога пройдены');
  for (const verdict of results) assert.equal(Boolean(verdict.direction), verdict.deviation < -CRITICAL_DROP_Z);
  const edge = Math.max(...below.map((verdict) => verdict.deviation));
  const other = Math.min(...results.filter((verdict) => !verdict.direction).map((verdict) => verdict.deviation));
  assert.ok(edge < -2.32 && other > -2.33, `граница между ${edge} и ${other}`);
});

test('J-92 дисперсия малого окна не ниже сглаженной', () => {
  const small = [day({ 5: 19, 4: 1 }), day({ 5: 19, 4: 1 })];
  assert.equal(verdictOf(small, day({ 5: 2550, 4: 450 })).direction, null, 'окно из 40 оценок не отличает 15 % четвёрок от случая');
  assert.equal(verdictOf(small, day({ 5: 1500, 1: 1500 })).direction, 'below', 'positive control');
});

test('J-92 точная вероятность работает ровно до 300 оценок дня', () => {
  /* Оценки дня скошены: по средней и σ день значим, а точный счёт такой день считает обычным */
  const history = window({ 5: 96, 4: 1, 1: 3 });
  const skew = (extra) => day({ 5: 300 - 34 - 10 + extra, 4: 34, 1: 10 });
  const at300 = verdictOf(history, skew(0));
  const at301 = verdictOf(history, skew(1));
  assert.ok(at300.deviation < -CRITICAL_DROP_Z && at301.deviation < -CRITICAL_DROP_Z, `оба дня проходят z: ${at300.deviation}, ${at301.deviation}`);
  assert.equal(at300.direction, null, '300 оценок: решает точный счёт');
  assert.equal(at301.direction, 'below', '301 оценка: только z');
});

test('J-92 рецидив в пределах окна после серии от трёх дней отмечается', () => {
  const flat = { 5: 880, 4: 50, 3: 30, 2: 20, 1: 20 };
  const crash = { 5: 600, 4: 100, 3: 100, 2: 100, 1: 100 };
  const verdicts = dropVerdicts([...window(flat), ...window(crash, 3), ...window(flat, 2), ...window(crash, 3)]).slice(10);
  assert.deepEqual(verdicts.slice(0, 3).map(({ streak }) => streak), [1, 2, 3], 'первая авария');
  assert.deepEqual(verdicts.slice(3, 5).map(({ direction }) => direction), [null, null], 'пауза');
  assert.deepEqual(verdicts.slice(5).map(({ streak }) => streak), [1, 2, 3], 'вторая авария');
});

test('D-62 серия, пропуск и нехватка истории', () => {
  const history = window({ 5: 88, 4: 5, 3: 3, 2: 2, 1: 2 });
  const fall = day({ 5: 60, 4: 10, 3: 10, 2: 10, 1: 10 });
  const verdicts = dropVerdicts([...history, fall, fall, null, fall]);
  assert.equal(verdicts[10].streak, 1);
  assert.equal(verdicts[11].streak, 2);
  assert.equal(verdicts[12], null, 'день без оценок — вердикта нет');
  assert.equal(verdicts[13].streak, 1, 'пропуск обрывает серию');
  assert.deepEqual(dropVerdicts([day({ 5: 100 }), fall]), [null, null], 'нужно минимум два дня окна');
});

test('D-62 окно — предыдущие дни: сам день и дни старше окна не участвуют', () => {
  const low = day({ 1: 100 });
  const fives = window({ 5: 100 });
  const old = verdictOf([low, low, ...fives], day({ 5: 100 }));
  assert.equal(old.mean, 5);
  assert.equal(old.windowValues, 10);
  assert.equal(dropVerdicts([...fives, low])[10].mean, 5);
});

test('J-93 hasDropWindow совпадает с вердиктом: 30 оценок в двух днях, день без оценок окна не имеет', () => {
  const drop = day({ 1: 40 });
  const calm = (ratings) => day({ 5: ratings });
  assert.equal(verdictOf([calm(15), calm(14)], drop).direction, null, 'без окна снижения нет даже при резком падении');
  assert.equal(hasDropWindow([calm(15), calm(14), drop], 2), false);
  assert.equal(verdictOf([calm(15), calm(15)], drop).direction, 'below', 'positive control: при 30 оценках то же падение отмечено');
  assert.equal(hasDropWindow([calm(15), calm(15), drop], 2), true);
  assert.equal(hasDropWindow([calm(40), drop], 1), false, 'один день окна — мало');
  assert.equal(hasDropWindow([calm(15), calm(15), null], 2), false, 'день без оценок не оценивается');
  const beyond = [calm(30), ...Array.from({ length: 10 }, () => calm(1)), drop];
  assert.equal(hasDropWindow(beyond, 11), false, 'день за пределами десяти дней окна не считается');
  assert.equal(hasDropWindow(beyond, 11, 11), true, 'positive control: шире окно — есть опора');
});

test('нормальный хвост: p(Z ≥ 2,32635) ≈ 1 %, симметрия и края', () => {
  assert.ok(Math.abs(normalTail(CRITICAL_DROP_Z) - CRITICAL_DROP_ALPHA) < 1e-6, 'порог z и α согласованы');
  assert.ok(Math.abs(normalTail(0) - 0.5) < 1e-7);
  assert.ok(Math.abs(normalTail(-1.96) - 0.975) < 1e-5);
  assert.ok(normalTail(10) < 1e-20 && normalTail(10) >= 0);
});

test('Бенджамини — Хохберг: порог — наибольшее p_(k) ≤ k/m · α', () => {
  assert.equal(benjaminiHochberg([0.005], 0.01), 0.005, 'одна проверка — обычный порог α');
  assert.equal(benjaminiHochberg([0.005, 1, 1, 1], 0.01), -1, '0,005 > 1/4 · 1 %');
  assert.equal(benjaminiHochberg([0.001, 0.004, 1, 1], 0.01), 0.004, '0,004 ≤ 2/4 · 1 % тянет за собой 0,001');
  assert.equal(benjaminiHochberg([], 0.01), -1);
});

/* Пограничное падение: значимо само по себе, но не среди десятков проверенных в тот же день разрезов */
function borderline() {
  const flat = { 5: 880, 4: 50, 3: 30, 2: 20, 1: 20 };
  /* 400 оценок дня в долях окна; пятёрки по одной заменяются единицами до первого значимого падения */
  for (let moved = 0; moved < 200; moved += 1) {
    const last = day({ 5: 352 - moved, 4: 20, 3: 12, 2: 8, 1: 8 + moved });
    const verdict = verdictOf(window(flat), last);
    if (verdict?.direction) return { flat, last, verdict };
  }
  throw new Error('пограничный день не найден');
}

test('поправка на разрезы дня: пограничное падение не проходит среди многих проверенных, сильное — проходит', () => {
  const { flat, last, verdict } = borderline();
  assert.equal(verdict.direction, 'below', 'positive control: один ряд — снижение');
  assert.ok(normalTail(-verdict.deviation) > CRITICAL_DROP_FDR / 60, 'p выше порога для 60 проверок');
  const target = [...window(flat), last];
  /* Спокойные ряды разные: одинаковые ряды считаются одним разрезом */
  const calm = Array.from({ length: 59 }, (_, at) => [...window({ ...flat, 5: 880 + at }), day({ ...flat, 5: 880 + at })]);
  const [crowded] = dropVerdictsAcross([target, ...calm]);
  assert.equal(crowded.at(-1).direction, null, 'среди 60 разрезов дня пограничное падение — не снижение');
  assert.ok(Math.abs(crowded.at(-1).deviation - verdict.deviation) < 1e-12, 'отклонение то же — меняется только порог');

  const crash = [...window(flat), day({ 5: 200, 4: 50, 3: 50, 2: 50, 1: 50 })];
  const [strong] = dropVerdictsAcross([crash, ...calm]);
  assert.equal(strong.at(-1).direction, 'below', 'сильное падение проходит и с поправкой');

  const copies = dropVerdictsAcross(Array.from({ length: 60 }, () => target));
  assert.ok(copies.every((verdicts) => verdicts.at(-1).direction === 'below'), 'шестьдесят одинаковых рядов — один разрез: поправки нет');
  assert.equal(copies[0], copies[59], 'одинаковые ряды получают общий вердикт');
});

test('порог дня не выше порога разреза: p между 1 % и 5 % не проходит и у единственного разреза', () => {
  assert.equal(CRITICAL_DROP_FDR, 0.05);
  /* Разброс оценок большой: падение на 0,1 и больше ещё не значимо на 1 % */
  const flat = { 5: 600, 4: 100, 3: 100, 2: 100, 1: 100 };
  const near = [];
  for (let moved = 0; moved < 200 && !near.length; moved += 1) {
    const last = day({ 5: 240 - moved, 4: 40, 3: 40, 2: 40, 1: 40 + moved });
    const verdict = verdictOf(window(flat), last);
    const p = normalTail(-verdict.deviation);
    if (p < CRITICAL_DROP_FDR && p > CRITICAL_DROP_ALPHA && -verdict.delta >= 0.1) near.push(verdict);
  }
  assert.ok(near.length, 'пограничный день с p между 1 % и 5 % найден');
  assert.equal(near[0].direction, null);
});

test('поправка: один ряд — тот же вердикт, что и раньше; ряды без окна в 30 оценок в число проверок не входят', () => {
  const { flat, last } = borderline();
  const target = [...window(flat), last];
  assert.deepEqual(dropVerdictsAcross([target])[0], dropVerdicts(target));
  const thin = Array.from({ length: 59 }, (_, at) => [...window({ 5: 2 }), day({ 5: 1, 1: at + 1 })]);
  assert.ok(thin.every((samples) => !hasDropWindow(samples, 10)), 'окно меньше 30 оценок');
  const [alone] = dropVerdictsAcross([target, ...thin]);
  assert.equal(alone.at(-1).direction, 'below', 'непроверяемые разрезы порог не ужесточают');
});

test('в поправку уходит настоящее p малого дня: заниженное нормальное p не поднимает порог для других разрезов', () => {
  /* Большой разрез: нормальное p меньше 1 %, но не проходит 1/10 · 5 % без «помощи» малых разрезов */
  const big = [...window({ 5: 360, 1: 40 }), day({ 5: 345, 1: 55 })];
  const pBig = normalTail(-dropVerdicts(big).at(-1).deviation);
  assert.ok(pBig < CRITICAL_DROP_ALPHA && pBig > CRITICAL_DROP_FDR / 10, `p большого разреза ${pBig}`);
  /* Малые разрезы: нормальное p чуть выше 1 %, точное без худшей оценки — в разы больше */
  const small = [1, 2, 3].map((fours) => [...window({ 5: 8, 4: 1, 1: 1 }), day({ 5: 2, 4: fours, 1: 2 })]);
  const calm = Array.from({ length: 6 }, (_, at) => [...window({ 5: 50 + at, 4: 5 }), day({ 5: 50 + at, 4: 5 })]);
  const [verdicts] = dropVerdictsAcross([big, ...small, ...calm]);
  assert.equal(verdicts.at(-1).direction, null, 'большой разрез не отмечается за счёт заниженных p малых');
  const [alone] = dropVerdictsAcross([big, calm[0]]);
  assert.equal(alone.at(-1).direction, 'below', 'positive control: среди двух проверок он проходит');
});
