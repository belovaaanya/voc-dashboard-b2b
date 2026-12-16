/**
 * Срабатывания триггеров опроса по дню, каналу и роли — веса VOC 2.1. Лист `firings` разбирает сборка
 * (`tools/voc_schema.py`), здесь — развёртка её файла (`docs/data-model.md` §3.8, §7).
 */

/** `{ dates, items: [{ channel, role, trigger, scenario?, counts }] }` → строка на день; дни без срабатываний пропущены. */
export function expandFirings({ dates, items }) {
  return items.flatMap(({ counts, ...item }) => counts.flatMap((count, index) => (count ? [{ ...item, date: dates[index], os: null, count }] : [])));
}
