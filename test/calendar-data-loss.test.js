/* J-191: «Пропажа данных» и «Релизы АБМ» календаря событий */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rating } from './helpers/ratings.js';
import { workingDays } from '../site/js/core/anomalies.js';
import { DATA_LOSS_EVENT, RELEASE_EVENT, detectReleases, eventType } from '../site/js/core/calendar.js';
import { detectDataLoss, lossVerdict, poissonAtMost } from '../site/js/core/data-loss.js';
import { eventDetail } from '../site/js/state/detail-event.js';
import { installFakeDocument } from './fake-dom.js';

installFakeDocument();
const { eventText } = await import('../site/js/blocks/insights.js');

const DAYS = workingDays('2026-04-01', '2026-05-29');
const period = { from: '2026-05-01', to: '2026-05-29' };
const context = { label: (dimension, key) => key, state: { filters: {} } };

/* Поток: каждый рабочий день `perDay(day)` оценок триггера `trigger` */
function flow(trigger, perDay, extra = {}) {
  return DAYS.flatMap((day) => Array.from({ length: perDay(day) }, () => rating({ appeal_date: day, operations: [trigger], ...extra })));
}

test('J-191 poisson tail and verdict: zero after a steady flow is a loss, a quiet day of a thin flow is not', () => {
  assert.ok(Math.abs(poissonAtMost(0, 5) - Math.exp(-5)) < 1e-12);
  assert.equal(poissonAtMost(3, 0), 1);
  assert.ok(poissonAtMost(10, 600) < 1e-12, 'большое среднее не переполняется');
  const steady = [...Array(10).fill(8), 0];
  assert.deepEqual(lossVerdict(steady, 10), { mean: 8 });
  assert.equal(lossVerdict([...Array(10).fill(8), 4], 10), null, 'вдвое меньше — не пропажа');
  assert.equal(lossVerdict([...Array(10).fill(3), 0], 10), null, 'меньше 5 в день — потока нет');
  assert.equal(lossVerdict([40, 40, 0, 0, 0, 0, 0, 0, 0, 0, 0], 10), null, 'всплеск двух дней — не регулярный поток');
  assert.equal(lossVerdict([...Array(9).fill(8), 0], 9), null, 'окно короче 10 рабочих дней не оценивается');
});

test('J-191 a trigger that stops getting ratings SHOULD become one data-loss row with its real start, ongoing to the export end', () => {
  const rows = [
    ...flow('Платежи', (day) => (day >= '2026-05-20' ? 0 : 9)),
    ...flow('Выписка', () => 12),
  ];
  const events = detectDataLoss({ rows, period, channel: 'АБМ', dataEnd: '2026-05-29' });
  const loss = events.filter(({ dimension }) => dimension === 'trigger');
  assert.deepEqual(loss.map(({ key, from, date, streak, full, ongoing }) => [key, from, date, streak, full, ongoing]),
    [['Платежи', '2026-05-20', '2026-05-29', 10, true, true]], 'дни идущей серии в окно не входят, пока серия короче окна — обрыв не обрезается');
  assert.equal(loss[0].kind, DATA_LOSS_EVENT);
  assert.equal(loss[0].before, 9);
  assert.deepEqual(eventType(loss[0]), { label: 'Провал оценок 10 дн', color: 'data-loss' });
  const text = eventText(loss[0], context);
  assert.equal(text.detail, 'Триггер: Платежи · было ≈9 в день, стало нет оценок · продолжается');
  assert.equal(text.date, '20.05–29.05.26');
  assert.ok(events.every(({ key }) => key !== 'Выписка'), 'ровный поток пропажей не бывает');
});

