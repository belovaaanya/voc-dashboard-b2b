/**
 * Плановый коридор: какая запись `reference.plan` описывает срез и как по ней
 * читается бейдж (`D-03`, `D-04`, `D-22`, `D-42`).
 *
 * Правило живёт здесь целиком, потому что его применяют и карточка канала, и
 * сегментные карточки: разъехавшись, они дали бы разный бейдж на одном числе.
 */

import { roundVoc } from './round.js';

export const IN_PLAN = 'in';
export const ABOVE_PLAN = 'above';
export const BELOW_PLAN = 'below';

/**
 * J-14: единый коридор канала применяется к любым его разрезам и фильтрам.
 * Исторические записи сегментов не заменяют запись канала.
 */
/**
 * Запись обязана покрывать выбранный период целиком: период, задевающий два
 * коридора, не описан ни одним из них.
 */
function recordFor(plans, channel, segment, from, to) {
  return plans.find(
    (plan) => plan?.channel === channel && (plan.segment ?? null) === segment && plan.period_from <= from && to <= plan.period_to,
  ) ?? null;
}

/* План ведётся на канал; параметры segment и filters не меняют выбор записи (J-14). */
export function planFor(plans, { channel, from, to } = {}) {
  if (!Array.isArray(plans) || !channel || !from || !to) return null;
  return recordFor(plans, channel, null, from, to);
}

/**
 * Коридор текущего среза совпадает с коридором его канала (J-14).
 */
export function planForSlice(plans, { channel, from, to } = {}) {
  return planFor(plans, { channel, from, to });
}

/**
 * Сравнение идёт по значению, округлённому до отображаемых знаков, границы
 * включительно (`D-22`). Границы округляются тем же правилом: подпись коридора
 * показывает их с двумя знаками, и сравнение с неокруглённой границей
 * противоречило бы собственной подписи.
 */
export function planStatus(value, plan) {
  const shown = roundVoc(value);
  const min = roundVoc(plan?.min);
  const max = roundVoc(plan?.max);
  if (shown === null || min === null || max === null) return null;

  if (shown < min) return BELOW_PLAN;
  return shown > max ? ABOVE_PLAN : IN_PLAN;
}
