/* Несколько последних срезов на источник: возврат к открытому срезу (назад, снятый фильтр) не пересчитывается */
export const RECENT_SLICES = 8;

export function recentCache(limit = RECENT_SLICES) {
  const bySource = new WeakMap();
  return (source, key, compute, isValid = () => true) => {
    let entries = bySource.get(source);
    if (!entries) bySource.set(source, (entries = new Map()));
    if (entries.has(key) && isValid(entries.get(key))) {
      const value = entries.get(key);
      entries.delete(key);
      entries.set(key, value);
      return value;
    }
    const value = compute();
    entries.delete(key);
    entries.set(key, value);
    if (entries.size > limit) entries.delete(entries.keys().next().value);
    return value;
  };
}

/* Тяжёлые индексы держатся строго для нескольких последних источников, а не на всё время вкладки */
export function recentSources(limit) {
  const sources = new Map();
  return (source, key, compute, isValid = () => true) => {
    const entries = sources.get(source) ?? new Map();
    sources.delete(source);
    sources.set(source, entries);
    if (sources.size > limit) sources.delete(sources.keys().next().value);
    if (entries.has(key) && isValid(entries.get(key))) return entries.get(key);
    const value = compute();
    entries.set(key, value);
    return value;
  };
}
