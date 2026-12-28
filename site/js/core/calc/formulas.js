/* Формулы: из отобранных оценок — число. Нет оценок — `null`, а не 0; округление — только на выводе (D-21) */

/** VOC — средняя оценка. */
export function voc(ratings) {
  if (ratings.length === 0) return null;
  return ratings.reduce((sum, { mark }) => sum + mark, 0) / ratings.length;
}
