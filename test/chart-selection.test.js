import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateRange, selectionDays, toggleDays, clampWindow, dayIndex, dateAt, localChartPeriod } from '../site/js/state/chart-selection.js';
import { readState, toSearch } from '../site/js/state/url-state.js';

test('диапазон дней включительный, обратное протягивание и високосный февраль', () => {
 assert.deepEqual(dateRange('2024-03-01','2024-02-28'), ['2024-02-28','2024-02-29','2024-03-01']);
 assert.deepEqual(dateRange('2026-09-05','2026-09-05'), ['2026-09-05']);
});
test('Ctrl/Cmd добавляет и снимает дни без дублей, первая добавка сохраняет focus', () => {
 assert.deepEqual(toggleDays(selectionDays({focus:'2026-09-05'}), ['2026-09-07']), ['2026-09-05','2026-09-07']);
 assert.deepEqual(toggleDays(['2026-09-05','2026-09-07'], ['2026-09-07']), ['2026-09-05']);
 assert.deepEqual(toggleDays(['2026-09-05'], ['2026-09-05','2026-09-06']), ['2026-09-05','2026-09-06']);
});
test('выбранные даты URL: проверка календаря, дедупликация, восстановление', () => {
 const state=readState('?days=2026-09-07,2026-02-30,2026-09-05,2026-09-07');
 assert.deepEqual(state.days, ['2026-09-05','2026-09-07']);
 assert.deepEqual(readState(toSearch(state)).days,state.days);
});
test('таймлайн: включительные сутки и движение окна без потери длины', () => {
 const bounds={from:'2026-09-01',to:'2026-09-30'};
 assert.equal(dayIndex('2026-09-30',bounds.from),29);
 assert.equal(dateAt(bounds.from,29),bounds.to);
 assert.deepEqual(clampWindow({from:'2026-08-27',to:'2026-09-03'}, bounds),{from:'2026-09-01',to:'2026-09-08'});
 assert.deepEqual(clampWindow({from:'2026-09-27',to:'2026-10-04'},bounds),{from:'2026-09-23',to:'2026-09-30'});
 assert.deepEqual(clampWindow({from:'2026-08-01',to:'2026-10-01'},bounds),bounds);
});
test('таймлайн меняет только период dynamics, сохраняя общий и antidrivers', () => {
 const state={from:'2026-09-01',to:'2026-09-30',focus:'2026-09-05',days:['2026-09-07'],detailEvent:{key:'old'},local:{antidrivers:{from:'2026-08-01',to:'2026-08-31'}}};
 const next=localChartPeriod(state,{from:'2026-07-01',to:'2026-07-15'});
 assert.equal(next.from,state.from); assert.equal(next.to,state.to);
 assert.deepEqual(next.local.antidrivers,state.local.antidrivers);
 assert.deepEqual(next.local.dynamics,{preset:'custom',from:'2026-07-01',to:'2026-07-15'});
 assert.equal(next.focus,null); assert.deepEqual(next.days,[]);
 assert.equal(next.detailEvent,null,'новое окно графика снимает фильтр старого события');
});
