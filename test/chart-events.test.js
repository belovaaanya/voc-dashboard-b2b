import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventsOfFocus } from '../site/js/blocks/insights.js';
import { eventSelectionContext } from '../site/js/state/event-analysis.js';
test('несколько дней находят одиночные события и пересекающиеся серии без дублей',()=>{
 const events=[{date:'2026-09-01',days:['2026-09-01']},{date:'2026-09-07',from:'2026-09-05',days:['2026-09-05','2026-09-07']},{date:'2026-09-08',days:['2026-09-08']}];
 assert.deepEqual(eventsOfFocus(events,['2026-09-05','2026-09-07']).map(({index})=>index),[1]);
 assert.deepEqual(eventsOfFocus(events,['2026-09-01','2026-09-08']).map(({index})=>index),[0,2]);
 assert.deepEqual(eventsOfFocus(events,[]).map(({index})=>index),[0,1,2]);
});
test('даты графика вне global period расширяют только контекст событий',()=>{
 const context={state:{days:['2026-08-07','2026-10-01']},period:{from:'2026-09-01',to:'2026-09-30'},select:period=>({rows:[],period})};
 const next=eventSelectionContext(context);
 assert.deepEqual(next.period,{from:'2026-08-07',to:'2026-10-01'});
 assert.equal(context.period.from,'2026-09-01');
});

test('пустая история оставляет доступный таймлайн без select с пустыми датами', async()=>{
 const { installFakeDocument, readableText }=await import('./fake-dom.js');installFakeDocument();
 const { chartTimeline }=await import('../site/js/components/chart-timeline.js');
 const timeline=chartTimeline({rows:[],periodControl:null,select(){throw new Error('select must not run');}});
 assert.match(readableText(timeline.node),/Нет данных для таймлайна/);
 timeline.draw();
});

test('пустая выгрузка с days в URL не запускает анализ событий с пустой датой', async()=>{
 const { installFakeDocument, readableText }=await import('./fake-dom.js');installFakeDocument();
 const { createBlock }=await import('../site/js/shell/block.js');
 const { renderInsights }=await import('../site/js/blocks/insights.js');
 const block=createBlock({title:'Календарь событий'});
 renderInsights(block,{rows:[],slice:[],state:{days:['2026-09-01']},select(){throw new Error('select must not run');}});
 assert.match(readableText(block.element),/Нет данных/);
});
