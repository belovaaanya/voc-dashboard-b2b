import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accidentColor } from '../site/js/core/incident-events.js';
import { eventType } from '../site/js/core/calendar.js';
import { eventText } from '../site/js/blocks/insights.js';

test('J-25 accident color uses affected-user fraction times full duration', () => {
  assert.equal(accidentColor(1, 86400), '#FF376B');
  assert.notEqual(accidentColor(0.9, 240), '#FF376B', '4 minutes at 90% is lighter than a full day at 100%');
  assert.equal(accidentColor(0, 86400), '#DBED99');
  assert.equal(accidentColor(1, 0), '#DBED99');
  assert.equal(accidentColor(0.5, 7200), accidentColor(1, 3600), 'equal exposure has equal color');
  assert.equal(accidentColor(1, 3600), '#FF933C');
  assert.equal(accidentColor(0.25, 4 * 86400), '#FF376B');
});
test('J-25 accident duration is compact in the tag; hours and days suppress minutes', () => {
  for (const [seconds, expected] of [[0, '0 мин'], [30, '<1 мин'], [240, '4 мин'], [3599, '59 мин'], [5*3600+59*60, '5 ч'], [86400, '1 д'], [86400+5*3600+59*60, '1 д 5 ч']]) {
    assert.equal(eventType({ kind: 'incident', duration_seconds: seconds }).label, `Авария ${expected}`);
  }
  assert.equal(eventType({ kind: 'incident' }).label, 'Авария', 'old records do not invent a duration');
});
test('J-25 effect reads as affected users, without a fictional minus, and duration leaves the detail line', () => {
  const text=eventText({kind:'incident',channel:'АБМ',date:'2026-05-01',effect:0.9,duration_seconds:240}, {state:{channel:'АБМ'}});
  assert.equal(text.title, 'Авария 4 мин');
  assert.match(text.detail, /Затронуто: 90 % пользователей/);
  assert.doesNotMatch(text.detail, /Длительность|эффекта|-90/);
  assert.equal(text.window, null, 'длительность уже в ярлыке — подсказка её не повторяет');
});

test('J-25 calculated incident puts working-day count in its tag, without repeating it in the detail', () => {
  for (const streak of [1, 7]) {
    const event={kind:'sustained-incident',streak,from:'2026-05-01',date:'2026-05-11',key:'A',ratings:10,value:4,plan:{min:4.7}};
    const text=eventText(event,{label:(_,key)=>key});
    assert.equal(text.title, `Инцидент ${streak} дн`);
    assert.doesNotMatch(text.detail, /рабочи|подряд/);
    assert.match(text.window, /рабочи/);
  }
});

test('неделя 16–22.11: доля затронутых — шагом 10 %: 0 — «<10 %», пусто — не указана, вне 0–100 % — некорректна', async () => {
  const { effectCaption } = await import('../site/js/blocks/insights.js');
  assert.equal(effectCaption(0), 'Затронуто: <10\u00a0% пользователей');
  assert.equal(effectCaption(null), 'Затронуто: доля не указана');
  assert.equal(effectCaption(undefined), 'Затронуто: доля не указана');
  assert.equal(effectCaption(0.004), 'Затронуто: <1\u00a0% пользователей', 'страховка: шагом 10 % не бывает');
  assert.equal(effectCaption(-0.2), 'Затронуто: доля некорректна в источнике');
  assert.equal(effectCaption(1.5), 'Затронуто: доля некорректна в источнике');
  assert.equal(effectCaption(0.1), 'Затронуто: 10\u00a0% пользователей', 'positive control: обычная доля');
  const text = eventText({ kind: 'incident', channel: 'АБМ', date: '2026-05-21', effect: 0 }, { state: { channel: 'АБМ' }, label: (_, key) => key });
  assert.match(text.window, /В источнике доля шагом 10 %/, 'подсказка объясняет «<10 %»');
});
