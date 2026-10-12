import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlightHeatmap, HIGHLIGHT_DAMAGE, HIGHLIGHT_PLAN, HIGHLIGHT_SHARE } from '../site/js/antidrivers.js';
const map = values => ({ columns: values.map(()=>({})), rows: [{ key:'A', cells:values.map(damage=>({voc:damage===null?null:4,damage})) }] });

test('J-13 Q75 suppresses weak fills and Q95 limits outlier influence',()=>{
  const values=Array.from({length:20},(_,i)=>-(i===19?1000:i+1));
  const [cells]=highlightHeatmap(map(values),HIGHLIGHT_DAMAGE);
  assert.equal(cells.filter(x=>x.muted).length,15);
  assert.ok(cells[18].strength>0.25,'ordinary upper-tail value remains visibly coloured');
  assert.equal(cells[19].strength,1);
  assert.ok(cells.every(x=>x.tone==='bad'));
  for(let i=1;i<cells.length;i++) assert.ok(cells[i].strength>=cells[i-1].strength);
});
test('J-13 plan thresholds separate signs and retain in-plan, absent and missing-plan states',()=>{
  const values=[4.5,4.4,4.3,4.2,4.7,4.9,5,4.6,null,4.3];
  const heatmap={columns:values.map(()=>({})),rows:[{key:'A',cells:values.map(voc=>({voc,damage:0}))}]};
  const plans=values.map((_,i)=>i===9?null:{min:4.6,max:4.8});
  const [cells]=highlightHeatmap(heatmap,HIGHLIGHT_PLAN,plans);
  assert.deepEqual(cells.map(x=>x.tone),['bad','bad','bad','bad','neutral','good','good','neutral',null,null]);
  assert.equal(cells[0].muted,true);
  assert.equal(cells[3].strength,1);
  assert.equal(cells[6].strength,1,'positive scale not dominated by negative deviations');
});
test('J-13 small and uniform samples avoid an artificial distinction; zero and negative DKO stay unlit',()=>{
  const [small]=highlightHeatmap(map([-0.4,-0.1,0,null]),HIGHLIGHT_DAMAGE);
  assert.equal(small[0].strength,1);
  assert.equal(small[1].strength,0.25);
  const [equal]=highlightHeatmap(map(Array(8).fill(-0.1)),HIGHLIGHT_DAMAGE);
  assert.ok(equal.every(x=>x.strength===1&&!x.muted));
  const dko={byCategory:true,columns:[{}],rows:[{key:'A',cells:[{share:0.5,damage:-1}]}]};
  assert.equal(highlightHeatmap(dko,HIGHLIGHT_DAMAGE)[0][0].tone,null);
  assert.equal(highlightHeatmap(dko,HIGHLIGHT_SHARE)[0][0].tone,'bad');
});
test('J-13 calibration over all rows keeps visible colours stable when showing more',()=>{
  const full={columns:[{}],rows:Array.from({length:25},(_,i)=>({key:String(i),cells:[{voc:4,damage:-(i+1)}]}))};
  const ten={...full,rows:full.rows.slice(0,10)};
  const twenty={...full,rows:full.rows.slice(0,20)};
  const first=highlightHeatmap(ten,HIGHLIGHT_DAMAGE,[],full);
  assert.deepEqual(highlightHeatmap(twenty,HIGHLIGHT_DAMAGE,[],full).slice(0,10),first);
  assert.deepEqual(highlightHeatmap(full,HIGHLIGHT_DAMAGE).slice(0,10),first);
});
