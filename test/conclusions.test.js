import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildConclusion, periodFactors } from '../site/js/core/conclusions.js';
import { rating } from './helpers/ratings.js';
const project = row => row.operations;
const rows = (mark, key, count = 1) => Array.from({length:count}, () => rating({mark,operations:[key]}));

test('J-14 tooltip facts deduplicate display aliases and retain entering/leaving groups', () => {
  const label = (_dimension, key) => ['A', 'B'].includes(key) ? 'Same' : key;
  const before = [...rows(1, 'A'), ...rows(3, 'Gone')];
  const current = [rating({ mark: 5, operations: ['A', 'B'] }), ...rows(4, 'New')];
  const result = periodFactors(before, current, project, label);
  const factors = [...result.positive, ...result.negative];
  const same = factors.find(factor => factor.name === 'Same');
  assert.deepEqual([same.ratings, same.previousRatings, same.voc, same.previousVoc], [1, 1, 5, 1]);
  for (const factor of factors) assert.ok(Math.abs(factor.markEffect + factor.mixEffect - factor.impact) < 1e-12);
  assert.deepEqual([factors.find(f => f.name === 'Gone').ratings, factors.find(f => f.name === 'Gone').voc], [0, null]);
  assert.deepEqual([factors.find(f => f.name === 'New').previousRatings, factors.find(f => f.name === 'New').previousVoc], [0, null]);
});

test('J-12 improving but imperfect operation is only a driver: static damage is not a decline', () => {
  const result = buildConclusion(rows(4,'A'),rows(3,'A'),project);
  assert.deepEqual(result.groups.map(g=>g.direction),['above']);
  assert.equal(result.positive[0].name,'A');
  assert.equal(result.positive[0].impact,1);
  assert.deepEqual(result.negative,[]);
});
test('J-12 both directions use net period contribution, not an individual rising day', () => {
  const before=[...rows(4,'A'),...rows(3,'B')];
  const current=[...rows(1,'A'),...rows(5,'A'),...rows(5,'B',2)];
  const result=buildConclusion(current,before,project);
  assert.equal(result.positive[0].name,'B');
  assert.equal(result.negative[0].name,'A');
  assert.equal(result.negative[0].impact,-0.5);
  assert.equal(result.positive[0].impact,1);
  assert.deepEqual(result.groups.map(g=>g.items.length),[1,1]);
});
test('J-12 no comparison or unchanged contribution invents no growth or decline',()=>{
  for(const [current,previous] of [[rows(3,'A'),[]],[[],rows(3,'A')],[rows(3,'A'),rows(3,'A')]]){
    assert.deepEqual(buildConclusion(current,previous,project).groups,[]);
  }
  assert.equal(buildConclusion(rows(3,'A'),[],project).delta,null);
});
test('J-12 strongest contributors first, deterministic ties, capacity at most three',()=>{
  const current=['D','C','B','A'].flatMap(key=>rows(1,key));
  const before=['A','B','C','D'].flatMap(key=>rows(5,key));
  assert.deepEqual(buildConclusion(current,before,project,undefined,100).groups[0].items.map(x=>x.factor.name),['A','B','C']);
});
test('J-12 same display name is consolidated before sign selection',()=>{
  const label=(_dimension,key)=>key==='A'||key==='B'?'One':key;
  const before=[...rows(1,'A'),...rows(5,'B'),...rows(5,'C')];
  const current=[...rows(5,'A'),...rows(1,'B'),...rows(4,'C')];
  const result=buildConclusion(current,before,project,label,3);
  assert.deepEqual(result.positive,[]);
  assert.deepEqual(result.negative.map(x=>x.name),['C']);
  const gain=buildConclusion([...rows(5,'A'),...rows(3,'B')],[...rows(1,'A'),...rows(5,'B')],project,label);
  assert.deepEqual(gain.groups.map(g=>g.direction),['above']);
  assert.equal(gain.positive[0].impact,1);
});
test('J-12 ignored reasons excluded after decomposition; their ratings remain in VOC',()=>{
  const before=[...rows(5,'Не дозвонились'),...rows(3,'A')];
  const current=[...rows(1,'Не дозвонились'),...rows(5,'A')];
  const result=buildConclusion(current,before,project);
  assert.equal(result.currentVoc,3);
  assert.equal(result.previousVoc,4);
  assert.equal(result.positive[0].name,'A');
  assert.deepEqual(result.negative,[]);
});
test('J-12 mix effects, entering/leaving and multi-operation facts preserve D-10',()=>{
  const before=[...rows(1,'A',3),...rows(5,'B')];
  const current=[...rows(1,'A'),...rows(5,'B',3),rating({mark:4,operations:['C','D']})];
  const result=periodFactors(before,current,project);
  const sum=[...result.positive,...result.negative].reduce((s,x)=>s+x.impact,0);
  assert.ok(Math.abs(sum-result.delta)<1e-12);
  const reversed=periodFactors(current,before,project);
  for(const factor of [...result.positive,...result.negative]){
    const other=[...reversed.positive,...reversed.negative].find(x=>x.name===factor.name);
    assert.ok(Math.abs(factor.impact+other.impact)<1e-12);
  }
});
