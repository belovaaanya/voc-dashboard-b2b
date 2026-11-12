import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createSelector } from '../site/js/state/selection.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderInsights } = await import('../site/js/blocks/insights.js');
const { renderVerbatimTable } = await import('../site/js/blocks/verbatim-table.js');
const history = ['2026-04-20','2026-04-21','2026-04-22','2026-04-23','2026-04-24','2026-04-27','2026-04-28','2026-04-29','2026-04-30','2026-05-01'];
const days = ['2026-05-04','2026-05-05','2026-05-06'];
/* D-62: снижению нужны оценки окна и больше одной низкой оценки дня; дни до периода в детализацию не попадают */
const repeats = (appeal_date) => appeal_date < '2026-05-01' ? 50 : days.includes(appeal_date) ? 3 : 1;
const rows = [...history,...days].flatMap((appeal_date) => ['A','B'].flatMap((trigger) =>
  Array.from({ length: repeats(appeal_date) }, () => rating({ appeal_date, mark: days.includes(appeal_date) && trigger === 'A' ? 1 : 5, operations: [trigger] }))));
const data = { items: Object.fromEntries(rows.map(({ voc_ccode }) => [voc_ccode, {client_comment:'Тестовый текст'}])) };
test('J-21 clicking an event filters detail rows by the entire series and its trigger, with an independent reset', () => {
  const calendar = createBlock({ id:'insights', title:'Календарь событий' });
  const table = createBlock({ id:'verbatim-table', title:'Прямая речь: детализация' });
  const period = {from:'2026-05-01',to:'2026-05-31'};
  let state = { channel:'АБМ', filters:{}, focus:'2026-05-06' };
  const draw = () => {
    const select = createSelector({rows,state,period,dimensions:DIMENSIONS});
    const context = {rows,state,period,select,slice:select().rows,reference:{},minimumEventRatings:0,label:(_,key)=>key,
      verbatim:{status:'ready',data},setState(next){state=next;draw()}};
    renderInsights(calendar,context);renderVerbatimTable(table,context);
  };
  const count = () => [...table.element.querySelector('.verbatim-table').children].find((node) => node.tag === 'tbody').children.length;
  draw();
  assert.equal(count(),20,'J-49: дата графика без выбора события детализацию не сужает');
  const row = calendar.element.querySelectorAll('.insight-row').find((row) => /Триггер: A/.test(row.attributes['aria-label']));
  assert.ok(row);
  row.dispatch('click');
  assert.deepEqual(state.detailEvent.days,days);
  assert.equal(count(),9,'по три оценки на каждый день нужного триггера, без B');
  assert.match(readableText(table.element),/Событие/);
  table.element.querySelector('[data-action="detail-event-clear"]').dispatch('click');
  assert.equal(state.detailEvent,null);
  assert.equal(state.focus,null);
  assert.equal(count(),20,'сброс возвращает полный период');
});
