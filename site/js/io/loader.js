/*
  Слой загрузки данных. Единственный модуль, который ходит за данными дашборда.

  Контракт — docs/data-model.md §7. Держится тонким намеренно: контракт
  уточняется сессией data pipeline, и правка затрагивает только этот файл.
*/

import { expandFirings } from '../core/firings.js';

const DATA_DIR = 'data/';
const FIXTURE_DIR = 'fixture/';

const SOURCE_DATA = 'data';
export const SOURCE_FIXTURE = 'fixture';
export const SOURCE_EMPTY = 'empty';

async function fetchJson(url, cache) {
  const response = await fetch(url, { cache });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

/*
  Расхождение с контрактом обязано падать здесь и с указанием файла: тихо
  подставленный пустой массив выглядел бы как «нет данных за период»
*/
function assertManifest(manifest, url) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error(`${url}: манифест не является объектом`);
  }
  if (!Array.isArray(manifest.files)) {
    throw new Error(`${url}: в манифесте нет массива files`);
  }
  /* Десктопное приложение без загруженных листов: пустой дашборд, а не фикстура и не ошибка */
  if (manifest.empty === true) return manifest;
  if (!manifest.files.some((file) => file?.role === 'ratings')) {
    throw new Error(`${url}: в files нет записи с role "ratings"`);
  }
  return manifest;
}

async function loadManifestFrom(dir) {
  const url = `${dir}manifest.json`;
  /*
    Заголовки кэширования на Pages не настраиваются, поэтому «не кэшировать
    манифест» из D-36 обеспечивает страница: иначе браузер отдаст старый
    манифест и запросит по нему уже удалённые конвертером файлы
  */
  return assertManifest(await fetchJson(url, 'no-store'), url);
}

/*
  Порядок источников: сначала настоящие данные, при их отсутствии — фикстура.
  Fallback обязан быть видимым, поэтому вызывающий получает и source, и причину.
*/
async function loadSource() {
  try {
    const manifest = await loadManifestFrom(DATA_DIR);
    return { source: manifest.empty === true ? SOURCE_EMPTY : SOURCE_DATA, dir: DATA_DIR, manifest };
  } catch (dataError) {
    const manifest = await loadManifestFrom(FIXTURE_DIR).catch((fixtureError) => {
      throw new Error(
        `данные недоступны: ${DATA_DIR} — ${dataError.message}; ${FIXTURE_DIR} — ${fixtureError.message}`,
      );
    });
    return { source: SOURCE_FIXTURE, dir: FIXTURE_DIR, manifest, dataError };
  }
}

/* Имя файла несёт хэш содержимого, поэтому берётся из манифеста по role (D-36) */
function fileUrl(source, role) {
  const entry = source.manifest.files.find((file) => file?.role === role);
  if (typeof entry?.name !== 'string') {
    throw new Error(`в манифесте нет файла с role "${role}"`);
  }
  return source.dir + entry.name;
}

function hasRole(source, role) {
  return source.manifest.files.some((file) => file?.role === role);
}

function loadRatings(source) {
  return fetchJson(fileUrl(source, 'ratings'), 'default');
}

/*
  Листы раскаток, аварий (R-39), аудитории (неделя 16–22.11, воронка «Конверсии опроса в оценку») вех раскатки фич и срабатываний триггеров (VOC 2.1) необязательны:
  нет ключа — пустой массив, не массив — ошибка контракта
*/
export function normalizeReference(reference, url = 'reference') {
  if (!reference || typeof reference !== 'object') throw new Error(`${url}: справочник не является объектом`);
  const events = {};
  for (const key of ['rollouts', 'incidents', 'audience', 'features', 'firings']) {
    const value = reference[key] ?? [];
    if (!Array.isArray(value)) throw new Error(`${url}: ${key} не является массивом (data-model §7)`);
    events[key] = value;
  }
  return { ...reference, ...events };
}

/* Справочник: подписи, join триггер → КП/продукт, плановые коридоры, раскатки и аварии */
export async function loadReference(source) {
  const url = fileUrl(source, 'reference');
  return normalizeReference(await fetchJson(url, 'default'), url);
}

/* Срабатывания — отдельным файлом и только если лист загружен (data-model §3.8); без них работает всё, кроме VOC 2.1 */
async function loadFirings(source) {
  if (!hasRole(source, 'firings')) return null;
  const url = fileUrl(source, 'firings');
  const file = await fetchJson(url, 'default');
  if (!Array.isArray(file?.dates) || !Array.isArray(file?.items)) throw new Error(`${url}: нет массивов dates и items (data-model §7)`);
  return expandFirings(file);
}

/* Оценки выгрузки VOC 2.1 — только если она загружена (data-model §3.9); null — в VOC 2.1 на страницах ролей «Нет данных», не VOC 1.0 */
async function loadRatings21(source) {
  if (!hasRole(source, 'ratings-21')) return null;
  const url = fileUrl(source, 'ratings-21');
  const rows = await fetchJson(url, 'default');
  if (!Array.isArray(rows)) throw new Error(`${url}: ожидался массив объектов (data-model §7)`);
  return rows;
}

function optional(loading) {
  return loading.catch((error) => {
    console.error(error);
    return null;
  });
}

let opening = null;

/** Данные открытия страницы: манифест, затем ratings и reference параллельно; один запуск на страницу. */
export function startLoading() {
  if (!opening) {
    opening = loadSource().then(async (source) => {
      if (source.source === SOURCE_EMPTY) return { source, rows: [], rows21: null, failed21: false, reference: null };
      const [rows, reference, firings, rows21] = await Promise.all([
        loadRatings(source),
        hasRole(source, 'reference') ? loadReference(source) : Promise.resolve(null),
        optional(loadFirings(source)),
        optional(loadRatings21(source)),
      ]);
      return { source, rows, rows21, failed21: !rows21 && hasRole(source, 'ratings-21'), reference: reference && firings ? { ...reference, firings } : reference };
    });
    /* Ошибку обрабатывает main.js; до его подписки она не должна считаться необработанной */
    opening.catch(() => {});
  }
  return opening;
}

/* Пины всех оценок — только для страницы «Сравнение выборок»; выгрузка без колонок пинов файла не даёт — null */
export async function loadPins(opened, { fresh = false } = {}) {
  const source = fresh ? { ...opened, manifest: await loadManifestFrom(opened.dir) } : opened;
  return hasRole(source, 'pins') ? fetchJson(fileUrl(source, 'pins'), 'default') : null;
}

/* Тексты грузятся по требованию, а не при открытии страницы (data-model §7) */
export function loadVerbatim(source, role = 'verbatim') {
  return fetchJson(fileUrl(source, role), 'default');
}
