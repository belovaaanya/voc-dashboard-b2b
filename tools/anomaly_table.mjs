/*
  Таблица аномалий для агента инсайтов: рабочий день, разрез, значение и отклонение
  от коридора предыдущих рабочих дней. Правило — `D-47`, контракт — docs/anomaly-table.md.

  node tools/anomaly_table.mjs [--xlsx FILE | --source data|fixture] [--from YYYY-MM-DD --to YYYY-MM-DD] [--out DIR]
*/

import { spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ABOVE, BELOW, VOC_METRIC, compareAnomalies, detectAnomalies, distinctAnomalies, measureEvents, tableValue } from '../site/js/core/anomalies.js';
import { latestDate } from '../site/js/core/dates.js';
import { channelsOf } from '../site/js/core/dimensions.js';
import { formatDate, formatDelta, formatNumber, formatRatings, formatSigned, formatVoc, plural } from '../site/js/core/format.js';
import { createLabels } from '../site/js/core/labels.js';
import { ABOVE_PLAN, BELOW_PLAN, IN_PLAN } from '../site/js/core/plan.js';
import { customPeriod, defaultPeriod } from '../site/js/core/period.js';
import { roundDelta, roundDeviation, roundFrequency, roundVoc } from '../site/js/core/round.js';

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
  segment: 'сегмент',
  trigger: 'операция',
  product: 'продукт',
  problem_type: 'категория негатива',
  problem: 'проблема',
  os: 'ОС',
  category: 'категория основного негатива',
};

const DIRECTION_CAPTION = { [BELOW]: 'ниже', [ABOVE]: 'выше' };
const PLAN_CAPTION = { [IN_PLAN]: 'в плане', [ABOVE_PLAN]: 'выше плана', [BELOW_PLAN]: 'ниже плана' };

/* Уровни VOC — как на дашборде (`D-21`), частотности — десятые (`D-47`) */
const SHAPES = {
  voc: { level: roundVoc, delta: roundDelta },
  frequency: { level: roundFrequency, delta: roundFrequency },
};

export function buildAnomalyTable({ rows, reference, period, dataEnd = latestDate(rows), minimumRatings }) {
  const label = createLabels(reference);
  return channelsOf(rows)
    .flatMap((channel) => {
      const channelRows = rows.filter((row) => row.channel === channel);
      /* Агент видит те же события, что блок: малые разрезы отброшены (R-25), праздник в будни — выходной */
      return measureEvents({ anomalies: distinctAnomalies(detectAnomalies({ rows: channelRows, reference, period, channel, dataEnd, holidaysAsRest: true })), rows: channelRows, period, reference, minimumRatings, holidaysAsRest: true });
    })
    .sort(compareAnomalies)
    .map((anomaly) => tableRow(anomaly, label));
}

function tableRow(anomaly, label) {
  const shape = SHAPES[anomaly.metric];
  return {
    date: anomaly.date,
    channel: anomaly.channel,
    metric: anomaly.metric,
    dimension: anomaly.dimension,
    item: label(anomaly.dimension, anomaly.key),
    value: tableValue(anomaly),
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
    summary: summaryOf(anomaly, label),
  };
}