test('J-191 a sharp partial drop counts; a whole-slice outage hides its copies in every cut', () => {
  const partial = flow('Платежи', (day) => (day === '2026-05-15' ? 3 : 30));
  const [drop] = detectDataLoss({ rows: partial, period, channel: 'АБМ', dataEnd: '2026-05-29' }).filter(({ dimension }) => dimension === 'channel');
  assert.deepEqual([drop.date, drop.streak, drop.full, drop.ratings, drop.ongoing], ['2026-05-15', 1, false, 3, false]);
  assert.match(eventText(drop, context).detail, /^Канал целиком · было ≈30 в день, стало 3 в день$/);

  const outage = flow('Платежи', (day) => (day === '2026-05-15' ? 0 : 30), { role: 'Директор', device_os: 'ios', app_version: '1.0' });
  const events = detectDataLoss({ rows: outage, period, channel: 'АБМ', dataEnd: '2026-05-29' });
  assert.deepEqual(events.map(({ dimension }) => dimension), ['channel'], 'триггер, роль, ОС и версия — копии пропажи всего среза');
});

test('J-191 an OS outage is one row; versions are not checked (week 16–22.11); a weekend neither counts nor breaks the series', () => {
  const ios = flow('Платежи', (day) => (day >= '2026-05-14' && day <= '2026-05-19' ? 0 : 10), { device_os: 'ios', app_version: '2.0' });
  const android = flow('Платежи', () => 10, { device_os: 'and', app_version: '2.0' });
  const events = detectDataLoss({ rows: [...ios, ...android], period, channel: 'АБМ', dataEnd: '2026-05-29' });
  const os = events.filter(({ dimension }) => dimension === 'os');
  assert.deepEqual(os.map(({ key, days }) => [key, days]), [['iOS', ['2026-05-14', '2026-05-15', '2026-05-18', '2026-05-19']]]);
  assert.ok(!events.some(({ dimension }) => dimension === 'app_version'), 'версии приложения не проверяются: их смена видна в «Релизах АБМ»');
  assert.deepEqual(eventDetail(os[0], 'АБМ'), { channel: 'АБМ', dimension: 'os', key: 'iOS', days: os[0].days, kind: 'data-loss' });
});

test('J-191 a loss entirely before the period is not shown; one that started before keeps its start', () => {
  const rows = flow('Платежи', (day) => (day >= '2026-04-27' && day <= '2026-04-29' ? 0 : 9));
  assert.deepEqual(detectDataLoss({ rows, period, channel: 'АБМ', dataEnd: '2026-05-29' }), []);
  const ongoing = flow('Платежи', (day) => (day >= '2026-04-28' && day <= '2026-05-05' ? 0 : 9));
  const [event] = detectDataLoss({ rows: ongoing, period, channel: 'АБМ', dataEnd: '2026-05-29' }).filter(({ dimension }) => dimension === 'channel');
  assert.deepEqual([event.from, event.startsBeforePeriod], ['2026-04-28', true], 'серия, начавшаяся до периода, сохраняет начало');
  assert.ok(event.date >= '2026-05-01');
});

const releaseRows = [
  rating({ appeal_date: '2026-04-01', device_os: 'ios', app_version: '1.0' }),
  rating({ appeal_date: '2026-05-06', device_os: 'ios', app_version: '1.1' }),
  rating({ appeal_date: '2026-05-07', device_os: 'ios', app_version: '1.1', mark: 3 }),
  rating({ appeal_date: '2026-05-19', device_os: 'and', app_version: '1.1' }),
  rating({ appeal_date: '2026-05-21', device_os: 'and', app_version: '1.2', mark: 4 }),
  rating({ appeal_date: '2026-05-21', channel: 'НИБ' }),
];
const reference = { rollouts: [
  { channel: 'АБМ', date: '2026-05-05', users: null, feature: null, app_version: '1.1', os: 'iOS' },
  { channel: 'АБМ', date: '2026-05-11', users: null, feature: null, app_version: '1.1', os: 'Android' },
  { channel: 'АБМ', date: '2026-05-20', users: null, feature: null, app_version: '1.3', os: 'iOS' },
  { channel: 'АБМ', date: '2026-05-28', users: null, feature: null, app_version: '1.4', os: 'iOS' },
  { channel: 'АБМ', date: '2026-05-12', users: 500, feature: 'Новая форма' },
] };

