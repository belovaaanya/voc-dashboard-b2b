/**
 * Периоды дашборда: preset → диапазон дат и «предыдущий аналогичный» (`D-23`, `D-24`).
 *
 * Диапазон — включительно с обеих сторон, даты — ISO `YYYY-MM-DD` в UTC:
 * дашборд сравнивает календарные сутки, а не моменты времени.
 */

const MS_IN_DAY = 86400000;

export const PRESETS = [
  'month',
  'previous-month',
  'quarter',
  'previous-quarter',
  'half-year',
  'calendar-year',
  'days-365',
  'years-5',
];

const ROLLING_DAYS = { 'days-365': 365 };

/** Границы календарного периода preset'а, внутрь которого попадает `date`. */
const CALENDAR_BOUNDS = {
  month: (year, month) => [[year, month, 1], [year, month + 1, 0]],
  /* J-61: прошлый месяц и квартал — полный блок перед тем, в который попадает дата */
  'previous-month': (year, month) => [[year, month - 1, 1], [year, month, 0]],
  quarter: (year, month) => [[year, month - (month % 3), 1], [year, month - (month % 3) + 3, 0]],
  'previous-quarter': (year, month) => [[year, month - (month % 3) - 3, 1], [year, month - (month % 3), 0]],
  'half-year': (year, month) =>
    month < 6 ? [[year, 0, 1], [year, 6, 0]] : [[year, 6, 1], [year, 12, 0]],
  'calendar-year': (year) => [[year, 0, 1], [year, 12, 0]],
  'years-5': (year) => [[year - 4, 0, 1], [year, 12, 0]],
};

/**
 * Сдвиг назад по `from`, а не по длине блока: `CALENDAR_BOUNDS` разворачивает
 * год в блок сам, поэтому для `years-5` шаг — год, а не пятилетие.
 */
const CALENDAR_STEP = {
  month: { months: 1 },
  'previous-month': { months: 1 },
  quarter: { months: 3 },
  'previous-quarter': { months: 3 },
  'half-year': { months: 6 },
  'calendar-year': { months: 12 },
  'years-5': { months: 12 },
};

export function resolvePreset(preset, today) {
  const rollingDays = ROLLING_DAYS[preset];
  if (rollingDays) {
    return {
      preset,
      from: iso(shiftDays(parse(today), 1 - rollingDays)),
      to: normalize(today),
      complete: true,
    };
  }

  const bounds = CALENDAR_BOUNDS[preset];
  if (!bounds) throw new Error(`Неизвестный preset периода: ${preset}`);

  const date = parse(today);
  const [start, end] = bounds(date.getUTCFullYear(), date.getUTCMonth()).map(fromParts);
  const complete = date.getTime() >= end.getTime();

  return {
    preset,
    from: iso(start),
    to: iso(complete ? end : date),
    complete,
  };
}

export function customPeriod(from, to) {
  const start = normalize(from);
  const end = normalize(to);
  if (start > end) throw new Error(`Диапазон вывернут: ${from} … ${to}`);

  return { preset: 'custom', from: start, to: end, complete: true };
}

/**
 * Возвращает период той же формы, что `resolvePreset`: результат сам является
 * периодом, поэтому «май → апрель → март» — это повторный вызов, а не потеря
 * календарной семантики.
 */
export function previousPeriod(period) {
  const step = CALENDAR_STEP[period.preset];
  if (!step) return precedingRange(period);

  // J-85 (отменяет D-24): неполный период сравнивается с предыдущим целиком.
  return { preset: period.preset, ...shiftCalendarBlock(period.preset, period.from, step.months), complete: true };
}

const BLOCK_MONTHS = { month: 1, 'previous-month': 1, quarter: 3, 'previous-quarter': 3 };

/* Вид периода — по шорткату (неполный текущий месяц остаётся месяцем), для диапазона — по его датам */
function calendarScale({ preset, from, to }) {
  const months = BLOCK_MONTHS[preset];
  if (months) return months === 1 ? 'month' : 'quarter';
  if (from === to) return 'day';
  const start = parse(from);
  if (start.getUTCDay() === 1 && dayCount({ from, to }) === 7) return 'week';
  if (start.getUTCDate() !== 1) return null;
  const blockEnd = (count) => iso(fromParts([start.getUTCFullYear(), start.getUTCMonth() + count, 0]));
  if (to === blockEnd(1)) return 'month';
  return start.getUTCMonth() % 3 === 0 && to === blockEnd(3) ? 'quarter' : null;
}

