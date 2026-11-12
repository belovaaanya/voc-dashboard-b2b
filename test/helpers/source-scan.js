/**
 * Разбор исходников для статических guard'ов: комментарии и строки отделяются
 * от кода с учётом кавычек, шаблонов и регулярных выражений, длина и переводы строк сохраняются.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = fileURLToPath(new URL('../../', import.meta.url));

/* Перед «/» регулярное выражение, а не деление: после оператора, открывающей скобки или ключевого слова */
const REGEX_BEFORE = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await))\s*$/;

const blank = (text) => text.replace(/[^\n]/g, ' ');

/**
 * `code` — без комментариев, строки на месте; `bare` — ещё и без содержимого строк
 * (кавычки и `${…}` шаблонов остаются кодом). Индексы обоих совпадают с исходником.
 */
export function splitSource(source) {
  let code = '';
  let bare = '';
  let index = 0;
  const templates = [];
  const emit = (text, inString) => {
    code += text;
    bare += inString ? blank(text) : text;
  };
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    const inTemplate = templates.length > 0 && templates.at(-1) === 0;
    if (inTemplate) {
      if (char === '\\') { emit(source.slice(index, index + 2), true); index += 2; continue; }
      if (char === '`') { templates.pop(); emit(char, false); index += 1; continue; }
      if (char === '$' && next === '{') { templates[templates.length - 1] = 1; emit('${', false); index += 2; continue; }
      emit(char, true); index += 1; continue;
    }
    if (char === '/' && next === '/') {
      const end = source.indexOf('\n', index);
      const stop = end === -1 ? source.length : end;
      const comment = blank(source.slice(index, stop));
      code += comment; bare += comment; index = stop; continue;
    }
    if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      const stop = end === -1 ? source.length : end + 2;
      const comment = blank(source.slice(index, stop));
      code += comment; bare += comment; index = stop; continue;
    }
    if (char === "'" || char === '"') {
      let stop = index + 1;
      while (stop < source.length && source[stop] !== char && source[stop] !== '\n') stop += source[stop] === '\\' ? 2 : 1;
      emit(char, false); emit(source.slice(index + 1, stop), true);
      if (source[stop] === char) emit(char, false);
      index = stop + (source[stop] === char ? 1 : 0); continue;
    }
    if (char === '`') { templates.push(0); emit(char, false); index += 1; continue; }
    if (templates.length > 0 && (char === '{' || char === '}')) {
      const depth = templates.at(-1);
      if (char === '{') templates[templates.length - 1] = depth + 1;
      else if (depth === 1) templates[templates.length - 1] = 0;
      else templates[templates.length - 1] = depth - 1;
      emit(char, false); index += 1; continue;
    }
    if (char === '/' && REGEX_BEFORE.test(code.slice(-32))) {
      let stop = index + 1;
      let inClass = false;
      while (stop < source.length && source[stop] !== '\n' && (inClass || source[stop] !== '/')) {
        if (source[stop] === '\\') stop += 1;
        else if (source[stop] === '[') inClass = true;
        else if (source[stop] === ']') inClass = false;
        stop += 1;
      }
      emit(source.slice(index, stop + 1), false); index = stop + 1; continue;
    }
    emit(char, false); index += 1;
  }
  return { code, bare };
}

export const withoutComments = (source) => splitSource(source).code;
export const codeOnly = (source) => splitSource(source).bare;

/** CSS без комментариев. */
export const cssOnly = (css) => css.replace(/\/\*[\s\S]*?\*\//g, blank);

/** Стили страницы: блоки `<style>` и атрибуты `style`. */
export const pageStyles = (html) => [
  ...[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(([, css]) => css),
  ...[...html.matchAll(/\sstyle\s*=\s*(["'])([\s\S]*?)\1/gi)].map(([, , inline]) => `[style] { ${inline} }`),
].join('\n');

/** Файлы репозитория (posix-пути от корня), без служебных каталогов. */
export function repoFiles(dir = '', root = REPO) {
  return readdirSync(posix.join(root, dir), { withFileTypes: true })
    .filter((entry) => !['.git', 'node_modules', 'dist', '.claude'].includes(entry.name))
    .flatMap((entry) => {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      return entry.isDirectory() ? repoFiles(path, root) : [path];
    });
}

/** Минимальный glob: `**` — любые каталоги, `*` — часть имени, `{a,b}` — варианты. */
export function globToRegExp(glob) {
  const pattern = glob
    .replace(/[.+^$()|[\]\\]/g, '\\$&')
    .replace(/\{([^}]+)\}/g, (_, list) => `(?:${list.split(',').join('|')})`)
    .replace(/\*\*\//g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '(?:.*/)?');
  return new RegExp(`^${pattern}$`);
}

export const readRepo = (path, root = REPO) => readFileSync(posix.join(root, path), 'utf8');
