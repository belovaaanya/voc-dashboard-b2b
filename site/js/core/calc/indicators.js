/*
  Показатели: отсюда начинают искать, как посчитано число на экране. `filters` — какие оценки берём, `formula` — что с ними
  делаем. Один выбранный сегмент с плиткой карточку VOC не сужает (J-95). Как читать и что уже перенесено — docs/calc-core.md, «Где считается число»
*/
import { byCashbackSwitch, byHeaderFilters, inChannel, inPeriod, inRole } from './filters.js';
import { voc } from './formulas.js';

export const CHANNEL_VOC = {
  shown: 'Страницы «Для продакта» и «Для аналитика», карточка «VOC <канал>»',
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
