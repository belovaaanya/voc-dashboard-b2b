/*
  «Как считается» (J-43): методика коротко, словами словаря (ui-texts §3).
  Пороги и окна берутся из модулей расчёта, а не пишутся числами: подсказка не
  разойдётся с расчётом, если порог поменяют.
*/

import { ANOMALY_WINDOW_DAYS, MIN_EVENT_RATINGS } from './anomalies.js';
import { INCIDENT_MIN_DAYS, INCIDENT_PLAN_GAP, INCIDENT_TOP_TRIGGERS } from './calendar-analysis.js';
import { CRITICAL_DROP_ALPHA, CRITICAL_DROP_MIN, CRITICAL_DROP_MIN_WINDOW_RATINGS } from './critical-drop.js';
import { formatCount, formatNumber, plural } from './format.js';
import { MINIMUM_RATINGS } from './sufficiency.js';

const days = (count) => `${formatCount(count)} ${plural(count, ['рабочего дня', 'рабочих дней', 'рабочих дней'])}`;

export function methodologyItems() {
  return [
    ['VOC', 'Средняя оценка 1–5 по всем оценкам среза за период. Средние по дням не усредняются: в днях разное число оценок.'],
    ['Дельта', 'Разница с прошлым периодом той же длины. База сравнения — даты под дельтой.'],
    ['План', 'Коридор плана канала из выгрузки, один на все сегменты и фильтры канала. «В плане» — VOC внутри коридора, «Ниже плана» и «Выше плана» — за его границами.'],
    ['Мало оценок', `В срезе меньше ${formatCount(MINIMUM_RATINGS)} оценок за период. Значение показано, но опираться на него стоит осторожно.`],
    ['Вклад', 'Насколько элемент изменил VOC к прошлому периоду — своими оценками и своей долей в срезе. Сумма вкладов всех элементов равна изменению VOC.'],
    ['Критическое снижение', `День, когда VOC разреза упал не меньше чем на ${formatNumber(CRITICAL_DROP_MIN, 1)} к среднему всех оценок за ${ANOMALY_WINDOW_DAYS} предыдущих рабочих дней, а вероятность такого падения случайно меньше ${formatNumber(CRITICAL_DROP_ALPHA * 100, 0)} %: она зависит от числа оценок дня. Выходной сравнивается с ${ANOMALY_WINDOW_DAYS} предыдущими календарными днями. В окне нужно не меньше ${formatCount(CRITICAL_DROP_MIN_WINDOW_RATINGS)} оценок. В календаре — разрезы, где за период не меньше ${formatCount(MIN_EVENT_RATINGS)} оценок.`],
    ['События', 'Раскатки выбранного канала и аварии всех каналов из выгрузки. Совпадение события со снижением VOC — повод проверить, а не доказанная причина.'],
    ['Инциденты', `Триггер из топ-${INCIDENT_TOP_TRIGGERS} по числу оценок за период, у которого VOC ниже плана больше чем на ${formatNumber(INCIDENT_PLAN_GAP, 2)} не меньше ${days(INCIDENT_MIN_DAYS)} подряд.`],
  ];
}
