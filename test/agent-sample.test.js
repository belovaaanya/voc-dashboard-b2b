import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { insightsOf } from '../site/js/blocks/insights.js';
import { DIMENSIONS } from '../site/js/dimensions.js';
import { createLabels } from '../site/js/labels.js';
import { defaultPeriod } from '../site/js/period.js';
import { createSelector } from '../site/js/selection.js';

const root = path.resolve(import.meta.dirname, '..');

/* Сэмпл собирается тем же конвертером, что и deploy: site/data в git не лежит */
function convertSample() {
  const out = mkdtempSync(path.join(tmpdir(), 'voc-agent-sample-'));
  const result = spawnSync('python3', [path.join(root, 'tools/xlsx_to_json.py'), '--source', path.join(root, 'data/voc-dashboard.xlsx'), '--out', out], { encoding: 'utf8' });
  if (result.status !== 0) {
    rmSync(out, { recursive: true, force: true });
    throw new Error(`xlsx_to_json.py: ${result.error?.message ?? result.stderr}`);
  }
  const read = (name) => JSON.parse(readFileSync(path.join(out, name), 'utf8'));
  const manifest = read('manifest.json');
  const fileFor = (role) => manifest.files.find((file) => file.role === role).name;
  const sample = { manifest, rows: read(fileFor('ratings')), reference: read(fileFor('reference')) };
  rmSync(out, { recursive: true, force: true });
  return sample;
}

test('AG-1 every agent answer of the sample SHOULD land on a shown insight of its channel (D-51)', () => {
  const { manifest, rows, reference } = convertSample();
  const period = defaultPeriod(manifest.period);
  assert.ok(reference.insights.length > 0, 'в сэмпле есть лист insights');

  for (const channel of new Set(reference.insights.map((answer) => answer.channel))) {
    const state = { channel, filters: {}, focus: null };
    const context = {
      rows,
      state,
      period,
      reference,
      label: createLabels(reference),
      select: createSelector({ rows, state, period, dimensions: DIMENSIONS, reference }),
    };
    const commented = insightsOf(context).filter(({ comment }) => comment);
    const expected = reference.insights.filter((answer) => answer.channel === channel).map(({ comment }) => comment);
    assert.deepEqual(commented.map(({ comment }) => comment).sort(), [...expected].sort(), `${channel}: ответ без строки — ключ или значение разошлись с выгрузкой`);
  }
});
