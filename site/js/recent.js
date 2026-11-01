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
