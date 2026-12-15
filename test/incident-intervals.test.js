import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { channelEvents, eventType, sortEvents } from '../site/js/core/calendar.js';
import { eventDetail } from '../site/js/state/detail-event.js';
import { eventText } from '../site/js/blocks/insights.js';

const period = { from: '2026-05-02', to: '2026-05-03' };
const accident = (extra = {}) => ({ channel: 'Другой канал', date: '2026-05-01',
  started_at: '2026-05-01T23:30:00', ended_at: '2026-05-04T00:00:00', duration_seconds: 174600,
  effect: 0.5, description: 'Синтетическая авария', ...extra });
const events = (items, scope = period) => channelEvents({ incidents: items }, { channel: 'АБМ', period: scope });

test('J-22 accidents overlap the period across all channels, retaining full days and elapsed time', () => {
  const [event] = events([accident()]);
  assert.ok(event, 'авария началась до периода и в другом канале');
  assert.equal(event.date, '2026-05-03', 'focus обязан быть внутри периода');
  assert.deepEqual(event.days, ['2026-05-01', '2026-05-02', '2026-05-03'], 'конечная полночь не добавляет новый день');
  assert.equal(event.duration_seconds, 174600);
  assert.equal(events([accident()], { from: '2026-05-04', to: '2026-05-05' }).length, 0);
  const detail = eventDetail(event, 'АБМ');
  assert.equal(detail.channel, 'АБМ', 'источник аварии не переключает канал детализации');
  assert.deepEqual(detail.days, event.days);
  assert.equal(detail.key, 'АБМ');
});

test('J-22 zero-length and sub-minute accidents are not lost; old single dates remain supported', () => {
  const point = accident({ started_at: '2026-05-02T00:00:00', ended_at: '2026-05-02T00:00:00', duration_seconds: 0 });
  const [event] = events([point]);
  assert.deepEqual(event.days, ['2026-05-02']);
  const context = { state: { channel: 'АБМ' } };
  assert.equal(eventText(event, context).title, 'Авария 0 мин');
  const short = events([accident({ started_at: '2026-05-02T12:00:00', ended_at: '2026-05-02T12:00:30', duration_seconds: 30 })])[0];
  assert.equal(eventText(short, context).title, 'Авария <1 мин');
  assert.equal(events([{ channel: 'Внешний', date: '2026-05-02', effect: 0.1 }]).length, 1);
});

test('J-22 accident text shows source wall clock, full duration and an explicit foreign channel', () => {
  const text = eventText(events([accident()])[0], { state: { channel: 'АБМ' } });
  /* Время из книги в скобках; полночь конца — конец 03.05, как у `days` */
  assert.equal(text.date, '01.05–03.05.26 (23:30–00:00)');
  assert.match(text.window, /01\.05\.26 23:30 – 04\.05\.26 00:00/, 'полночь следующего дня в строке не видна — она в подсказке');
  assert.equal(text.title, 'Авария 2 д');
  assert.match(text.window, /Длительность: 2 д 30 мин/);
  assert.match(text.detail, /Канал: Другой канал \(другой канал\)/);
  assert.match(text.detail, /Затронуто: 50 % пользователей/);
  assert.doesNotMatch(text.sentence, /undefined|NaN/);
});

test('J-22 effect colors reach saturated red at 50 percent, with no removed palette stop', async () => {
  const { accidentColor } = await import('../site/js/core/incident-events.js');
  assert.equal(accidentColor(0), '#DBED99');
  assert.equal(accidentColor(0.25), '#FF933C');
  assert.equal(accidentColor(0.5), '#FF376B');
  assert.equal(accidentColor(1), '#FF376B');
  assert.notEqual(accidentColor(0.1), accidentColor(0.2));
  assert.equal(eventType({ kind: 'incident' }).color, 'accident');
  assert.equal(eventType({ calendar: true, planStatus: 'below' }).color, 'negative');
  assert.doesNotMatch(readFileSync(new URL('../site/css/components/indicators.css', import.meta.url), 'utf8'), /FF5300/i);
});

test('J-22 same-day accident chronology uses its completion time', () => {
  const list = events([accident({ ended_at: '2026-05-03T10:00:00', effect: 0.5 }), accident({ ended_at: '2026-05-03T11:00:00', effect: 0.1 })]);
  assert.equal(sortEvents(list)[0].ended_at, '2026-05-03T11:00:00');
});

test('J-22 a microsecond after midnight belongs to the next day', async () => {
  const { incidentSpan } = await import('../site/js/core/incident-events.js');
  const span = incidentSpan(accident({ started_at: '2026-05-01T23:59:59.999999', ended_at: '2026-05-02T00:00:00.000001' }));
  assert.deepEqual(span.days, ['2026-05-01', '2026-05-02']);
  assert.equal(span.duration_seconds, 0.000002);
  const { formatDuration } = await import('../site/js/core/format.js');
  assert.equal(formatDuration(span.duration_seconds), '0,000002 с');
});

test('J-22 separate accidents with the same days retain distinct selection across reload', async () => {
  const { sameDetailEvent } = await import('../site/js/state/detail-event.js');
  const { readState, toSearch } = await import('../site/js/state/url-state.js');
  const [a, b] = events([accident(), accident({ channel: 'Второй канал' })]);
  const first = eventDetail(a, 'АБМ'), second = eventDetail(b, 'АБМ');
  assert.equal(sameDetailEvent(first, second), false);
  assert.deepEqual(readState(toSearch({ channel: 'АБМ', detailEvent: first })).detailEvent, first);
  assert.equal(sameDetailEvent(first, eventDetail(events([accident()])[0], 'АБМ')), true);
});

test('J-22 unavailable rollout pins do not render a false zero or a placeholder', () => {
  const text = eventText({ kind: 'rollout', channel: 'АБМ', date: '2026-05-02', users: null, app_version: '1.2', os: 'Android' }, {});
  assert.doesNotMatch(text.detail, /пин|undefined|null|NaN/);
  assert.match(text.detail, /Версия 1.2.*Android/);
});

test('J-108 аварии Альфа-Мобайл не показываются, остальные каналы и Альфа-Бизнес Мобайл остаются', () => {
  const item = (channel) => ({ channel, date: '2026-05-02', effect: 0.1 });
  for (const channel of ['Альфа-Мобайл', 'альфа-мобайл', ' Альфа Мобайл ', 'АЛЬФА–МОБАЙЛ']) {
    assert.deepEqual(events([item(channel)]), [], `${channel}: авария физлиц скрыта`);
  }
  for (const channel of ['Альфа-Бизнес Мобайл', 'АБМ', 'НИБ', 'Альфа-Мобайл Плюс', null]) {
    assert.equal(events([item(channel)]).length, 1, `${channel}: positive control — авария видна`);
  }
});
