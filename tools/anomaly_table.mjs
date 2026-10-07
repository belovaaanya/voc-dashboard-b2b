/*
  Таблица аномалий для агента инсайтов: день, разрез, значение и отклонение от
  коридора предыдущих дней. Правило — ядро дашборда (`D-45`), контракт — docs/anomaly-table.md.

  node tools/anomaly_table.mjs [--source data|fixture] [--from YYYY-MM-DD --to YYYY-MM-DD] [--out DIR]
*/

import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ABOVE, ANOMALY_WINDOW_DAYS, BELOW, VOC_METRIC, compareAnomalies, detectAnomalies } from '../site/js/anomalies.js';
import { channelsOf } from '../site/js/dimensions.js';
import { formatCount, formatDate, formatNumber, formatVoc } from '../site/js/format.js';
import { createLabels } from '../site/js/labels.js';
import { ABOVE_PLAN, BELOW_PLAN, IN_PLAN } from '../site/js/plan.js';
import { customPeriod, defaultPeriod } from '../site/js/period.js';
import { roundDelta, roundDeviation, roundFrequency, roundVoc } from '../site/js/round.js';

export const COLUMNS = [
  'date',
  'channel',
  'metric',
  'dimension',
  'item',
  'value',
  'mean_10d',
  'std_10d',
  'band_low',
  'band_high',
  'delta',
  'deviation',
  'direction',
  'streak_days',
  'window_days',
  'ratings',
  'plan_min',
  'plan_max',
  'plan_status',
  'summary',
];

const DIMENSION_TITLE = {
  channel: 'канал целиком',
  segment: 'сегмент',
  trigger: 'операция',
  product: 'продукт',
  problem_type: 'категория негатива',
  problem: 'проблема',
};

const DIRECTION_CAPTION = { [BELOW]: 'ниже', [ABOVE]: 'выше' };
const PLAN_CAPTION = { [IN_PLAN]: 'в плане', [ABOVE_PLAN]: 'выше плана', [BELOW_PLAN]: 'ниже плана' };

/* VOC показывается как на дашборде (`D-21`), частотность — счётчик и десятые среднего */
const SHAPES = {
  voc: { level: roundVoc, delta: roundDelta, digits: 2, unit: '' },
  frequency: { level: roundFrequency, delta: roundFrequency, digits: 1, unit: ' упоминаний' },
};

export function buildAnomalyTable({ rows, reference, period }) {
  const label = createLabels(reference);
  const anomalies = channelsOf(rows).flatMap((channel) =>
    detectAnomalies({ rows: rows.filter((row) => row.channel === channel), reference, period, channel }).map(
      (anomaly) => ({ ...anomaly, channel }),
    ),
  );
  return anomalies.sort(compareAnomalies).map((anomaly) => tableRow(anomaly, anomaly.channel, label));
}

function tableRow(anomaly, channel, label) {
  const shape = SHAPES[anomaly.metric];
  const value = anomaly.metric === VOC_METRIC ? roundVoc(anomaly.value) : anomaly.value;
  return {
    date: anomaly.date,
    channel,
    metric: anomaly.metric,
    dimension: anomaly.dimension,
    item: label(anomaly.dimension, anomaly.key),
    value,
    mean_10d: shape.level(anomaly.mean),
    std_10d: shape.level(anomaly.std),
    band_low: shape.level(anomaly.low),
    band_high: shape.level(anomaly.high),
    delta: shape.delta(anomaly.delta),
    deviation: roundDeviation(anomaly.deviation),
    direction: anomaly.direction,
    streak_days: anomaly.streak,
    window_days: anomaly.windowValues,
    ratings: anomaly.ratings,
    plan_min: anomaly.plan ? roundVoc(anomaly.plan.min) : null,
    plan_max: anomaly.plan ? roundVoc(anomaly.plan.max) : null,
    plan_status: anomaly.planStatus,
    summary: summaryOf(anomaly, channel, label),
  };
}

