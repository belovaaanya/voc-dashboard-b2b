/*
  Показатели: отсюда начинают искать, как посчитано число на экране. `filters` — какие оценки берём, `formula` — что с ними
  делаем. Как читать и что уже перенесено — docs/calc-core.md, «Где считается число»
*/
import { byCashbackSwitch, byHeaderFilters, inChannel, inPeriod, inRole } from './filters.js';
import { voc } from './formulas.js';

export const CHANNEL_VOC = {
  shown: 'Страницы с карточками метрик, карточка «VOC <канал>»',
  data: 'ratings',
  filters: [inChannel, byCashbackSwitch, byHeaderFilters, inPeriod],
  formula: voc,
};

export const ROLE_VOC = {
  shown: 'Страница роли, карточка «VOC <канал>»',
  data: 'ratings',
  filters: [inChannel, inRole, byCashbackSwitch, byHeaderFilters, inPeriod],
  formula: voc,
};
