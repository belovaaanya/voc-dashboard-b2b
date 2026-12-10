/*
  Визуальная сверка: снимает дашборд в headless Chrome в состояниях аудита и
  прогоняет проверки tools/visual_audit_checks.mjs. Контракт — docs/slice-gate.md («Визуальная сверка»).

  node tools/visual_audit.mjs [--only check,check] [--state name] [--width 1600] [--out DIR]
*/

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEVELOPER_WAIT_MS } from '../site/js/io/desktop.js';
import { CHECKS, INTERACTIONS, auditStates, findings, navReflowFindings, navShiftFindings, requestedPage, selectFindings, textStyleCount, updateFindings } from './visual_audit_checks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const WIDTHS = [1600, 1280, 1200];
const HEIGHT = 1342;
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

export function parseArgs(argv) {
  const args = { only: null, state: null, width: null, frames: false, out: path.join(ROOT, 'dist', 'visual-audit') };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i + 1];
    if (argv[i] === '--frames') {
      args.frames = true;
      continue;
    }
    if (argv[i] === '--only') args.only = value.split(',');
    else if (argv[i] === '--state') args.state = value;
    else if (argv[i] === '--width') args.width = Number(value);
    else if (argv[i] === '--out') args.out = path.resolve(value);
    else throw new Error(`Неизвестный аргумент: ${argv[i]}`);
    i += 1;
  }
  for (const check of args.only ?? []) {
    if (!CHECKS[check]) throw new Error(`Неизвестная проверка: ${check}`);
  }
  return args;
}

