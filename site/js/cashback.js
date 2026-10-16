/** J-21: исключается целый факт, если хотя бы один триггер — выбор категории кэшбека. */
const normalized = (value) => String(value ?? '').trim().toLocaleLowerCase('ru').replaceAll('ё', 'е').replace(/\s+/g, ' ');
const CASHBACK_TRIGGER = normalized('Выбор категории кэшбека');
const cache = new WeakMap();

export function dashboardRows(rows, state, reference) {
  if (state.includeCashback !== false) return rows;
  const saved = cache.get(rows);
  if (saved && saved.reference === reference) return saved.rows;
  const filtered = rows.filter((row) => !(row.operations ?? []).some((key) =>
    normalized(key) === CASHBACK_TRIGGER || normalized(reference?.labels?.trigger?.[key]) === CASHBACK_TRIGGER));
  cache.set(rows, { reference, rows: filtered });
  return filtered;
}
