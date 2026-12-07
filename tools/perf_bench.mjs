/* Замер JS дашборда без layout браузера, только время — docs/ui-shell.md#скорость */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');

/* Сценарии — переходы по URL, как назад/вперёд в браузере: каждый перестраивает весь дашборд */
export const SCENARIOS = [
  ['channel', '?channel=НИБ'],
  ['channel-back', '?channel=АБМ'],
  ['period', '?channel=АБМ&preset=custom&from=2026-04-01&to=2026-04-30'],
  ['filter', '?channel=АБМ&segment=ММБ'],
  ['focus', '?channel=АБМ&focus=2026-05-21'],
  ['repeat', '?channel=АБМ'],
  /* Клик по карточке сегмента и его снятие, фильтр продукта — его триггеры; оба канала, срезы до этого не открывались */
  ['card-abm', '?channel=АБМ&segment=СБ'],
  ['card-off-abm', '?channel=АБМ'],
  ['product-abm', '?channel=АБМ&trigger=Отправка платежа,Подтверждение платежа'],
  ['card-nib', '?channel=НИБ&segment=СБ'],
  ['card-off-nib', '?channel=НИБ'],
  ['product-nib', '?channel=НИБ&trigger=Импорт реестра платежей,Отправка платежа'],
];

function parseArgs(argv) {
  const args = { runs: 3, json: false, child: false, fixture: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--runs') args.runs = Number(argv[(i += 1)]);
    else if (argv[i] === '--json') args.json = true;
    else if (argv[i] === '--child') args.child = true;
    else if (argv[i] === '--fixture') args.fixture = true;
    else throw new Error(`Неизвестный аргумент: ${argv[i]}`);
  }
  if (!Number.isInteger(args.runs) || args.runs < 1) throw new Error('--runs: нужно целое число ≥ 1');
  return args;
}

async function measureOnce(options) {
  const { installBrowser } = await import(pathToFileURL(path.join(ROOT, 'test', 'helpers', 'dashboard-harness.js')));
  const { document, go } = installBrowser({ fixture: options.fixture });
  const pending = () => document.body.querySelectorAll('.state--loading').length > 0
    || !document.body.querySelector('.card');
  const errors = () => document.body.querySelectorAll('.state--error').length;

  const started = performance.now();
  await import(pathToFileURL(path.join(SITE, 'js', 'main.js')));
  /* paint — показан график, load — готово всё, включая отложенные блоки и прямую речь */
  const painted = () => {
    const chart = document.body.querySelector('.card--dynamics');
    return Boolean(chart) && !chart.querySelector('.state--loading');
  };
  let paint = null;
  for (let attempt = 0; attempt < 30000 && pending(); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    if (paint === null && painted()) paint = performance.now() - started;
  }
  if (pending()) throw new Error('дашборд не дошёл до отрисовки');
  const timings = { paint: paint ?? performance.now() - started, load: performance.now() - started };

  /* `<шаг>` — до обновления страницы, `<шаг>-full` — с отложенным кадром; его ошибки тоже считаются */
  for (const [name, query] of SCENARIOS) {
    const start = performance.now();
    go(query);
    timings[name] = performance.now() - start;
    /* Отложенный кадр (rAF и таймер) наступает и без скелета: прежнее содержимое стоит до него (docs/ui-shell.md) */
    for (let frame = 0; frame < 2; frame += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    for (let attempt = 0; attempt < 30000 && pending(); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 1));
    if (pending()) throw new Error(`${name}: отложенные блоки не дорисовались`);
    timings[`${name}-full`] = performance.now() - start;
    if (errors()) throw new Error(`${name}: блоков в состоянии ошибки: ${errors()}`);
  }
  if (errors()) throw new Error(`блоков в состоянии ошибки: ${errors()}`);
  return timings;
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.child) {
    process.stdout.write(JSON.stringify(await measureOnce(args)));
    return;
  }
  if (!args.fixture && !existsSync(path.join(SITE, 'data', 'manifest.json'))) {
    throw new Error('нет site/data/manifest.json — сначала python3 tools/xlsx_to_json.py');
  }
  /* Каждый прогон — новый процесс: кэши модулей прошлого прогона не должны ускорять следующий */
  const runs = [];
  for (let run = 0; run < args.runs; run += 1) {
    const flags = ['--child', ...(args.fixture ? ['--fixture'] : [])];
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...flags], { encoding: 'utf8', maxBuffer: 1 << 24 });
    if (child.status !== 0) throw new Error(child.stderr.trim().split('\n').slice(-3).join('\n'));
    runs.push(JSON.parse(child.stdout));
  }
  const result = Object.fromEntries(Object.keys(runs[0]).map((name) => [name, Math.round(median(runs.map((run) => run[name])))]));
  if (args.json) {
    console.log(JSON.stringify(result));
    return;
  }
  console.log(`медиана ${args.runs} прогонов, мс`);
  for (const [name, ms] of Object.entries(result)) console.log(`${name.padEnd(18)}${String(ms).padStart(6)}`);
}

main().catch((error) => {
  console.error(`Ошибка: ${error.message}`);
  process.exit(1);
});
