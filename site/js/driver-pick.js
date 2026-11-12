/*
  J-128: выбор антидрайвера — строка или ячейка тепловой карты. Сужает «Топ проблем» с лентой и таблицу
  детализации до оценок с этим элементом; строка — за весь период блока, ячейка — за свой интервал.
  Это не фильтр шапки: график, календарь и сами антидрайверы его не учитывают. Живёт в URL (D-31),
  смена канала его снимает.
*/
import { DIMENSIONS, osName } from './dimensions.js';
import { versionKey, versionOs } from './antidrivers.js';

export const DRIVER_CUTS = ['trigger', 'product', 'app_version'];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const cuts = new Map(DIMENSIONS.map((dimension) => [dimension.key, dimension]));

export function normalizeDriver(value) {
  if (!value || !DRIVER_CUTS.includes(value.cut) || typeof value.key !== 'string' || !value.key.trim()) return null;
  const driver = { cut: value.cut, key: value.key };
  if (value.cut === 'app_version' && (value.collapsed === true || value.collapsed === '1')) driver.collapsed = true;
  if (ISO_DATE.test(value.from ?? '') && ISO_DATE.test(value.to ?? '') && value.from <= value.to) {
    driver.from = value.from;
    driver.to = value.to;
  }
  return driver;
}

/* J-128: строка версии — платформа и номер вместе: номера iOS и Android независимы и не склеиваются */
export function versionRowKey(row, collapsed = false) {
  const os = versionOs(row);
  return os ? `${osName(os)} ${versionKey(row.app_version, collapsed)}` : null;
}

export function splitVersionKey(key) {
  const space = key.indexOf(' ');
  return space > 0 ? { os: key.slice(0, space), version: key.slice(space + 1) } : { os: null, version: key };
}

export function sameDriver(left, right) {
  const a = normalizeDriver(left);
  const b = normalizeDriver(right);
  return Boolean(a && b && JSON.stringify(a) === JSON.stringify(b));
}

/** Оценка с выбранным элементом; у ячейки — ещё и внутри её интервала. */
export function driverMatches(row, driver, reference) {
  if (driver.from && (row.appeal_date < driver.from || row.appeal_date > driver.to)) return false;
  if (driver.cut === 'app_version') return versionRowKey(row, driver.collapsed) === driver.key;
  return cuts.get(driver.cut).values(row, reference).includes(driver.key);
}

export function driverRows(rows, driver, reference) {
  return driver ? rows.filter((row) => driverMatches(row, driver, reference)) : rows;
}