test('J-191 releases SHOULD compare the release date with the first rating of the version', () => {
  const events = detectReleases({ allRows: releaseRows, reference, period, channel: 'АБМ', dataEnd: '2026-05-29' });
  assert.ok(events.every(({ kind }) => kind === RELEASE_EVENT));
  assert.deepEqual(events.map(({ key, date, firstDate, status, lag }) => [key, date, firstDate, status, lag]), [
    ['iOS 1.1', '2026-05-05', '2026-05-06', 'ok', 1],
    ['Android 1.1', '2026-05-11', '2026-05-19', 'late', 8],
    ['iOS 1.3', '2026-05-20', null, 'missing', null],
    ['iOS 1.4', '2026-05-28', null, 'pending', null],
    ['Android 1.2', '2026-05-21', '2026-05-21', 'no-date', null],
  ], 'раскатка фичи без версии — не релиз; версия без строки релиза — релиз без даты');
  const text = (key) => eventText(events.find((event) => event.key === key), context);
  assert.deepEqual([text('iOS 1.1').title, text('iOS 1.1').detail, text('iOS 1.1').value], ['Релиз АБМ', 'Версия iOS 1.1 · оценки с 06.05.26 · 2\u00a0оценки', 'VOC 4,00']);
  assert.deepEqual([text('Android 1.1').title, text('Android 1.1').detail], ['Релиз: оценки через 8 дн', 'Версия Android 1.1 · оценки с 19.05.26, через 8 дней после релиза · 1\u00a0оценка']);
  assert.deepEqual([text('iOS 1.3').title, text('iOS 1.3').detail], ['Релиз без оценок', 'Версия iOS 1.3 · оценок нет 9 дней после релиза']);
  assert.equal(text('iOS 1.4').detail, 'Версия iOS 1.4 · оценок пока нет');
  assert.equal(text('Android 1.2').detail, 'Версия Android 1.2 · оценки с 21.05.26, даты релиза в листе нет · 1\u00a0оценка');
  assert.deepEqual(events.find(({ key }) => key === 'Android 1.1').days, ['2026-05-11', '2026-05-19']);
  assert.deepEqual(eventDetail(events[0], 'АБМ').dimension, 'os');
});

test('J-191 releases use every rating of the channel and follow only the OS filter of the header', () => {
  const filtered = detectReleases({ allRows: releaseRows, reference, period, channel: 'АБМ', filters: { os: ['Android'], segment: ['КИБ'] }, dataEnd: '2026-05-29' });
  assert.deepEqual(filtered.map(({ key }) => key), ['Android 1.1', 'Android 1.2'], 'сегмент шапки не прячет оценки версии');
  assert.deepEqual(detectReleases({ allRows: releaseRows, reference, period, channel: 'НИБ', dataEnd: '2026-05-29' }), [], 'у НИБ версий нет');
});

test('week 16–22.11: ratings moving between versions are not a loss — versions are not checked at all', () => {
  const at = (version, perDay) => flow('Платежи', perDay, { device_os: 'ios', app_version: version });
  const migration = [...at('1.0', (day) => (day >= '2026-05-18' ? 0 : 20)), ...at('2.0', (day) => (day >= '2026-05-18' ? 20 : 0))];
  assert.deepEqual(detectDataLoss({ rows: migration, period, channel: 'АБМ', dataEnd: '2026-05-29' }), [], 'iOS не потеряла оценок');
});

