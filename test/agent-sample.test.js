import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ANOMALY_TRACKS } from '../site/js/core/anomalies.js';
import { calendarEventsOf, insightsOf } from '../site/js/state/event-analysis.js';
import { DIMENSIONS, channelsOf } from '../site/js/core/dimensions.js';
import { createLabels } from '../site/js/core/labels.js';
import { defaultPeriod } from '../site/js/core/period.js';
import { createSelector } from '../site/js/state/selection.js';
import { buildAnomalyTable } from '../tools/anomaly_table.mjs';

const root = path.resolve(import.meta.dirname, '..');
const python = (args) => spawnSync('python3', args, { encoding: 'utf8', cwd: path.join(root, 'tools') });

/* Сэмпл собирается тем же конвертером, что и deploy: site/data в git не лежит */
function convertSample() {
  const out = mkdtempSync(path.join(tmpdir(), 'voc-agent-sample-'));
  try {
    const result = python(['xlsx_to_json.py', '--source', path.join(root, 'data/voc-dashboard.xlsx'), '--out', out]);
    if (result.status !== 0) throw new Error(`xlsx_to_json.py: ${result.error?.message ?? result.stderr}`);
    const read = (name) => JSON.parse(readFileSync(path.join(out, name), 'utf8'));
    const manifest = read('manifest.json');
    const fileFor = (role) => manifest.files.find((file) => file.role === role).name;
    return { period: defaultPeriod(manifest.period), rows: read(fileFor('ratings')), reference: read(fileFor('reference')) };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const { period, rows, reference } = convertSample();
const label = createLabels(reference);
const keyOf = ({ date, channel, metric, dimension, item }) => [date, channel, metric, dimension, item].join('|');

function contextOf(channel) {
  const state = { channel, filters: {}, focus: null };
  return { rows, state, period, reference, label, select: createSelector({ rows, state, period, dimensions: DIMENSIONS, reference }) };
}

const insightsFor = (channel) => insightsOf(contextOf(channel));

test('AG-1 every agent answer of the sample SHOULD land on an insight row of its channel (D-51)', () => {
  assert.ok(reference.insights.length > 0, 'в сэмпле есть лист insights');
  for (const channel of new Set(reference.insights.map((answer) => answer.channel))) {
    const commented = insightsFor(channel).filter(({ comment }) => comment).map(({ comment }) => comment);
    const expected = reference.insights.filter((answer) => answer.channel === channel).map(({ comment }) => comment);
    assert.deepEqual(commented.sort(), [...expected].sort(), `${channel}: ответ без строки — ключ или значение разошлись с выгрузкой`);
  }
});

test('AG-2 sample answers SHOULD stay out of the calendar: its rows are typed by rule, the comment feeds the conclusion only (R-43)', () => {
  for (const channel of new Set(reference.insights.map((answer) => answer.channel))) {
    const context = contextOf(channel);
    assert.ok(insightsOf(context).some(({ comment }) => comment), `${channel}: positive control — ответы легли на строки вывода`);
    assert.ok(calendarEventsOf(context).every(({ comment, importance }) => comment === undefined && importance === undefined), channel);
  }
});

test('AG-3 anomaly table SHOULD hold exactly the rows the block picks from without filters: a dropped row leaves its answer nowhere to land (D-51)', () => {
  const table = buildAnomalyTable({ rows, reference, period });
  for (const channel of channelsOf(rows)) {
    const shown = insightsFor(channel).map((insight) => keyOf({ ...insight, item: label(insight.dimension, insight.key) }));
    const listed = table.filter((entry) => entry.channel === channel).map(keyOf);
    assert.deepEqual(listed.sort(), shown.sort(), channel);
  }
});

test('AG-4 export check SHOULD accept exactly the metric and dimension pairs the anomaly table produces', () => {
  const result = python(['-c', 'import json, voc_schema; print(json.dumps(voc_schema.INSIGHT_DIMENSIONS))']);
  assert.equal(result.status, 0, result.stderr);
  const sorted = (byMetric) => Object.fromEntries(Object.entries(byMetric).map(([metric, dimensions]) => [metric, [...dimensions].sort()]));
  const tracks = {};
  for (const { metric, dimension } of ANOMALY_TRACKS) (tracks[metric] ??= []).push(dimension);
  assert.deepEqual(sorted(JSON.parse(result.stdout)), sorted(tracks));
});
