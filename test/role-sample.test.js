import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ROLE_ORDER, buildRoles } from '../site/js/core/digest.js';
import { expandFirings } from '../site/js/core/firings.js';
import { defaultPeriod } from '../site/js/core/period.js';
import { VOC_21 } from '../site/js/core/voc-weighted.js';

const root = path.resolve(import.meta.dirname, '..');

function convertSample() {
  const out = mkdtempSync(path.join(tmpdir(), 'voc-role-sample-'));
  try {
    const result = spawnSync('python3', ['xlsx_to_json.py', '--source', path.join(root, 'data/voc-dashboard.xlsx'), '--out', out],
      { encoding: 'utf8', cwd: path.join(root, 'tools') });
    if (result.status !== 0) throw new Error(`xlsx_to_json.py: ${result.error?.message ?? result.stderr}`);
    const read = (name) => JSON.parse(readFileSync(path.join(out, name), 'utf8'));
    const manifest = read('manifest.json');
    const payload = (role) => read(manifest.files.find((file) => file.role === role).name);
    return { period: defaultPeriod(manifest.period_21), rows: payload('ratings-21'), reference: { ...payload('reference'), firings: expandFirings(payload('firings')) } };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const { period, rows, reference } = convertSample();
const page = (channel, source = reference) => buildRoles({
  rows: rows.filter((row) => row.channel === channel), period, reference: source, channel, version: VOC_21,
});
const shown = (value) => Number(value.toFixed(2));

for (const channel of ['АБМ', 'НИБ']) {
  test(`RS-1 ${channel}: every role tile of the sample SHOULD have VOC 2.1, its delta and a full line`, () => {
    const { roles, others } = page(channel);
    assert.deepEqual(roles.map(({ role }) => role), ROLE_ORDER);
    for (const { role, voc, delta, missing, covered, sufficient, weekly, drivers, antidrivers } of roles) {
      assert.equal(missing, null, role);
      assert.ok(Number.isFinite(voc) && Number.isFinite(delta), role);
      assert.equal(covered, 1, `${role}: все срабатывания вошли в расчёт`);
      assert.ok(sufficient, role);
      assert.ok(weekly.length >= 5 && weekly.every((week) => Number.isFinite(week.voc)), `${role}: линия без разрывов`);
      assert.ok(drivers.length && antidrivers.length, `${role}: есть драйверы и антидрайверы`);
    }
    assert.ok(Number.isFinite(others.find(({ role }) => role === 'ЛПР').voc), 'ЛПР — в списке других ролей');
  });

  test(`RS-2 ${channel}: the VOC 2.1 plan of the sample SHOULD leave roles below, inside and above the corridor`, () => {
    const { plan, roles } = page(channel);
    assert.equal(plan.voc, VOC_21);
    const states = roles.map(({ voc }) => (shown(voc) < plan.min ? 'ниже' : shown(voc) > plan.max ? 'выше' : 'в плане'));
    assert.deepEqual([...new Set(states)].sort(), ['в плане', 'выше', 'ниже']);
  });
}

test('RS-3 without firings the tiles SHOULD stay empty: positive control of RS-1', () => {
  const { roles } = page('АБМ', { ...reference, firings: [] });
  assert.ok(roles.every(({ voc, missing }) => voc === null && missing));
});
