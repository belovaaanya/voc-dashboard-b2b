/*
  Горячие ячейки тепловых шкал: общий порог для «Топ проблем» и тепловой карты антидрайверов.
  Уровень силы — 0…1 по шкале блока; горячая — верхняя треть шкалы (HOT_LEVEL). Внутри неё пять ступеней вида из
  макета светлой темы — от мягкой (5) у порога к самой яркой (1) у вершины, равными долями трети
*/

export const HOT_LEVEL = 2 / 3;
export const HOT_STEP_COUNT = 5;

/** Ступень горячей ячейки 1…5 (1 — самая яркая) или null ниже порога. */
export function hotStep(level) {
  if (!Number.isFinite(level) || level < HOT_LEVEL) return null;
  const width = (1 - HOT_LEVEL) / HOT_STEP_COUNT;
  const fromBottom = Math.min(HOT_STEP_COUNT - 1, Math.floor((level - HOT_LEVEL) / width + 1e-9));
  return HOT_STEP_COUNT - fromBottom;
}
