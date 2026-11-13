/*
  Версия в URL модулей и стилей для статического хостинга (веб-дашборд на Pages): после обновления браузер не берёт
  из кэша старый модуль рядом с новым (новый blocks/digest.js импортировал имя, которого нет в закэшированном
  core/digest.js, — SyntaxError и пустая страница). Сервер приложения и start.sh отдают сайт с Cache-Control: no-store,
  им штамп не нужен. Штамп ставится в копию сборки, а не в site/index.html в git: хэш в коммите менялся бы при любой
  правке модуля, и параллельные ветки сталкивались бы в index.html.

  Import map ставит каждому модулю `?v=<хэш содержимого>`: относительные импорты внутри модулей разрешаются через неё,
  поэтому неизменённые файлы остаются в кэше, изменённые качаются заново. Те же URL — у modulepreload, точек входа и CSS.
  docs/desktop-app.md#страница-скачивания (веб-дашборд), docs/ui-shell.md#скорость
*/

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ASSET = /\.(js|css)$/;
const HASH_LENGTH = 10;

/** Пути относительно каталога сайта для всех .js и .css под js/ и css/ — в posix-виде, как в URL. */
export function assetFiles(siteDir) {
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (ASSET.test(name)) found.push(path.relative(siteDir, full).split(path.sep).join('/'));
    }
  };
  for (const root of ['js', 'css']) {
    try {
      walk(path.join(siteDir, root));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return found.sort();
}

export const versionOf = (content) => createHash('sha256').update(content).digest('hex').slice(0, HASH_LENGTH);

/** Страница со штампом: import map первым скриптом head, `?v=` у модулей, preload и стилей. Повторный штамп заменяет прежний. */
export function stampPage(html, versions) {
  const versioned = (file) => `${file}?v=${versions[file]}`;
  const imports = Object.fromEntries(Object.keys(versions).filter((file) => file.endsWith('.js'))
    .map((file) => [`./${file}`, `./${versioned(file)}`]));
  const map = `<script type="importmap">${JSON.stringify({ imports })}</script>`;
  let page = html.replace(/<script type="importmap">[\s\S]*?<\/script>\n?/, '');
  /* Import map — до первого модуля и modulepreload: иначе браузер её не применит */
  const head = page.indexOf('<head>');
  if (head === -1) throw new Error('в странице нет <head>');
  const afterCharset = page.indexOf('>', page.indexOf('<meta charset', head)) + 1;
  page = `${page.slice(0, afterCharset)}\n${map}${page.slice(afterCharset)}`;
  return page.replace(/(\s(?:src|href)=")((?:js|css)\/[^"?]+\.(?:js|css))(?:\?v=[0-9a-f]+)?(")/g,
    (whole, before, file, after) => (versions[file] ? `${before}${versioned(file)}${after}` : whole));
}

/** Штамп каталога сборки: читает файлы, считает хэши, переписывает index.html на месте. */
export function stampSite(siteDir) {
  const versions = Object.fromEntries(assetFiles(siteDir).map((file) => [file, versionOf(readFileSync(path.join(siteDir, file)))]));
  const page = path.join(siteDir, 'index.html');
  writeFileSync(page, stampPage(readFileSync(page, 'utf8'), versions));
  return versions;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [siteDir] = process.argv.slice(2);
  if (!siteDir) {
    console.error('node tools/stamp_assets.mjs <каталог сборки сайта>');
    process.exit(1);
  }
  const versions = stampSite(path.resolve(siteDir));
  console.log(`Штамп: ${Object.keys(versions).length} файлов js и css`);
}