function summaryOf(anomaly, channel, label) {
  const shape = SHAPES[anomaly.metric];
  const number = (value) => (anomaly.metric === VOC_METRIC ? formatVoc(value) : formatNumber(value, shape.digits));
  const signed = (value, digits) => `${value > 0 ? '+' : ''}${formatNumber(value, digits)}`;
  const where = anomaly.dimension === 'channel'
    ? `${label('channel', channel)}, канал целиком`
    : `${label('channel', channel)}, ${DIMENSION_TITLE[anomaly.dimension]} «${label(anomaly.dimension, anomaly.key)}»`;
  const subject = anomaly.metric === VOC_METRIC ? `VOC ${formatVoc(anomaly.value)}` : `${formatCount(anomaly.value)}${shape.unit}`;
  const spread = anomaly.deviation === null
    ? 'разброса в окне не было'
    : `${signed(roundDeviation(anomaly.deviation), 1)}σ`;

  const facts = [
    `${subject} ${DIRECTION_CAPTION[anomaly.direction]} коридора ${number(anomaly.low)}–${number(anomaly.high)} ` +
      `(среднее за ${ANOMALY_WINDOW_DAYS} дней ${number(anomaly.mean)}; ${signed(shape.delta(anomaly.delta), shape.digits)}, ${spread})`,
  ];
  if (anomaly.streak > 1) facts.push(`${anomaly.streak}-й день подряд`);
  if (anomaly.planStatus) facts.push(`${PLAN_CAPTION[anomaly.planStatus]} ${formatVoc(anomaly.plan.min)}–${formatVoc(anomaly.plan.max)}`);
  facts.push(anomaly.metric === VOC_METRIC ? `оценок ${formatCount(anomaly.ratings)}` : `оценок канала за день ${formatCount(anomaly.ratings)}`);

  return `${where}, ${formatDate(anomaly.date)}: ${facts.join('; ')}`;
}

export function toCsv(table) {
  const lines = [COLUMNS, ...table.map((entry) => COLUMNS.map((column) => entry[column]))];
  return `\uFEFF${lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCES = { data: 'site/data', fixture: 'site/fixture' };

function parseArgs(argv) {
  const options = { source: 'data', out: 'dist', from: null, to: null };
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index].startsWith('--') ? argv[index].slice(2) : null;
    if (!Object.hasOwn(options, name) || argv[index + 1] === undefined) {
      throw new Error(`Неизвестный или неполный аргумент: ${argv[index]}`);
    }
    options[name] = argv[index + 1];
  }
  if (!Object.hasOwn(SOURCES, options.source)) throw new Error(`--source: data или fixture, получено ${options.source}`);
  if ((options.from === null) !== (options.to === null)) throw new Error('--from и --to задаются вместе');
  return options;
}

async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const dir = path.join(ROOT, SOURCES[options.source]);
  const manifest = await readJson(path.join(dir, 'manifest.json'));
  const fileFor = (role) => {
    const entry = manifest.files?.find((file) => file.role === role);
    if (!entry) throw new Error(`${dir}/manifest.json: нет файла с role "${role}"`);
    return path.join(dir, entry.name);
  };

  const rows = await readJson(fileFor('ratings'));
  const reference = await readJson(fileFor('reference'));
  const period = options.from ? customPeriod(options.from, options.to) : defaultPeriod(manifest.period);
  const table = buildAnomalyTable({ rows, reference, period });

  const out = path.resolve(ROOT, options.out);
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, 'anomalies.json'), `${JSON.stringify(table, null, 2)}\n`);
  await writeFile(path.join(out, 'anomalies.csv'), toCsv(table));
  console.log(`${table.length} аномалий, ${period.from} … ${period.to} → ${path.join(out, 'anomalies.{json,csv}')}`);
}

if (process.argv[1] && (await realpath(process.argv[1])) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
