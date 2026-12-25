/* Отбор: какие оценки входят в число. Каждая функция отвечает «да» или «нет» про одну оценку; `query` — выбор на экране */

export const inChannel = (rating, { channel }) => !channel || rating.channel === channel;

export const inRole = (rating, { role }) => rating.role === role;

/** Обе границы включены; дата — возникновение опроса, а не ответа. */
export const inPeriod = (rating, { from, to }) => rating.appeal_date >= from && rating.appeal_date <= to;

/** Переключатель «С кэшбеком»: выключен — оценка с хотя бы одним триггером подтверждения категорий не входит. */
export const byCashbackSwitch = (rating, { includeCashback, isCashback }) =>
  includeCashback !== false || !(rating.operations ?? []).some((trigger) => isCashback(trigger));

/** Фильтры шапки: внутри одного фильтра достаточно любого выбранного значения, между фильтрами нужны все. */
export function byHeaderFilters(rating, { filters, dimensions, reference }) {
  for (const dimension of dimensions) {
    const selected = filters?.[dimension.key];
    if (!selected?.length) continue;
    const values = dimension.values(rating, reference).filter(Boolean);
    if (!values.some((value) => selected.includes(value))) return false;
  }
  return true;
}
