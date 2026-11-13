import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { createSelector } from '../site/js/state/selection.js';
import { customPeriod } from '../site/js/core/period.js';
installFakeDocument();
const { renderConclusion }=await import('../site/js/blocks/conclusion.js');
const OFFLINE={cached:()=>null,knownAvailability:()=>false,fetchConclusion:()=>assert.fail('unexpected request')};
const rows=['2026-05-04','2026-05-05'].flatMap(date=>['A','B'].map(key=>rating({appeal_date:date,segment:key,operations:[key],mark:date==='2026-05-04'?3:key==='A'?4:1})));
function context(filters={}){
  const period=customPeriod('2026-05-05','2026-05-05');
  const state={channel:'АБМ',filters,focus:'2026-05-04'};
  const select=createSelector({rows,state,period,dimensions:DIMENSIONS,reference:{}});
  return {rows,slice:select().rows,previousSlice:select().previous,previousPeriod:select().previousPeriod,state,period,reference:{},select,label:(_dimension,key)=>key,llm:OFFLINE};
}
function render(ctx){
  const result={};renderConclusion({setHead(head){result.head=head;},setState(state){result.state=state;},setContent(content){result.content=content;}},ctx);return result;
}
test('J-12 summary uses global period comparison, independent of focus; filter recomputes both sides',()=>{
  const all=render(context());
  assert.match(all.content.textContent,/Драйвер: A/);
  assert.match(all.content.textContent,/Антидрайвер: B/);
  assert.doesNotMatch(all.content.textContent,/Ущерб|Критических снижений нет/);
  assert.match(all.content.children[0].getAttribute('aria-description'),/05.05.26–05.05.26 к 04.05.26–04.05.26/);
  assert.match(all.content.children[0].getAttribute('aria-description'),/Вклад в ΔVOC:/);
  assert.match(all.content.children[0].getAttribute('aria-description'), /Оценок: 1 \(было 1\)/);
  assert.match(all.content.children[0].getAttribute('aria-description'), /VOC параметра: 4,00 \(было 3,00\)/);
  assert.match(all.content.children[0].getAttribute('aria-description'), /Вклад в ΔVOC: \+0,500/);
  assert.match(all.content.children[0].getAttribute('aria-description'), /Эффект оценок: \+0,500; структуры: 0,000/);
  const filtered=render(context({segment:['A']}));
  assert.match(filtered.content.textContent,/Драйвер: A/);
  assert.doesNotMatch(filtered.content.textContent,/Антидрайвер|B/);
  assert.match(filtered.content.children[0].getAttribute('aria-description'), /выбранный срез канала АБМ/);
  assert.equal(all.head.ai,false);
});
test('J-12 no previous period, unchanged values and empty slice have distinct honest states',()=>{
  const ctx=context();ctx.previousSlice=[];
  assert.match(render(ctx).content.textContent,/Нет данных предыдущего периода/);
  ctx.previousSlice=ctx.slice;
  assert.match(render(ctx).content.textContent,/Нет факторов изменения VOC/);
  ctx.slice=[];
  assert.equal(render(ctx).state,'empty');
});
test('J-12 one key cause per direction, positive green ↗, negative red ↘, accessible groups',()=>{
  const result=render(context());
  const groups=[...result.content.children];
  assert.equal(groups.length,2);
  assert.deepEqual(groups.map(g=>g.getAttribute('aria-label')),['Драйвер','Антидрайвер']);
  assert.deepEqual(groups.map(g=>g.getAttribute('class')),['summary-row hover-row tone--positive','summary-row hover-row tone--negative']);
  for(const group of groups){
    assert.equal(group.getAttribute('tabindex'),'0');
    assert.equal(group.querySelectorAll('.summary-insight').length,1);
    const paths=[...group.querySelector('.summary-row__icon').children[0].children].map(p=>p.getAttribute('d'));
    assert.deepEqual(paths,group.getAttribute('aria-label')==='Драйвер'?['M4.5 11.5 11.5 4.5','M6 4.5h5.5V10']:['M4.5 4.5 11.5 11.5','M11.5 6v5.5H6']);
  }
});