function summaryOf(anomaly, label) {
  const isVoc = anomaly.metric === VOC_METRIC;
  const level = isVoc ? formatVoc : (value) => formatNumber(value, 1);
  const channel = label('channel', anomaly.channel);
  const where = anomaly.dimension === 'channel'
    ? `${channel}, канал целиком`
    : `${channel}, ${DIMENSION_TITLE[anomaly.dimension]} «${label(anomaly.dimension, anomaly.key)}»`;
  const subject = isVoc ? `VOC ${formatVoc(anomaly.value)}` : formatRatings(anomaly.value);
  const delta = isVoc ? formatDelta(roundDelta(anomaly.delta)) : formatSigned(roundFrequency(anomaly.delta), 1);
  const spread = anomaly.deviation === null ? 'разброса в окне не было' : `${formatSigned(roundDeviation(anomaly.deviation), 1)}σ`;
  const window = `${anomaly.windowValues} ${plural(anomaly.windowValues, ['рабочий день', 'рабочих дня', 'рабочих дней'])}`;

  const facts = [
    `${subject} ${DIRECTION_CAPTION[anomaly.direction]} коридора ${level(anomaly.low)}–${level(anomaly.high)} ` +
      `(среднее за ${window} ${level(anomaly.mean)}; ${delta}, ${spread})`,
  ];
  if (anomaly.streak > 1) facts.push(`${anomaly.streak}-й рабочий день подряд`);
  if (anomaly.planStatus) facts.push(`${PLAN_CAPTION[anomaly.planStatus]} ${formatVoc(anomaly.plan.min)}–${formatVoc(anomaly.plan.max)}`);
  if (isVoc) facts.push(`${formatRatings(anomaly.ratings)} за день`);
  else if (anomaly.dimension !== 'channel') facts.push(`всего за день ${formatRatings(anomaly.ratings)} в канале`);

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

export function parseArgs(argv) {
  const options = { xlsx: null, source: null, out: null, from: null, to: null };
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index].startsWith('--') ? argv[index].slice(2) : null;
    if (!Object.hasOwn(options, name) || argv[index + 1] === undefined) {
      throw new Error(`Неизвестный или неполный аргумент: ${argv[index]}`);
    }
    options[name] = argv[index + 1];
  }
  if (options.xlsx === '') throw new Error('--xlsx: пустой путь');
  if (options.xlsx && options.source) throw new Error('--xlsx и --source взаимоисключающие');
  if (options.source && !Object.hasOwn(SOURCES, options.source)) {
    throw new Error(`--source: data или fixture, получено ${options.source}`);
  }
  if ((options.from === null) !== (options.to === null)) throw new Error('--from и --to задаются вместе');
  return {
    ...options,
    source: options.xlsx ? null : options.source ?? 'data',
    out: options.out ? path.resolve(options.out) : path.join(ROOT, 'dist'),
  };
}

async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

async function readSource(dir) {
  const manifest = await readJson(path.join(dir, 'manifest.json'));
  const fileFor = (role) => {
    const entry = manifest.files?.find((file) => file.role === role);
    if (!entry) throw new Error(`${dir}/manifest.json: нет файла с role "${role}"`);
    return path.join(dir, entry.name);
  };
  return { manifest, rows: await readJson(fileFor('ratings')), reference: await readJson(fileFor('reference')) };
}

function runPython(script, args) {
  const result = spawnSync('python3', [path.join(ROOT, 'tools', script), ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${script}: ${result.error?.message ?? (result.stderr || result.stdout).trim()}`);
}

/* Исходный Excel проходит те же проверка и конвертер, что и deploy (data-model §3, §9) */
async function convertXlsx(file) {
  const source = path.resolve(file);
  await access(source).catch(() => {
    throw new Error(`--xlsx: нет файла ${source}`);
  });
  runPython('check_data.py', ['--source', source]);
  const dir = await mkdtemp(path.join(tmpdir(), 'voc-anomalies-'));
  try {
    runPython('xlsx_to_json.py', ['--source', source, '--out', dir]);
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  return dir;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const dir = options.xlsx ? await convertXlsx(options.xlsx) : path.join(ROOT, SOURCES[options.source]);
  try {
    const { manifest, rows, reference } = await readSource(dir);
    const period = options.from ? customPeriod(options.from, options.to) : defaultPeriod(manifest.period);
    const table = buildAnomalyTable({ rows, reference, period });

    await mkdir(options.out, { recursive: true });
    await writeFile(path.join(options.out, 'anomalies.json'), `${JSON.stringify(table, null, 2)}\n`);
    await writeFile(path.join(options.out, 'anomalies.csv'), toCsv(table));
    console.log(`${table.length} аномалий, ${period.from} … ${period.to} → ${path.join(options.out, 'anomalies.{json,csv}')}`);
  } finally {
    if (options.xlsx) await rm(dir, { recursive: true, force: true });
  }
}

const invokedAs = process.argv[1] ? await realpath(process.argv[1]).catch(() => null) : null;
if (invokedAs === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
