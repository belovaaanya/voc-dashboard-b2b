import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlightHeatmap, HIGHLIGHT_DAMAGE, HIGHLIGHT_PLAN, HIGHLIGHT_SHARE } from '../site/js/core/antidrivers.js';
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
  assert.ok(cells[3].strength > cells[2].strength);
  assert.equal(cells[6].strength,1,'5,00 — насыщение зелёной: шкала от верхней границы коридора до 5,00');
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

const planMap = values => ({ columns: values.map(() => ({})), rows: [{ key: 'A', cells: values.map(voc => ({ voc, damage: 0 })) }] });
const planHighlights = (values, corridor = { min: 4.68, max: 4.72 }) =>
  highlightHeatmap(planMap(values), HIGHLIGHT_PLAN, values.map(() => corridor))[0];

test('plan saturation: red below 4 vivid; green — linear from the corridor top to 5.00, so 4.86 and 5.00 differ', () => {
  const values = [1, 2, 3, 3.99, 4.2, 4.67, 4.73, 4.86, 4.9, 4.95, 5];
  const cells = planHighlights(values);
  for (const i of [0, 1, 2, 3]) {
    assert.equal(cells[i].strength, 1, `VOC ${values[i]} reaches saturation`);
    assert.equal(cells[i].muted, false);
  }
  assert.ok(cells[5].strength < 0.5);
  /* Коридор до 4,72: путь до 5,00 — 0,28; 4,86 — половина пути, 5,00 — насыщение */
  assert.equal(cells[7].strength, 0.5);
  assert.equal(cells[10].strength, 1);
  for (const i of [6, 7, 8, 9, 10]) assert.equal(cells[i].muted, false, 'зелёная без отсечки: только рамкой не бывает');
  assert.ok(cells[6].strength < cells[7].strength && cells[7].strength < cells[8].strength && cells[8].strength < cells[9].strength && cells[9].strength < cells[10].strength);
});

test('plan green: most cells at 5.00 do not collapse the scale — 4.82, 4.88 and 5.00 stay distinct', () => {
  const values = [...Array(20).fill(5), 4.82, 4.88];
  const cells = planHighlights(values, { min: 4.6, max: 4.8 });
  assert.equal(cells[0].strength, 1);
  assert.equal(cells[20].strength, 0.1);
  assert.equal(cells[21].strength, 0.4);
});

test('plan uniform and sparse deviations close to the corridor never become maximally bright', () => {
  for (const values of [[4.67], [4.73], Array(10).fill(4.67), Array(10).fill(4.73)]) {
    const cells = planHighlights(values);
    assert.ok(cells.every(cell => cell.strength > 0 && cell.strength < 0.5));
    assert.ok(cells.every(cell => cell.strength === cells[0].strength));
  }
});

test('plan colours stay monotonic, round equal values alike and calibrate across hidden rows', () => {
  const values = [4.67, 4.65, 4.5, 4.2, 4, 3.5, 4.73, 4.75, 4.8, 4.85, 4.9, 5, 4.734];
  const full = planMap(values);
  const plans = values.map(() => ({ min: 4.68, max: 4.72 }));
  const cells = highlightHeatmap(full, HIGHLIGHT_PLAN, plans)[0];
  for (const range of [[0, 6], [6, 12]]) {
    for (let i = range[0] + 1; i < range[1]; i++) assert.ok(cells[i].strength >= cells[i - 1].strength);
  }
  assert.deepEqual(cells[6], cells[12]);
  const hiddenRows = { columns: [{}], rows: values.map((voc, i) => ({ key: String(i), cells: [{ voc, damage: 0 }] })) };
  const ten = { ...hiddenRows, rows: hiddenRows.rows.slice(0, 10) };
  const onePlan = [{ min: 4.68, max: 4.72 }];
  assert.deepEqual(highlightHeatmap(ten, HIGHLIGHT_PLAN, onePlan, hiddenRows), highlightHeatmap(hiddenRows, HIGHLIGHT_PLAN, onePlan).slice(0, 10));
});

test('plan equal displayed deviations across different corridors cannot split at the quantile cutoff', () => {
  const heatmap = planMap([4.5, 4.3, 4.5, 4.3]);
  const plans = [{ min: 4.6, max: 4.7 }, { min: 4.4, max: 4.8 }, { min: 4.6, max: 4.7 }, { min: 4.4, max: 4.8 }];
  const [cells] = highlightHeatmap(heatmap, HIGHLIGHT_PLAN, plans);
  assert.deepEqual(cells.map(({ value }) => value), [-0.1, -0.1, -0.1, -0.1]);
  assert.ok(cells.every(cell => cell.muted === cells[0].muted && cell.strength === cells[0].strength));
});
