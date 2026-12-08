/**
 * Свежесть данных (D-35): дата последней заполненной оценки по каналам, а не время сборки —
 * пересобранная старая выгрузка не должна выглядеть свежей.
 */
import { daysBetween, isoDate } from './dates.js';

/* Порог отставания от сегодня, после которого меню пишет, на сколько данные отстали */
export const STALE_AFTER_DAYS = 14;

const byRows = new WeakMap();

/** Последняя дата заполненной оценки канала: `[{ date, channels }]`, свежие первыми; каналы с одной датой — одной группой. */
export function lastRatingDates(rows) {
  const known = byRows.get(rows);
  if (known && known.length === rows.length) return known.value;
  const latest = new Map();
  for (const { channel, appeal_date: date, mark } of rows) {
    if (mark == null || !channel || typeof date !== 'string' || !date) continue;
    if (!(latest.get(channel) >= date)) latest.set(channel, date);
  }
  const groups = new Map();
  for (const [channel, date] of [...latest].sort(([a], [b]) => String(a).localeCompare(String(b), 'ru'))) {
    groups.set(date, [...(groups.get(date) ?? []), channel]);
  }
  const value = [...groups].map(([date, channels]) => ({ date, channels })).sort((a, b) => (a.date < b.date ? 1 : -1));
  byRows.set(rows, { length: rows.length, value });
  return value;
}

/** Сегодня по часам зрителя, а не UTC: с полуночи до 03:00 по Москве UTC-дата ещё вчерашняя. */
export function localToday(now = new Date()) {
  return isoDate(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
}

/** На сколько дней дата отстаёт от сегодня; `null` — отставание в пределах порога. */
export function staleDays(date, today) {
  const lag = daysBetween(date, today);
  return lag > STALE_AFTER_DAYS ? lag : null;
}
