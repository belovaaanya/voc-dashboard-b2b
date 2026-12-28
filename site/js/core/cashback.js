/** J-21, J-103: исключается целый факт, если хотя бы один триггер — подтверждение категорий кэшбека. */
import { byCashbackSwitch } from './calc/filters.js';
import { normalizeLabel } from './labels.js';

const normalized = (value) => normalizeLabel(value, { yo: true });
/* Названия из выгрузки: в каждом канале своё. Похожие триггеры намеренно не входят */
const CASHBACK_TRIGGERS = new Set([
  'Подтверждение категорий кэшбека', // НИБ
  'Клиент подтвердил категории кэшбека (АБМ)',
].map(normalized));
const cache = new WeakMap();

/** Триггер подтверждения категорий кэшбека — по ключу или по его подписи из справочника. */
export function isCashbackTrigger(key, reference) {
  return CASHBACK_TRIGGERS.has(normalized(key)) || CASHBACK_TRIGGERS.has(normalized(reference?.labels?.trigger?.[key]));
}

export function dashboardRows(rows, state, reference) {
  /* VOC 2.1 кэшбек не исключает (D-65); выбор «С кэшбеком» ждёт возврата к VOC 1.0 */
  if (state.includeCashback !== false || state.weighted) return rows;
  const saved = cache.get(rows);
  if (saved && saved.reference === reference) return saved.rows;
  /* Триггеров сотни, оценок сотни тысяч: правило — один раз на триггер */
  const verdicts = new Map();
  const isCashback = (key) => {
    if (!verdicts.has(key)) verdicts.set(key, isCashbackTrigger(key, reference));
    return verdicts.get(key);
  };
  const query = { includeCashback: false, isCashback };
  const filtered = rows.filter((row) => byCashbackSwitch(row, query));
  cache.set(rows, { reference, rows: filtered });
  /* Шапка уже отфильтровала строки, а createSelector применяет правило ещё раз: повтор возвращает тот же массив */
  cache.set(filtered, { reference, rows: filtered });
  return filtered;
}
