/** J-181: блоки форматируют только через core/format.js (D-20) — без своих месяцев, процентов, диапазонов и кавычек. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../site/js/blocks/', import.meta.url);
const sources = readdirSync(dir).filter((name) => name.endsWith('.js')).map((name) => [name, readFileSync(new URL(name, dir), 'utf8')]);

const RULES = [
  /* Полных названий месяцев в core/format.js нет — их список пока живёт в digest.js */
  ['свой список коротких месяцев', /'янв'/],
  ['процент с обычным пробелом', /\} %/],
  ['диапазон дат из двух formatDate', /formatDate\([^)]*\)\}–\$\{formatDate\(/],
  ['кавычки вокруг подставленного текста', /«\$\{/],
  ['своё округление доли', /Math\.round\([^)]*\* ?1000\) ?\/ ?10/],
];

const offenders = (files) => files.flatMap(([name, source]) => RULES.filter(([, pattern]) => pattern.test(source)).map(([rule]) => `${name}: ${rule}`));

test('J-181 блоки не форматируют месяцы, проценты, диапазоны и кавычки вручную', () => {
  assert.deepEqual(offenders(sources), []);
});

test('J-181 positive control: каждое правило ловит ручное форматирование', () => {
  const samples = ["['янв', 'фев']", '`${share} %`', '`${formatDate(a)}–${formatDate(b)}`', '`По запросу «${query}»`', 'Math.round(effect * 1000) / 10'];
  assert.deepEqual(offenders(samples.map((source, index) => [String(index), source])).length, RULES.length);
});
