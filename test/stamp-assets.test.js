/** Версия в URL модулей и стилей сборки для Pages: после обновления браузер не смешивает старый модуль с новым. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const { stampPage, stampSite, versionOf } = await import('../tools/stamp_assets.mjs');
const { moduleGraph } = await import('../tools/module_preload.mjs');

const PAGE = `<!doctype html>
<html><head>
<meta charset="utf-8">
<script type="module" src="js/boot.js" async></script>
<link rel="stylesheet" href="css/shell.css">
<link rel="modulepreload" href="js/core/digest.js">
</head><body><script type="module" src="js/main.js"></script></body></html>`;

function site(files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'stamp-'));
  for (const [file, content] of Object.entries({ 'index.html': PAGE, ...files })) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content);
  }
  return dir;
}

test('смена модуля меняет его URL, остальные URL остаются: кэш держит только неизменённое', () => {
  const files = { 'js/boot.js': 'b', 'js/main.js': "import './core/digest.js';", 'js/core/digest.js': 'export const a = 1;', 'css/shell.css': 'x{}' };
  const dir = site(files);
  try {
    const before = stampSite(dir);
    const first = readFileSync(path.join(dir, 'index.html'), 'utf8');
    writeFileSync(path.join(dir, 'js/core/digest.js'), 'export const a = 1; export const buildPlatforms = 2;');
    writeFileSync(path.join(dir, 'index.html'), first);
    const after = stampSite(dir);
    const second = readFileSync(path.join(dir, 'index.html'), 'utf8');
    assert.notEqual(after['js/core/digest.js'], before['js/core/digest.js'], 'новый digest.js — новый URL');
    assert.equal(after['js/main.js'], before['js/main.js'], 'неизменённый main.js — тот же URL');
    assert.match(second, new RegExp(`"\\./js/core/digest\\.js":"\\./js/core/digest\\.js\\?v=${after['js/core/digest.js']}"`), 'import map ведёт относительный импорт на новую версию');
    assert.match(second, new RegExp(`href="js/core/digest\\.js\\?v=${after['js/core/digest.js']}"`), 'modulepreload — та же версия, иначе модуль скачается дважды');
    assert.equal((second.match(/type="importmap"/g) ?? []).length, 1, 'повторный штамп заменяет прежний');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('import map — до первого модуля; версия у точек входа и стилей', () => {
  const versions = { 'js/boot.js': 'aaaaaaaaaa', 'js/main.js': 'bbbbbbbbbb', 'js/core/digest.js': 'cccccccccc', 'css/shell.css': 'dddddddddd' };
  const page = stampPage(PAGE, versions);
  assert.ok(page.indexOf('type="importmap"') < page.indexOf('type="module"'), 'браузер применяет import map только до первого модуля');
  assert.match(page, /src="js\/boot\.js\?v=aaaaaaaaaa"/);
  assert.match(page, /src="js\/main\.js\?v=bbbbbbbbbb"/);
  assert.match(page, /href="css\/shell\.css\?v=dddddddddd"/);
  assert.ok(!JSON.parse(page.match(/<script type="importmap">(.*?)<\/script>/)[1]).imports['./css/shell.css'], 'стили в import map не попадают');
  assert.equal(versionOf('x'), versionOf('x'));
  assert.notEqual(versionOf('x'), versionOf('y'), 'positive control: другое содержимое — другая версия');
});

test('штамп покрывает весь граф модулей сайта', () => {
  const html = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
  const modules = [...moduleGraph(), 'js/main.js', 'js/boot.js'];
  const versions = Object.fromEntries(modules.map((file) => [file, 'abcdef0123']));
  const map = JSON.parse(stampPage(html, versions).match(/<script type="importmap">(.*?)<\/script>/)[1]).imports;
  assert.deepEqual(modules.filter((file) => !map[`./${file}`]), [], 'каждый модуль графа — в import map');
  assert.ok(!html.includes('type="importmap"'), 'в git страница без штампа: хэш в коммите сталкивал бы ветки');
});

test('сервер приложения и start.sh отдают сайт без кэша — им штамп не нужен', () => {
  const local = readFileSync(new URL('../tools/local_server.py', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../app/voc_desktop.py', import.meta.url), 'utf8');
  assert.match(local, /class QuietHandler\(SimpleHTTPRequestHandler\):\s*def end_headers\(self\):[\s\S]*?send_header\("Cache-Control", "no-store"\)/);
  assert.match(app, /class DesktopHandler\(QuietHandler\):/, 'окно приложения — тот же обработчик без кэша');
});