test('J-191 review: a whole-slice day inside a trigger loss does not cut it; ratings after the period end are not «no ratings»; repeated release rows are one release', () => {
  const trigger = flow('Платежи', (day) => (day >= '2026-05-18' && day <= '2026-05-22' ? 0 : 10));
  const other = flow('Выписка', (day) => (day === '2026-05-20' ? 0 : 10));
  const events = detectDataLoss({ rows: [...trigger, ...other], period, channel: 'АБМ', dataEnd: '2026-05-29' });
  const payments = events.filter(({ key }) => key === 'Платежи');
  assert.equal(payments.length, 1, 'одна серия, а не куски вокруг 20.05');
  assert.equal(payments[0].from, '2026-05-18');
  assert.ok(events.some(({ dimension, date }) => dimension === 'channel' && date === '2026-05-20'), 'positive control: весь срез 20.05 отмечен');

  const late = [rating({ appeal_date: '2026-04-01', device_os: 'ios', app_version: '1.0' }), rating({ appeal_date: '2026-05-22', device_os: 'ios', app_version: '3.0' })];
  const rollouts = { rollouts: [{ channel: 'АБМ', date: '2026-05-19', app_version: '3.0', os: 'iOS' }] };
  const [release] = detectReleases({ allRows: late, reference: rollouts, period: { from: '2026-05-01', to: '2026-05-20' }, channel: 'АБМ', dataEnd: '2026-05-29' });
  assert.deepEqual([release.status, release.firstDate, release.ratings], ['ok', '2026-05-22', 0]);

  const repeated = { rollouts: [
    { channel: 'АБМ', date: '2026-05-05', app_version: '1.1', os: 'iOS', feature: 'Этап 1' },
    { channel: null, date: '2026-05-09', app_version: '1.1', os: 'ios', feature: 'Этап 2' },
  ] };
  const found = detectReleases({ allRows: releaseRows, reference: repeated, period, channel: 'АБМ', dataEnd: '2026-05-29' }).filter(({ key }) => key === 'iOS 1.1');
  assert.deepEqual(found.map(({ releaseDate, status, feature }) => [releaseDate, status, feature]), [['2026-05-05', 'ok', 'Этап 1, Этап 2']]);
});

test('J-191 review: a release row without OS follows the OS filter; unrelated triggers with equal numbers are both shown', () => {
  const noOs = { rollouts: [{ channel: 'АБМ', date: '2026-05-05', app_version: '1.1' }] };
  const [android] = detectReleases({ allRows: releaseRows, reference: noOs, period, channel: 'АБМ', filters: { os: ['Android'] }, dataEnd: '2026-05-29' });
  assert.deepEqual([android.firstDate, android.ratings], ['2026-05-19', 1], 'оценки iOS 1.1 под фильтром Android не считаются');
  const a = flow('А', (day) => (day === '2026-05-20' ? 0 : 10), { segment: 'Один' });
  const b = flow('Б', (day) => (day === '2026-05-20' ? 0 : 10), { segment: 'Два' });
  const keys = detectDataLoss({ rows: [...a, ...b, ...flow('В', () => 30, { segment: 'Три' })], period, channel: 'АБМ', dataEnd: '2026-05-29' }).map(({ key }) => key).sort();
  assert.ok(keys.includes('Один') && keys.includes('Два'), `разные разрезы с равными числами дня не копии: ${keys.join()}`);
});

test('J-191 an old version that first rates after a newer one is not a release; a newer version is; numbers compare per component', async () => {
  const { compareVersions, versionParts } = await import('../site/js/core/calendar.js');
  assert.ok(compareVersions(versionParts('16.2'), versionParts('13.15.3')) > 0);
  assert.ok(compareVersions(versionParts('16.10'), versionParts('16.9')) > 0, 'не строкой: 10 больше 9');
  assert.equal(compareVersions(versionParts('16.1'), versionParts('16.1.0')), 0);
  assert.deepEqual(versionParts('16.2.0 (1234)'), [16, 2, 0], 'суффикс сборки не мешает');
  assert.equal(versionParts('beta'), null);
  const many = (date, os, version) => Array.from({ length: 5 }, () => rating({ appeal_date: date, device_os: os, app_version: version }));
  const rows = [
    ...many('2026-04-01', 'ios', '16.1'),
    ...many('2026-04-01', 'and', '16.0'),
    rating({ appeal_date: '2026-04-20', device_os: 'ios', app_version: '99.0' }),
    rating({ appeal_date: '2026-05-09', device_os: 'ios', app_version: '13.15.3' }),
    rating({ appeal_date: '2026-05-06', device_os: 'and', app_version: '13.13.5' }),
    rating({ appeal_date: '2026-05-12', device_os: 'ios', app_version: '16.2' }),
    rating({ appeal_date: '2026-05-14', device_os: 'and', app_version: '16.0.1' }),
    rating({ appeal_date: '2026-05-15', device_os: 'and', app_version: 'beta' }),
  ];
  const events = detectReleases({ allRows: rows, reference: {}, period, channel: 'АБМ', dataEnd: '2026-05-29' });
  assert.deepEqual(events.map(({ key }) => key).sort(), ['Android 16.0.1', 'iOS 16.2'],
    'iOS 13.15.3 и Android 13.13.5 — старые сборки после 16.x; «beta» не сравнить; одна оценка «99.0» не прячет iOS 16.2');
  const withRow = detectReleases({ allRows: rows, reference: { rollouts: [{ channel: 'АБМ', date: '2026-05-08', app_version: '13.15.3', os: 'iOS' }] }, period, channel: 'АБМ', dataEnd: '2026-05-29' });
  assert.ok(withRow.some(({ key, releaseDate }) => key === 'iOS 13.15.3' && releaseDate === '2026-05-08'), 'строка релиза в листе — релиз при любом номере');
});