export function ensureData() {
  if (existsSync(path.join(SITE, 'data', 'manifest.json'))) return;
  const result = spawnSync('python3', [path.join(ROOT, 'tools', 'xlsx_to_json.py')], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Не собралась выгрузка site/data: ${result.stderr}`);
}

export function serveSite() {
  const server = createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    /* Режим разработчика, как у локального start.sh: состояния снимают страницы «в разработке» и полное меню */
    if (pathname === '/api/developer') {
      response.writeHead(200, { 'Content-Type': TYPES['.json'] }).end('{"developer": true}');
      return;
    }
    const file = path.join(SITE, pathname.endsWith('/') ? `${pathname}index.html` : pathname);
    if (!file.startsWith(SITE)) {
      response.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* live — прокрутка и растр как у пользователя: без флагов детерминизма снимков (замер tools/scroll_bench.mjs) */
export async function launchChrome({ scrollbars = false, live = false } = {}) {
  if (!existsSync(CHROME)) throw new Error(`Chrome не найден: ${CHROME}. Укажите CHROME_PATH.`);
  const profile = await mkdtemp(path.join(tmpdir(), 'visual-audit-'));
  /* Детерминированный растр: снимки сравниваются попиксельно (slice-gate) */
  const deterministic = [
    '--disable-gpu', '--font-render-hinting=none', '--disable-font-subpixel-positioning', '--disable-partial-raster',
    '--run-all-compositor-stages-before-draw', '--disable-threaded-animation', '--disable-threaded-scrolling',
  ];
  const chrome = spawn(CHROME, [
    '--headless=new', ...(live ? [] : deterministic), ...(scrollbars ? [] : ['--hide-scrollbars']), '--no-first-run', '--no-default-browser-check',
    '--force-color-profile=srgb', '--disable-lcd-text',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });
  const exited = new Promise((resolve) => {
    chrome.once('exit', resolve);
    chrome.once('error', resolve);
  });
  const running = () => chrome.exitCode === null && chrome.signalCode === null;
  const stop = async () => {
    if (running()) chrome.kill();
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000).unref())]);
    /* Процессы Chrome дописывают кэш профиля и после выхода главного: ENOTEMPTY */
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };

  let socket;
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let attempt = 0; attempt < 100 && running() && !existsSync(portFile); attempt += 1) await sleep(100);
    if (!existsSync(portFile)) throw new Error(`Chrome не открыл порт отладки: ${CHROME}`);
    const [port] = (await readFile(portFile, 'utf8')).split('\n');
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find(({ type }) => type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('Не удалось подключиться к Chrome по CDP')), { once: true });
    });
  } catch (error) {
    await stop();
    throw error;
  }

  let sequence = 0;
  const pending = new Map();
  const handlers = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.method) for (const handler of handlers.get(message.method) ?? []) handler(message.params);
    if (!pending.has(message.id)) return;
    pending.get(message.id)(message);
    pending.delete(message.id);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    sequence += 1;
    pending.set(sequence, (message) => (message.error ? reject(new Error(`${method}: ${message.error.message}`)) : resolve(message.result)));
    socket.send(JSON.stringify({ id: sequence, method, params }));
  });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const close = async () => {
    socket.close();
    await stop();
  };
  const on = (method, handler) => handlers.set(method, [...(handlers.get(method) ?? []), handler]);
  const off = (method, handler) => handlers.set(method, (handlers.get(method) ?? []).filter((item) => item !== handler));
  return { send, evaluate, close, on, off };
}

export const READY = `(async () => {
  const ready = () => document.querySelector('.card') && !document.querySelector('.state--loading');
  for (let attempt = 0; attempt < 150 && !ready(); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!ready()) throw new Error('страница не дошла до отрисовки за 15 с');
  await document.fonts.ready;
  return true;
})()`;

/*
  Страница «в разработке» без режима разработчика уходит на «Главную» с переписанным адресом, и проверки молча мерят её.
  Режим ждёт ответа `api/developer` не дольше DEVELOPER_WAIT_MS — под нагрузкой первая загрузка не успевает: одна повторная
*/
async function openPage(browser, origin, query, name) {
  const expected = requestedPage(query);
  if (!expected) throw new Error(`${name}: адрес ${query} не называет страницу`);
  let landed;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await browser.send('Page.navigate', { url: `${origin}/${query}` });
    await sleep(300);
    await browser.evaluate(READY);
    landed = await browser.evaluate(`new URLSearchParams(location.search).get('page')`);
    if (landed === expected) return;
  }
  throw new Error(`${name}: адрес ${query} переписан на ${landed ? `page=${landed}` : 'адрес без page («Главная»)'} — режим разработчика не включился: api/developer не ответил за ${DEVELOPER_WAIT_MS} мс`);
}

/* Клик — подпись кнопки или { text, within }: одна подпись бывает у табов разных карточек («ФО») */
export function clickByText(click) {
  const { text: label, within = 'body' } = typeof click === 'string' ? { text: click } : click;
  return `(() => {
    const shown = (node) => [...node.childNodes].map((child) => (child.nodeType === 3 ? child.textContent : child.closest?.('.visually-hidden') ? '' : shown(child))).join('');
    const target = [...document.querySelectorAll(${JSON.stringify(within)} + ' :is(button, [role=tab])')].find((node) => shown(node).trim() === ${JSON.stringify(label)});
    if (!target) return false;
    target.click();
    return true;
  })()`;
}

/* Выполняется в странице: собирает только измерения, решения принимают проверки */
function collect() {
  const box = (node) => {
    const r = node.getBoundingClientRect();
    return { left: r.left + scrollX, top: r.top + scrollY, right: r.right + scrollX, bottom: r.bottom + scrollY };
  };
  /* Видимый текст: скрытая для глаз полная подпись кода (D-53) в отчёт и в поиск таба не попадает */
  const shown = (node) => [...node.childNodes].map((child) => (child.nodeType === 3 ? child.textContent : child.closest?.('.visually-hidden') ? '' : shown(child))).join('');
  const text = (node) => shown(node).trim().replace(/\s+/g, ' ').slice(0, 60);
  /* J-40, J-41: блок — ближайшая карточка блока, а не группа вокруг неё; шапка группы — сама группа */
  const blockOf = (node) => {
    const card = node.closest('.card:not(.card--group)') ?? node.closest('.card');
    const title = card?.querySelector(':scope > .card__head .card__title');
    /* Заголовок, скрытый для глаз (заголовок группы уже назвал блок), — всё равно имя блока в отчёте */
    if (card) return (title && (text(title) || title.textContent.trim().slice(0, 60))) || card.className;
    return node.closest('#header') ? 'Шапка' : 'страница';
  };
  const visible = (node) => {
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(node).visibility !== 'hidden';
  };

  const clipBounds = (clipRect) => Object.fromEntries(
    ['x', 'y', 'width', 'height'].map((name) => [name, Number(clipRect?.getAttribute(name) ?? (name === 'width' || name === 'height' ? Infinity : 0))]),
  );

  const plotBox = (plot, clipRect) => {
    if (!plot || !clipRect) return null;
    const matrix = plot.getScreenCTM();
    const corner = (x, y) => new DOMPoint(x, y).matrixTransform(matrix);
    const { x, y, width, height } = clipBounds(clipRect);
    const start = corner(x, y);
    const end = corner(x + width, y + height);
    return { left: start.x + scrollX, top: start.y + scrollY, right: end.x + scrollX, bottom: end.y + scrollY };
  };

  /* Подпись срезает ближайший контейнер с overflow, а не сам svg (у него overflow: visible) */
  const clipFrame = (node) => {
    for (let current = node; current; current = current.parentElement) {
      if (getComputedStyle(current).overflow !== 'visible') return current;
    }
    return document.documentElement;
  };

  const clipOf = (group) => {
    const clipId = group?.getAttribute('clip-path')?.match(/#([^)]+)/)?.[1];
    return clipId ? document.getElementById(clipId)?.querySelector('rect') : null;
  };
  const union = (rects) => (rects.length ? {
    left: Math.min(...rects.map(({ left }) => left)),
    top: Math.min(...rects.map(({ top }) => top)),
    right: Math.max(...rects.map(({ right }) => right)),
    bottom: Math.max(...rects.map(({ bottom }) => bottom)),
  } : null);

  const charts = [...document.querySelectorAll('.chart-svg')].filter(visible).map((svg) => {
    const marks = svg.querySelector('.chart-marks');
    const series = svg.querySelector('.chart-series');
    const clipRect = clipOf(marks);
    return {
      block: blockOf(svg),
      scale: { x: svg.getScreenCTM()?.a, y: svg.getScreenCTM()?.d },
      frame: box(clipFrame(svg)),
      yLabels: [...svg.querySelectorAll('.chart-axis-label--y')].map((node) => ({ text: text(node), rect: box(node) })),
      axisLabels: [...svg.querySelectorAll('.chart-axis-label')].map((node) => ({ text: text(node), rect: box(node) })),
      pointLabels: [...svg.querySelectorAll('.chart-point-label')].map((node) => ({ text: text(node), x: Number(node.getAttribute('x')), rect: box(node) })),
      plot: clipBounds(clipRect),
      plotRect: plotBox(marks, clipRect),
      seriesRect: plotBox(series, clipOf(series)),
      grid: union([...svg.querySelectorAll('.chart-grid line')].map(box)),
      markers: [...svg.querySelectorAll('.chart-point')].map((node) => ({
        cx: Number(node.getAttribute('cx')),
        cy: Number(node.getAttribute('cy')),
        r: Number(node.getAttribute('r')),
        stroke: Number.parseFloat(getComputedStyle(node).strokeWidth) / node.getScreenCTM().a,
        label: node.getAttribute('aria-label')?.split(':')[0] ?? '',
        rect: box(node),
      })),
    };
  });

  /* Цитата карточки — две строки по макету; тег разреза, значение фильтра (E-01) и подпись строки антидрайверов (R-47) режутся, только когда полный текст в подсказке */
  const intendedTruncation = '.verbatim-card__quote, .tag--truncate:has(> [title]), .filters__control-label:has(> [title]), .heatmap__row-label:has(> [title])';
  const truncated = [...document.querySelectorAll('body *')].filter((node) => {
    if (!visible(node) || node.matches(intendedTruncation)) return false;
    const style = getComputedStyle(node);
    const clampedLines = style.webkitLineClamp && style.webkitLineClamp !== 'none' && node.scrollHeight > node.clientHeight + 1;
    return (style.textOverflow === 'ellipsis' && node.scrollWidth > node.clientWidth + 1) || clampedLines;
  }).map((node) => ({ block: blockOf(node), text: text(node) }));

  const baselineGroup = (name, selector) => ({
    name,
    items: [...document.querySelectorAll(selector)].filter(visible).map((node) => ({ text: text(node), bottom: box(node).bottom })),
  });
  const baselines = [
    baselineGroup('VOC сегментов', '.metric--segment .metric__value'),
    baselineGroup('Вторая строка метрик', '.metric--tally .metric__value'),
  ];

  /* Строки текста, а не дети панели: фильтры и подписи каналов переносятся внутри себя, панель этого не видит */
  const textLines = (root) => {
    const lines = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim() || !visible(node.parentElement) || node.parentElement.closest('.visually-hidden')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (r.width > 0 && r.height > 0) lines.push({ left: r.left + scrollX, top: r.top + scrollY, right: r.right + scrollX, bottom: r.bottom + scrollY });
      }
    }
    return lines;
  };
  const header = [...document.querySelectorAll('.shell-head__bar')].flatMap(textLines);

  /* Строка обрезается контейнерами с overflow до карточки: скрытый клампом хвост цитаты не налезает ни на что */
  const clipToFrames = (owner, card, rect) => {
    let clipped = rect;
    for (let current = owner; current && current !== card.parentElement; current = current.parentElement) {
      if (getComputedStyle(current).overflow === 'visible') continue;
      const frame = box(current);
      clipped = {
        left: Math.max(clipped.left, frame.left), top: Math.max(clipped.top, frame.top),
        right: Math.min(clipped.right, frame.right), bottom: Math.min(clipped.bottom, frame.bottom),
      };
    }
    return clipped.right - clipped.left > 0 && clipped.bottom - clipped.top > 0 ? clipped : null;
  };

  /*
    Строки с владельцем: налезание считается между разными элементами; подписи графика — своими проверками.
    Слот шапки — один владелец вместе со своей рамкой: бейдж на заголовке налезает рамкой, а не текстом
  */
  const cardTexts = [...document.querySelectorAll('.card')].filter(visible).map((card) => {
    const owners = new Map();
    const ownerId = (node) => {
      const owner = node.closest('.card__tools > *') ?? node;
      if (!owners.has(owner)) owners.set(owner, owners.size);
      return owners.get(owner);
    };
    /* Текст вложенного блока принадлежит ему, а не группе: иначе строка пересекалась бы сама с собой */
    const own = (node) => node.closest('.card') === card;
    const lines = [...card.querySelectorAll('.card__tools > *')].filter((slot) => own(slot) && visible(slot))
      .map((slot) => ({ owner: ownerId(slot), text: text(slot) || slot.className, rect: box(slot) }));
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const owner = node.parentElement;
      if (!node.textContent.trim() || !own(owner) || !visible(owner) || owner.closest('.visually-hidden, svg')) continue;
      const lineHeight = Number.parseFloat(getComputedStyle(owner).lineHeight);
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        const leading = Number.isFinite(lineHeight) ? Math.max(0, (r.height - lineHeight) / 2) : 0;
        const line = clipToFrames(owner, card, { left: r.left + scrollX, top: r.top + leading + scrollY, right: r.right + scrollX, bottom: r.bottom - leading + scrollY });
        if (line) lines.push({ owner: ownerId(owner), text: text(owner), rect: line });
      }
    }
    return { block: blockOf(card), lines };
  });

  /* J-40: строка «график | календарь» — в карточке группы, у неё те же правила строки */
  const ROWS = '.page-row, .group-row';
  /* Кнопка боковой колонки — поверх строки, а не её колонка (J-148) */
  const rowColumns = (row) => [...row.children].filter((column) => !column.matches('.side-toggle'));
  const rows = [...document.querySelectorAll(ROWS)].map((row) => ({
    name: rowColumns(row).map((column) => column.id).join(' + '),
    columns: rowColumns(row).filter((column) => column.children.length).map((column) => ({
      host: column.id,
      bottom: Math.max(...[...column.children].filter(visible).map((child) => box(child).bottom)),
    })),
  }));

  /* Колонка column--bounded не задаёт высоту строки (D-55): строка кончается там, где кончилась бы соседняя колонка без растягивания карточек */
  const growthOff = document.createElement('style');
  growthOff.textContent = '.page-row > .column > .card, .group-row > .column > .card { flex-grow: 0 !important; } .page-row > .metrics-grid { align-items: start !important; align-content: start !important; }';
  /* J-14: минимум верхнего рейла участвует в строке метрик; D-55 ограничивает только основную строку. */
  const boundedRows = [...document.querySelectorAll(ROWS)].filter(row => !row.querySelector('#rail-top')).map((row) => {
    const lead = row.firstElementChild;
    document.head.append(growthOff);
    const natural = Math.max(...[...lead.children].filter(visible).map((child) => box(child).bottom));
    growthOff.remove();
    return { name: lead.id, natural, bottom: box(row).bottom };
  });

  const textNodes = [...document.querySelectorAll('body *')]
    .filter((node) => visible(node) && !node.closest('.visually-hidden') && [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim()));
  const textStyles = textNodes.map((node) => {
    const style = getComputedStyle(node);
    return {
      block: blockOf(node),
      key: [style.fontFamily.split(',')[0], style.fontSize, style.fontWeight, style.lineHeight, style.letterSpacing, style.color].join(' / '),
    };
  });

  /* Эталон роли — вычисленный стиль пробы с этой ролью: так сравнение не зависит от записи токена */
  const rootTokens = (prefix) => [...document.styleSheets]
    .flatMap((sheet) => {
      try {
        return [...sheet.cssRules];
      } catch {
        return [];
      }
    })
    .filter((rule) => rule.selectorText === ':root')
    .flatMap((rule) => [...rule.style].filter((name) => name.startsWith(prefix)));
  const typeKey = (style, numeric = style.fontVariantNumeric) => [
    style.fontSize, style.fontWeight, style.lineHeight, style.letterSpacing, style.fontFamily.split(',')[0],
    style.fontStyle, style.fontStretch, style.fontVariantCaps, numeric, style.fontVariationSettings,
  ].join(' / ');
  /* Трекинг роли — токен с тем же корнем (--tracking-value у --type-value и --type-value-sm), остальные роли без трекинга */
  /* Своя пара роли (`--tracking-display-fit` у `--type-display-fit`) раньше общего корня (`--tracking-display`) */
  const trackingOf = (role) => {
    const names = rootTokens('--tracking-');
    return names.find((name) => role === `--type-${name.slice('--tracking-'.length)}`)
      ?? names.find((name) => role.startsWith(`--type-${name.slice('--tracking-'.length)}`));
  };
  const roleKeys = new Set(rootTokens('--type-').map((role) => {
    const probe = document.createElement('span');
    probe.style.font = `var(${role})`;
    if (trackingOf(role)) probe.style.letterSpacing = `var(${trackingOf(role)})`;
    document.body.append(probe);
    /* Цифры моноширинные у любой роли (C-01): проба с той же ошибкой иначе признала бы её нормой */
    const key = typeKey(getComputedStyle(probe), 'tabular-nums');
    probe.remove();
    return key;
  }));
  /*
    Роль с кеглем от ширины карточки (`cqi`: `--type-display-fit`, `--type-value-md`) в пробе у body считается от окна —
    такую роль проверяем пробой рядом с самим текстом, в том же контейнере
  */
  const fluidRoles = rootTokens('--type-').filter((role) => /cqi/.test(getComputedStyle(document.documentElement).getPropertyValue(role)));
  const fluidMatch = (node, key) => fluidRoles.some((role) => {
    const probe = document.createElement('span');
    probe.style.font = `var(${role})`;
    if (trackingOf(role)) probe.style.letterSpacing = `var(${trackingOf(role)})`;
    (node.parentElement ?? document.body).append(probe);
    const same = typeKey(getComputedStyle(probe), 'tabular-nums') === key;
    probe.remove();
    return same;
  });
  const offRole = [...new Map(textNodes
    .map((node) => ({ block: blockOf(node), key: typeKey(getComputedStyle(node)), text: text(node), node }))
    .filter(({ key, node }) => !roleKeys.has(key) && !fluidMatch(node, key))
    .map(({ node, ...item }) => [`${item.block} ${item.key}`, item])).values()];

  const errors = [...document.querySelectorAll('.state--error')].map(blockOf);
  const summaryBody = document.querySelector('.card--summary .card__body');
  const summaryOverflow = summaryBody ? summaryBody.scrollHeight - summaryBody.clientHeight : 0;
  const surface = document.querySelector('.workspace > .page');
  const menu = document.querySelector('.side-nav');
  /* Липкое меню едет с прокруткой: оба верха — без прокрутки, затем прокрутка возвращается */
  const scrolled = scrollY;
  scrollTo(0, 0);
  const boardTop = surface && menu ? { board: surface.getBoundingClientRect().top, menu: menu.getBoundingClientRect().top } : null;
  const navToggle = menu?.querySelector('[data-action="nav-toggle"]');
  const navReach = navToggle ? { toggle: navToggle.getBoundingClientRect().bottom, menu: menu.getBoundingClientRect().bottom, viewport: innerHeight } : null;
  scrollTo(0, scrolled);
  return { errors, roles: roleKeys.size, offRole, charts, truncated, baselines, header, cardTexts, rows, boundedRows, summaryOverflow, textStyles, boardTop, navReach };
}

async function auditState(browser, origin, state, width, out) {
  await browser.send('Emulation.setDeviceMetricsOverride', { width, height: state.height ?? HEIGHT, deviceScaleFactor: 1, mobile: false });
  /* Снимок не должен поймать карточку на середине проявления (D-56) */
  await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await openPage(browser, origin, state.query, state.name);
  for (const label of state.clicks ?? []) {
    if (!(await browser.evaluate(clickByText(label)))) throw new Error(`${state.name}: не найдена кнопка «${label.text ?? label}»`);
    await browser.evaluate(READY);
  }
  await sleep(200);

  const height = await browser.evaluate('document.documentElement.scrollHeight');
  const shot = await browser.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height, scale: 1 },
  });
  const file = path.join(out, `${state.name}-${width}.png`);
  await writeFile(file, Buffer.from(shot.data, 'base64'));

  const measure = await browser.evaluate(`(${collect})()`);
  measure.hover = await chartHover(browser);
  measure.toggles = await browser.evaluate(`(${toggleGeometry})()`);
  return { state: state.name, width, screenshot: path.relative(ROOT, file), findings: findings(measure, state), textStyles: textStyleCount(measure.textStyles) };
}

/*
  Выполняется в странице: круг кнопки боковой колонки и стрелка в нём в обоих видах — кнопка нажимается дважды и
  возвращает вид. Линия раздела — фон контейнера: её место считает проба с той же позицией фона
*/
function toggleGeometry() {
  const box = (node) => {
    const r = node.getBoundingClientRect();
    return { left: r.left + scrollX, top: r.top + scrollY, right: r.right + scrollX, bottom: r.bottom + scrollY };
  };
  const union = (rects) => ({
    left: Math.min(...rects.map(({ left }) => left)), top: Math.min(...rects.map(({ top }) => top)),
    right: Math.max(...rects.map(({ right }) => right)), bottom: Math.max(...rects.map(({ bottom }) => bottom)),
  });
  const divider = (host) => {
    const style = getComputedStyle(host);
    if (style.backgroundImage === 'none') return null;
    const width = Number.parseFloat(style.backgroundSize);
    const span = host.clientWidth - width;
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;top:0;bottom:0;width:0;';
    /* Проценты позиции фона — от ширины контейнера без ширины картинки */
    probe.style.left = style.backgroundPositionX.replace(/(-?[\d.]+)%/g, (match, value) => `${(Number(value) / 100) * span}px`);
    host.append(probe);
    const rect = box(probe);
    probe.remove();
    return { left: rect.left, right: rect.left + width, top: rect.top, bottom: rect.bottom };
  };
  const read = (button) => ({
    expanded: button.getAttribute('aria-expanded'),
    knob: box(button.querySelector('.side-toggle__knob') ?? button),
    glyph: union([...button.querySelectorAll('svg path')].map(box)),
    divider: divider(button.parentElement),
  });
  return [...document.querySelectorAll('.side-toggle')].filter((node) => node.getBoundingClientRect().width > 0).map((button) => {
    const first = read(button);
    const block = `Кнопка «${button.getAttribute('aria-label')}»`;
    const controls = button.getAttribute('aria-controls');
    button.click();
    const second = read(button);
    button.click();
    return { block, controls, states: [first, second] };
  });
}

/* Наведение настоящей мышью над точкой, в полосе подписей: интервал выбирается вертикалью, а уход мыши всё гасит */
async function chartHover(browser) {
  const target = await browser.evaluate(`(() => {
    const points = [...document.querySelectorAll('.card--dynamics .chart-point')];
    if (!points.length) return null;
    const index = Math.floor(points.length / 2);
    document.querySelector('.card--dynamics').scrollIntoView({ block: 'center' });
    const point = points[index].getBoundingClientRect();
    const svg = points[index].ownerSVGElement.getBoundingClientRect();
    return { index, x: point.left + point.width / 2, y: svg.top + 4 };
  })()`);
  if (!target) return null;
  const state = `(() => ({
    crosshair: Boolean(document.querySelector('.card--dynamics .chart-crosshair, .card--dynamics .chart-guide')),
    tooltip: !document.querySelector('.card--dynamics .chart-tooltip')?.hidden,
    hovered: [...document.querySelectorAll('.card--dynamics .chart-point')].findIndex((node) => node.classList.contains('is-hovered')),
  }))()`;
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x, y: target.y });
  await sleep(50);
  const over = await browser.evaluate(state);
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  await sleep(50);
  const away = await browser.evaluate(state);
  await browser.evaluate('window.scrollTo(0, 0)');
  return { index: target.index, over, away };
}

/* B-19: запись кадров одного действия в странице — скелет, приглушение тела карточки, новые узлы у `keeps` */
const UPDATE_RECORDER = `(() => {
  const cards = () => [...document.querySelectorAll('section.card:not(.card--group)')].filter((card) => !card.closest('[hidden]'));
  /* Имя — видимый текст заголовка: подпись кода для screen reader и окно пояснения в отчёт не идут */
  const shown = (node) => [...node.childNodes].map((child) => (child.nodeType === 3 ? child.textContent : child.closest('.visually-hidden, .card__help') ? '' : shown(child))).join('');
  const name = (card) => { const title = card.querySelector(':scope > .card__head .card__title'); return (title && shown(title).trim().replace(/\\s+/g, ' ').slice(0, 40)) || card.className; };
  const bodyOf = (card) => card.querySelector(':scope > .card__body');
  /* Панель рабочей области — в координатах документа: действие и смена страницы её не двигают */
  const board = () => {
    const rect = document.querySelector('.workspace > .page')?.getBoundingClientRect();
    return rect ? { left: rect.left + scrollX, top: rect.top + scrollY } : null;
  };
  window.__update = {
    start(keeps, anchor) {
      const run = { skeleton: new Set(), dimmed: new Set(), minOpacity: 1, stopped: false, anchor, anchorTop: anchor?.getBoundingClientRect().top ?? null, board: board() };
      run.before = new Map(cards().filter((card) => keeps.some((modifier) => card.classList.contains(modifier))).map((card) => [card, bodyOf(card).firstElementChild]));
      const frame = () => {
        if (run.stopped) return;
        for (const card of cards()) {
          const body = bodyOf(card);
          if (body.querySelector('.state--loading')) run.skeleton.add(name(card));
          /* Проявление бывает у тела, у карточки и у отдельных узлов данных внутри (D-56); призрак перехода не в счёт */
          const faded = document.getAnimations().map((animation) => animation.effect?.target)
            .filter((node) => node && card.contains(node) && !node.closest('[data-update-ghost]'));
          const opacity = Math.min(...[body, card, ...faded].map((node) => parseFloat(getComputedStyle(node).opacity)));
          if (opacity < 0.99) run.dimmed.add(name(card));
          run.minOpacity = Math.min(run.minOpacity, opacity);
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      this.run = run;
    },
    stop() {
      const run = this.run;
      run.stopped = true;
      const recreated = [...run.before].filter(([card, first]) => bodyOf(card).firstElementChild !== first).map(([card]) => name(card));
      const shift = run.anchor?.isConnected && run.anchorTop !== null ? run.anchor.getBoundingClientRect().top - run.anchorTop : null;
      const after = board();
      const boardShift = run.board && after ? Math.max(Math.abs(after.left - run.board.left), Math.abs(after.top - run.board.top)) : null;
      return { skeleton: [...run.skeleton], dimmed: [...run.dimmed], minOpacity: Math.round(run.minOpacity * 100) / 100, recreated, shift, boardShift };
    },
  };
  return true;
})()`;

const stepSelector = (step) => step.click ?? step.select ?? step.drag;

/*
  Кадры раскрытия и сворачивания бокового меню: число строк и ширина каждого видимого текста меню на каждом кадре
  после нажатия, пока колонка меню меняет ширину. Текст — по номеру и классу: значения выгрузки в отчёт не идут
*/
const NAV_RECORDER = `(async () => {
  const nav = document.querySelector('.side-nav');
  const toggle = document.querySelector('[data-action="nav-toggle"]');
  if (!nav || !toggle) return null;
  const hidden = (node) => [node, node.parentElement].some((item) => getComputedStyle(item).position === 'absolute');
  const texts = () => [...nav.querySelectorAll('.side-nav__label, .side-nav__logo strong, .side-nav__data-body > span')];
  const layout = () => texts().map((node, index) => {
    if (hidden(node)) return { key: index + ':' + node.className, hidden: true };
    const range = document.createRange();
    range.selectNodeContents(node);
    const lines = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size;
    return { key: index + ':' + node.className, lines, width: Math.round(range.getBoundingClientRect().width) };
  });
  const record = () => new Promise((resolve) => {
    const frames = [];
    const start = performance.now();
    const frame = () => {
      frames.push({ navWidth: Math.round(nav.getBoundingClientRect().width), texts: layout() });
      if (performance.now() - start < 600) requestAnimationFrame(frame);
      else resolve(frames);
    };
    toggle.click();
    requestAnimationFrame(frame);
  });
  const opening = document.documentElement.dataset.nav === 'collapsed';
  const first = await record();
  const second = await record();
  return [{ phase: opening ? 'open' : 'close', frames: first }, { phase: opening ? 'close' : 'open', frames: second }];
})()`;

/*
  Укорочение страницы у её низа: прокрутка до конца, таб «Топ проблем», после которого блок ниже, и верх меню на каждом
  кадре. Удержание высоты (page-height.js) не даёт прокрутке прижаться, а липкое меню не должно уехать за низом .app
*/
const NAV_SHRINK_RECORDER = `(async () => {
  const nav = document.querySelector('.side-nav');
  const app = document.querySelector('.app');
  const tabs = () => [...document.querySelectorAll('.card--verbatim .segmented__tab[aria-selected="false"]')];
  if (!nav || !app || !tabs().length) return null;
  /* Таб, после которого блок ниже, зависит от прошлых действий: перебираем, пока страница не станет короче */
  let run = { shrink: 0, tops: [] };
  for (let attempt = 0; attempt < 4 && run.shrink <= 1; attempt += 1) {
    const tab = tabs()[attempt % tabs().length];
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const appBefore = app.getBoundingClientRect().height;
    /* Первое значение — до нажатия: перерисовка синхронная, и сдвиг виден уже на первом кадре */
    const tops = [nav.getBoundingClientRect().top];
    const start = performance.now();
    await new Promise((resolve) => {
      const frame = () => {
        tops.push(nav.getBoundingClientRect().top);
        if (performance.now() - start < 900) requestAnimationFrame(frame);
        else resolve();
      };
      tab.click();
      requestAnimationFrame(frame);
    });
    run = { shrink: appBefore - app.getBoundingClientRect().height, tops };
  }
  window.scrollTo(0, 0);
  return run;
})()`;

/* Контрол шага: видимый, прокручен к середине экрана; возвращает центр для клика мышью и якорь — его карточку */
const stepTarget = (step) => `(() => {
  const visible = [...document.querySelectorAll(${JSON.stringify(stepSelector(step))})].filter((node) => !node.closest('[hidden]') && node.getClientRects().length);
  const node = visible[${step.nth ?? 0}];
  if (!node) return null;
  node.scrollIntoView({ block: 'center' });
  window.__target = node;
  const rect = node.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
})()`;

const DRAG_MOVES = 12;

async function runStep(browser, step) {
  const point = await browser.evaluate(stepTarget(step));
  if (!point) return false;
  if (step.drag) {
    const mouse = (type, x, buttons = 1) => browser.send('Input.dispatchMouseEvent', { type, x, y: point.y, button: 'left', buttons, clickCount: 1 });
    await mouse('mousePressed', point.x);
    for (let move = 1; move <= DRAG_MOVES; move += 1) {
      await mouse('mouseMoved', point.x + step.dx * move / DRAG_MOVES);
      await sleep(30);
    }
    await mouse('mouseReleased', point.x + step.dx, 0);
    return true;
  }
  if (step.select) {
    await browser.evaluate(`(() => { const select = window.__target; select.selectedIndex = (select.selectedIndex + 1) % select.options.length; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    return true;
  }
  for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 });
  return true;
}

/* Кадры экрана во время действия — доказательство «без пустого кадра» для pull request (--frames) */
async function captureFrames(browser, dir) {
  const frames = [];
  const onFrame = async ({ data, sessionId }) => {
    frames.push(data);
    await browser.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  };
  browser.on('Page.screencastFrame', onFrame);
  await browser.send('Page.startScreencast', { format: 'jpeg', quality: 70, everyNthFrame: 1 });
  return async () => {
    await browser.send('Page.stopScreencast');
    browser.off('Page.screencastFrame', onFrame);
    await mkdir(dir, { recursive: true });
    await Promise.all(frames.map((data, index) => writeFile(path.join(dir, `${String(index).padStart(2, '0')}.jpg`), Buffer.from(data, 'base64'))));
    return frames.length;
  };
}

/* B-19: действия по порядку на одной странице с движением (без reduced motion): мигание видно только с ним */
async function auditInteractions(browser, origin, width, { out, frames }) {
  await browser.send('Emulation.setDeviceMetricsOverride', { width, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
  await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await openPage(browser, origin, '?page=voc', 'interactions');
  await sleep(500);
  const found = [];
  const navRuns = await browser.evaluate(NAV_RECORDER);
  if (!navRuns) found.push({ check: 'missing', block: 'Боковое меню', detail: 'нет меню или кнопки сворачивания' });
  for (const run of navRuns ?? []) found.push(...navReflowFindings(run));
  /* До действий B-19: с исходным табом «Топ проблем» следующий таб укорачивает страницу */
  const shrink = await browser.evaluate(NAV_SHRINK_RECORDER);
  found.push(...(shrink ? navShiftFindings(shrink) : [{ check: 'missing', block: 'Боковое меню', detail: 'нет меню или таба «Топ проблем»' }]));
  await openPage(browser, origin, '?page=voc', 'interactions');
  await sleep(500);
  for (const interaction of INTERACTIONS) {
    await browser.evaluate(UPDATE_RECORDER);
    const steps = interaction.steps;
    let missing = null;
    for (const step of steps.slice(0, -1)) {
      if (!(await runStep(browser, step))) missing = stepSelector(step);
      await sleep(300);
    }
    const last = steps.at(-1);
    let record = { name: interaction.name, missing };
    if (!missing) {
      const point = await browser.evaluate(stepTarget(last));
      if (!point) record.missing = stepSelector(last);
      else {
        await sleep(100);
        await browser.evaluate(`window.__update.start(${JSON.stringify(interaction.keeps)}, window.__target.closest('section.card') ?? window.__target)`);
        const stopFrames = frames ? await captureFrames(browser, path.join(out, 'interactions', interaction.name)) : null;
        await runStep(browser, last);
        await sleep(900);
        await stopFrames?.();
        record = { name: interaction.name, ...(await browser.evaluate('window.__update.stop()')) };
      }
    }
    found.push(...updateFindings(record));
  }
  return { state: 'interactions', width, screenshot: frames ? path.relative(ROOT, path.join(out, 'interactions')) : '', findings: found, textStyles: 0 };
}

function printReport(results) {
  let total = 0;
  for (const result of results) {
    total += result.findings.length;
    console.log(`${result.state} @ ${result.width}: ${result.findings.length} находок, стилей текста ${result.textStyles} — ${result.screenshot}`);
    for (const finding of result.findings) {
      const { bug, title } = CHECKS[finding.check];
      console.log(`  ${bug ? `[${bug}] ` : ''}${finding.check} — ${finding.block}: ${title}; ${finding.detail}`);
    }
  }
  console.log(`Итого находок: ${total}`);
  return total;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  ensureData();
  const manifest = JSON.parse(await readFile(path.join(SITE, 'data', 'manifest.json'), 'utf8'));
  const states = auditStates(manifest.period, manifest.channels[0]).filter(({ name }) => !args.state || name === args.state);
  if (!states.length && args.state !== 'interactions') throw new Error(`Нет состояния ${args.state}`);
  const widths = args.width ? [args.width] : WIDTHS;

  await mkdir(args.out, { recursive: true });
  const server = await serveSite();
  const results = [];
  try {
    const browser = await launchChrome();
    try {
      const origin = `http://127.0.0.1:${server.address().port}`;
      /* Меню по умолчанию свёрнуто; сверка — с раскрытым с первой отрисовки: самая узкая рабочая область и самое высокое меню. Без Page.enable скрипт не ставится */
      await browser.send('Page.enable');
      await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: "try { localStorage.setItem('voc.nav', 'expanded'); } catch {}" });
      for (const width of widths) {
        for (const state of states) results.push(await auditState(browser, origin, state, width, args.out));
      }
      if (!args.state || args.state === 'interactions') results.push(await auditInteractions(browser, origin, args.width ?? WIDTHS[0], args));
    } finally {
      await browser.close();
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }

  const shown = results.map((result) => ({
    ...result,
    findings: selectFindings(result.findings, args.only),
  }));
  await writeFile(path.join(args.out, 'report.json'), `${JSON.stringify(shown, null, 2)}\n`);
  process.exitCode = printReport(shown) ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