function blockBefore(from, scale, count) {
  const start = parse(from);
  if (scale === 'day' || scale === 'week') {
    const days = scale === 'day' ? 1 : 7;
    return { from: iso(shiftDays(start, -days * count)), to: iso(shiftDays(start, -days * (count - 1) - 1)) };
  }
  const months = scale === 'month' ? 1 : 3;
  const [year, month] = [start.getUTCFullYear(), start.getUTCMonth() - months * count];
  return { from: iso(fromParts([year, month, 1])), to: iso(fromParts([year, month + months, 0])) };
}

/**
 * J-100: выбранный период и два предыдущих такого же вида, от старого к новому: октябрь → август,
 * сентябрь, октябрь. Предыдущие — полные блоки, выбранный — как есть (J-85). Произвольный диапазон — `null`.
 */
export function trendPeriods(period) {
  const scale = calendarScale(period);
  if (!scale) return null;
  return { scale, periods: [blockBefore(period.from, scale, 2), blockBefore(period.from, scale, 1), { from: period.from, to: period.to }] };
}

export function dayCount({ from, to }) {
  return Math.round((parse(to).getTime() - parse(from).getTime()) / MS_IN_DAY) + 1;
}

function precedingRange(period) {
  const to = shiftDays(parse(period.from), -1);
  return {
    preset: period.preset,
    from: iso(shiftDays(to, 1 - dayCount(period))),
    to: iso(to),
    complete: true,
  };
}

const BLOCK_OF = { 'previous-month': 'month', 'previous-quarter': 'quarter' };

function shiftCalendarBlock(preset, from, months) {
  const start = parse(from);
  const shifted = fromParts([
    start.getUTCFullYear(),
    start.getUTCMonth() - months,
    1,
  ]);
  /* Прошлый месяц/квартал сдвигается как свой блок: bounds «предыдущего» от сдвинутой даты ушли бы на шаг дальше */
  const [previousStart, previousEnd] = CALENDAR_BOUNDS[BLOCK_OF[preset] ?? preset](
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
  ).map(fromParts);

  return { from: iso(previousStart), to: iso(previousEnd) };
}

function parse(value) {
  const date = new Date(`${value}T00:00:00Z`);
  // `Date` докручивает 30 февраля до марта, поэтому мало проверить разбор.
  if (Number.isNaN(date.getTime()) || iso(date) !== value) {
    throw new Error(`Не дата: ${value}`);
  }
  return date;
}

function fromParts([year, month, day]) {
  return new Date(Date.UTC(year, month, day));
}

function shiftDays(date, days) {
  return new Date(date.getTime() + days * MS_IN_DAY);
}

function iso(date) {
  return date.toISOString().slice(0, 10);
}

function normalize(value) {
  return iso(parse(value));
}

/**
 * Период по умолчанию берётся из выгрузки, а не из часов машины (`D-41`): на
 * фиксированных датах сэмпла «по сегодня» дало бы пустой дашборд при первой же
 * загрузке.
 *
 * Месяц раскрывается здесь, а не читается из `period.current`: строка
 * `YYYY-MM` не знает, полон ли месяц, а без этого не работает выравнивание
 * сравнения по числу дней (`D-24`). Расхождение двух полей манифеста — ошибка
 * сборки, а не повод молча выбрать одно из них.
 */
export function defaultPeriod({ to, current } = {}) {
  const period = resolvePreset('month', to);
  if (current && period.from.slice(0, 7) !== current) {
    throw new Error(`Манифест противоречив: period.current ${current}, последняя оценка ${to}`);
  }
  return period;
}

/**
 * J-37: подпись базы сравнения не шире данных. Прошлый период, начатый до
 * первой оценки, сравнивается только с днями, где оценки есть, — так его и
 * подписываем. Без строк период возвращается как есть.
 */
/**
 * J-65: база дельт карточек метрик — по оценкам канала за прошлый период, а не по срезу
 * с фильтром сегмента: сегментные карточки сравнивают без этого фильтра (D-43)
 */
export function metricsBase(period, rows) {
  if (!period || !rows?.some(({ appeal_date: date }) => date >= period.from && date <= period.to)) return null;
  return comparedPeriod(period, rows);
}

export function comparedPeriod(period, rows) {
  if (!period || !rows?.length) return period;
  const first = rows.reduce((min, { appeal_date: date }) => (date && (min === '' || date < min) ? date : min), '');
  return first && period.from < first && first <= period.to ? { ...period, from: first } : period;
}