test('J-191 weekends compare with weekends: an ordinary quiet Saturday is not a loss, a weekday dip and a lost weekend are', async () => {
  const { isRestDay } = await import('../site/js/core/data-loss.js');
  assert.equal(isRestDay('2026-05-16'), true, 'суббота');
  assert.equal(isRestDay('2026-05-01'), true, 'праздник 1 мая в пятницу — как выходной');
  assert.equal(isRestDay('2026-05-15'), false);
  const all = [];
  for (let day = '2026-03-02'; day <= '2026-05-29'; day = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)) all.push(day);
  const at = (count) => (day) => Array.from({ length: count(day) }, () => rating({ appeal_date: day, operations: ['Платежи'] }));
  /* Будни — 40 оценок, выходные и праздники — 8: обычная просадка выходных */
  const usual = (day) => (isRestDay(day) ? 8 : 40);
  const quiet = all.flatMap(at(usual));
  assert.deepEqual(detectDataLoss({ rows: quiet, period, channel: 'АБМ', dataEnd: '2026-05-29' }), [], 'выходные с их обычной просадкой и праздники мая — не пропажа');

  const dip = all.flatMap(at((day) => (day === '2026-05-20' ? 2 : usual(day))));
  assert.deepEqual(detectDataLoss({ rows: dip, period, channel: 'АБМ', dataEnd: '2026-05-29' }).filter(({ dimension }) => dimension === 'channel').map(({ date }) => date), ['2026-05-20'], 'positive control: провал в будни');

  const lostWeekend = all.flatMap(at((day) => (day === '2026-05-16' || day === '2026-05-17' ? 0 : usual(day))));
  const [weekend] = detectDataLoss({ rows: lostWeekend, period, channel: 'АБМ', dataEnd: '2026-05-29' }).filter(({ dimension }) => dimension === 'channel');
  assert.deepEqual([weekend.from, weekend.date, weekend.streak, weekend.before], ['2026-05-16', '2026-05-17', 2, 8], 'выходные без оценок при обычных 8 — пропажа против выходных');

  const outage = all.flatMap(at((day) => (day >= '2026-05-14' && day <= '2026-05-19' ? 0 : usual(day))));
  const [run] = detectDataLoss({ rows: outage, period, channel: 'АБМ', dataEnd: '2026-05-29' }).filter(({ dimension }) => dimension === 'channel');
  assert.deepEqual([run.from, run.date, run.streak], ['2026-05-14', '2026-05-19', 6], 'обрыв через выходные — одна строка, выходные в ней со своей базой');
});

