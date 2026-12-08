/** D-35: свежесть в меню — дата последней оценки по каналам, а не время сборки. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { installFakeDocument } from './fake-dom.js';
import { STALE_AFTER_DAYS, lastRatingDates, staleDays } from '../site/js/core/freshness.js';

const document = installFakeDocument();
const { renderSideNav } = await import('../site/js/shell/side-nav.js');

const rating = (channel, date, mark = 5) => ({ channel, appeal_date: date, mark });
const panelText = (context) => {
  const host = document.createElement('nav');
  renderSideNav(host, { source: 'export', rowsInSlice: 1, page: 'voc', ...context });
  return host.querySelector('.side-nav__data').dataset.navTitle;
};

test('пересобранная старая выгрузка не выглядит свежей: дата — последней оценки, не сборки, и отставание подписано', () => {
  const rebuiltToday = { generated_at: '2026-12-08T09:00:00+00:00', period: { from: '2026-09-01', to: '2026-10-31' } };
  const rows = [rating('НИБ', '2026-09-03'), rating('НИБ', '2026-10-31'), rating('АБМ', '2026-10-31')];
  const text = panelText({ manifest: rebuiltToday, lastRatings: lastRatingDates(rows), today: '2026-12-08' });
  assert.match(text, /Последняя оценка — 31\.10\.26/);
  assert.doesNotMatch(text, /08\.12\.26/, 'время сборки свежестью не считается');
  assert.match(text, /Данные отстают от сегодня на 38 дней/);
});

test('свежая выгрузка — без подписи об отставании; порог включительно', () => {
  const manifest = { generated_at: '2026-12-08T09:00:00+00:00', period: { from: '2026-11-01', to: '2026-12-01' } };
  const lastRatings = lastRatingDates([rating('НИБ', '2026-12-01')]);
  assert.doesNotMatch(panelText({ manifest, lastRatings, today: '2026-12-08' }), /отста/);
  assert.equal(staleDays('2026-11-24', '2026-12-08'), null, `ровно ${STALE_AFTER_DAYS} дней — ещё в норме`);
  assert.equal(staleDays('2026-11-23', '2026-12-08'), STALE_AFTER_DAYS + 1);
});

test('каналы с разной датой — каждый своей строкой, отстаёт только отставший', () => {
  const manifest = { period: { from: '2026-09-01', to: '2026-12-05' } };
  const rows = [rating('НИБ', '2026-12-05'), rating('АБМ', '2026-11-02'), rating('АБМ', '2026-12-07', null)];
  const lastRatings = lastRatingDates(rows);
  assert.deepEqual(lastRatings, [{ date: '2026-12-05', channels: ['НИБ'] }, { date: '2026-11-02', channels: ['АБМ'] }], 'оценка без значения не двигает дату');
  const text = panelText({ manifest, lastRatings, today: '2026-12-08' });
  assert.match(text, /НИБ — 05\.12\.26\nАБМ — 02\.11\.26\nАБМ отстаёт на 36 дней/);
  assert.doesNotMatch(text, /НИБ отста/);
});

test('у демо-данных подписи об отставании нет: их даты заведомо старые', () => {
  const manifest = { period: { from: '2026-04-01', to: '2026-05-31' } };
  const lastRatings = lastRatingDates([rating('НИБ', '2026-05-31')]);
  assert.match(panelText({ manifest, lastRatings, today: '2026-12-08' }), /отстают/, 'positive control: выгрузка');
  assert.doesNotMatch(panelText({ manifest, lastRatings, today: '2026-12-08', source: 'fixture' }), /отста/);
});

test('сегодня — по часам зрителя, а не UTC', () => {
  /* Москва после полуночи: по UTC ещё 07.12 */
  const { status, stdout } = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { localToday } from ${JSON.stringify(new URL('../site/js/core/freshness.js', import.meta.url).href)};
     const now = new Date('2026-12-07T22:30:00Z');
     console.log(localToday(now), now.toISOString().slice(0, 10));`], { env: { ...process.env, TZ: 'Europe/Moscow' }, encoding: 'utf8' });
  assert.equal(status, 0);
  assert.deepEqual(stdout.trim().split(' '), ['2026-12-08', '2026-12-07'], 'positive control: UTC-дата другая');
});

test('без датированных оценок строки о последней оценке нет; оценка без канала не даёт своей строки', () => {
  const manifest = { period: { from: '2026-09-01', to: '2026-12-05' } };
  assert.doesNotMatch(panelText({ manifest, lastRatings: lastRatingDates([rating('НИБ', '2026-12-01', null)]), today: '2026-12-08' }), /Последняя оценка/);
  assert.deepEqual(lastRatingDates([rating('НИБ', '2026-12-01'), rating('', '2026-12-07')]), [{ date: '2026-12-01', channels: ['НИБ'] }]);
});
