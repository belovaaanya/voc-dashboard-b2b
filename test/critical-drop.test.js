import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markSample } from '../site/js/anomalies.js';
import {
  CRITICAL_DROP_ALPHA, CRITICAL_DROP_MIN_WINDOW_RATINGS, dropTail, dropVerdicts,
} from '../site/js/critical-drop.js';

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

test('J-92 порог вероятности малого дня проверен с двух сторон и строгий', () => {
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

test('J-92 длинное падение на большом разрезе не обрывается: отмеченные дни не считаются обычным разбросом', () => {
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