test('J-191 review: a holiday on a weekend moves to the next working day; a partial outage over a quiet weekend stays one row', async () => {
  const { isRestDay } = await import('../site/js/core/data-loss.js');
  assert.equal(isRestDay('2026-03-09'), true, '8 марта 2026 — воскресенье, выходной переносится на понедельник');
  assert.equal(isRestDay('2026-05-11'), true, '9 мая 2026 — суббота, выходной переносится на понедельник 11 мая');
  assert.equal(isRestDay('2026-05-12'), false, 'positive control: вторник после переноса — рабочий');
  assert.equal(isRestDay('2026-01-12'), false, 'январские переносит постановление — не угадываем');
  const all = [];
  for (let day = '2026-03-02'; day <= '2026-05-29'; day = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)) all.push(day);
  const usual = (day) => (isRestDay(day) ? 8 : 40);
  /* Неполный обрыв: с 13.05 приходит четверть оценок. В будни это значимо, в выходные 2 из 8 ещё может быть случайно */
  const partial = all.flatMap((day) => Array.from({ length: day >= '2026-05-13' ? Math.round(usual(day) / 4) : usual(day) }, () => rating({ appeal_date: day })));
  const rows = detectDataLoss({ rows: partial, period, channel: 'АБМ', dataEnd: '2026-05-29' }).filter(({ dimension }) => dimension === 'channel');
  assert.equal(rows.length, 1, 'одна строка, а не по неделе');
  assert.equal(rows[0].from, '2026-05-13');
  assert.equal(rows[0].ongoing, false, 'неделя 16–22.11: продержавшийся уровень — новая норма, провал не тянется до конца выгрузки');
  assert.equal(rows[0].streak, rows[0].days.length > 1 ? Math.round((Date.parse(rows[0].date) - Date.parse(rows[0].from)) / 864e5) + 1 : 1, 'длительность — календарные дни');
});

test('week 16–22.11: Benjamini–Hochberg over the slices tested on a day', async () => {
  const { benjaminiHochberg } = await import('../site/js/core/data-loss.js');
  assert.equal(benjaminiHochberg([0.001, 0.2, 0.5], 0.01), 0.001, 'p_(1) ≤ 1/3 · 1 %');
  assert.equal(benjaminiHochberg([0.006, 0.2, 0.5], 0.01), -1, 'одно p = 0,6 % из трёх проверок не проходит: порог 0,33 %');
  assert.equal(benjaminiHochberg([0.004, 0.006], 0.01), 0.006, 'второе p ≤ 2/2 · 1 % тянет за собой и первое');
  assert.equal(benjaminiHochberg([], 0.01), -1);
});

test('week 16–22.11: a sag of the whole channel does not flag each slice; one trigger losing its flow still does', () => {
  const triggers = ['А', 'Б', 'В', 'Г'];
  /* Весь канал 20.05 упал втрое (как в праздник), доли триггеров прежние */
  const sag = triggers.flatMap((name) => flow(name, (day) => (day === '2026-05-20' ? 3 : 10)));
  const events = detectDataLoss({ rows: sag, period, channel: 'АБМ', dataEnd: '2026-05-29' });
  assert.deepEqual(events.map(({ dimension }) => dimension), ['channel'], 'одна строка — весь срез, триггеры не по отдельности');
  const one = triggers.flatMap((name) => flow(name, (day) => (name === 'А' && day >= '2026-05-20' ? 0 : 10)));
  const lost = detectDataLoss({ rows: one, period, channel: 'АБМ', dataEnd: '2026-05-29' }).filter(({ dimension }) => dimension === 'trigger');
  assert.deepEqual(lost.map(({ key, from }) => [key, from]), [['А', '2026-05-20']], 'positive control: обрыв одного триггера не прячется за его же вкладом в канал');
});

test('week 16–22.11: a slice with fewer than 100 ratings in the 30 days before the day is not checked; a lost slice is still checked', () => {
  /* Поток 6 в день с 20.04 проходит «регулярность», но за 30 дней до обрыва 12.05 набирается меньше 100 оценок */
  const thin = flow('Редкий', (day) => (day < '2026-04-20' || day >= '2026-05-12' ? 0 : 6));
  const big = flow('Платежи', () => 40);
  const events = detectDataLoss({ rows: [...thin, ...big], period, channel: 'АБМ', dataEnd: '2026-05-29' });
  assert.ok(!events.some(({ key }) => key === 'Редкий'), events.map(({ key }) => key).join());
  /* Объём считается до дня, а не за период: разрез, пропавший на весь период, проверяется */
  const gone = flow('Ушедший', (day) => (day >= '2026-05-04' ? 0 : 20));
  const lost = detectDataLoss({ rows: [...gone, ...big], period, channel: 'АБМ', dataEnd: '2026-05-29' });
  assert.ok(lost.some(({ key }) => key === 'Ушедший'), 'positive control: обрыв с начала периода виден');
});
