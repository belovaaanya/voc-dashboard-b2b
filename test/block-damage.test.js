/** J-181: урон в блоках — только damageOf (core/verbatim.js) и elementDamage (core/antidrivers.js), без своей формулы. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const INLINE_DAMAGE = /negativeShare \* |\* (?:base\.)?gap\b|mentions \* \(/;
const files = ['blocks', 'components'].flatMap((folder) => {
  const dir = new URL(`../site/js/${folder}/`, import.meta.url);
  return readdirSync(dir).filter((name) => name.endsWith('.js')).map((name) => [`${folder}/${name}`, readFileSync(new URL(name, dir), 'utf8')]);
});

test('J-181 блоки и компоненты не считают урон сами', () => {
  assert.deepEqual(files.filter(([, source]) => INLINE_DAMAGE.test(source)).map(([name]) => name), []);
});

test('J-181 positive control: формулы урона из прошлых версий блоков ловятся', () => {
  for (const sample of ['item.negativeShare * base.gap', 'bucket.negativeShare * gap', 'share * base.gap', '(group.mentions * (group.voc - 5))']) {
    assert.ok(INLINE_DAMAGE.test(sample), sample);
  }
});
