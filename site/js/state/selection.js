import { byHeaderFilters, inChannel, inPeriod } from '../core/calc/filters.js';
import { customPeriod, previousPeriod } from '../core/period.js';
import { dashboardRows } from '../core/cashback.js';
import { DIMENSIONS } from '../core/dimensions.js';
import { recentCache } from '../core/recent.js';

/* Тот же срез — тот же массив: кэши блоков по срезу переживают перерисовку */
const slices = recentCache(4 * 8);
/* `cacheKey` — измерение со своим правилом значений: его срез не смешивается с обычным */
const canonical = (dimension) => Boolean(dimension.cacheKey) || DIMENSIONS.find(({ key }) => key === dimension.key)?.values === dimension.values;
const filterKey = (dimensions, state) => dimensions.map(({ key, cacheKey }) => [cacheKey ?? key, state.filters?.[key] ?? []]);

function sliceRows(rows, state, period, dimensions, reference) {
  const compute = () => filterRows(rows, state, period, dimensions, reference);
  if (!dimensions.every(canonical)) return compute();
  const key = JSON.stringify([state.channel ?? null, period.from, period.to, filterKey(dimensions, state)]);
  return slices(rows, key, () => ({ reference, rows: compute() }), (cached) => cached.reference === reference).rows;
}

/* Строки канала и фильтров без периода — общие для всех периодов: протягивание таймлайна меняет только период */
const bases = recentCache(4);

function baseRows(rows, state, dimensions, reference) {
  const compute = () => {
    const query = { channel: state.channel, filters: state.filters, dimensions, reference };
    const picked = rows.filter((row) => inChannel(row, query) && byHeaderFilters(row, query));
    return { reference, rows: picked, sorted: picked.every((row, index) => !index || picked[index - 1].appeal_date <= row.appeal_date) };
  };
  const key = JSON.stringify([state.channel ?? null, filterKey(dimensions, state)]);
  return bases(rows, key, compute, (cached) => cached.reference === reference);
}

/* Первая строка с датой не раньше `date` (`after` — позже `date`) в отсортированном по дате срезе */
function boundary(rows, date, after = false) {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (after ? rows[middle].appeal_date <= date : rows[middle].appeal_date < date) low = middle + 1;
    else high = middle;
  }
  return low;
}

/* Порядок строк сохраняется: при дублях кода первая запись побеждает */
function filterRows(rows, state, period, dimensions, reference) {
  /* Измерения не из DIMENSIONS кэш обходят: один проход без отдельных строк канала */
  if (!dimensions.every(canonical)) {
    const query = { channel: state.channel, from: period.from, to: period.to, filters: state.filters, dimensions, reference };
    return rows.filter((row) => inChannel(row, query) && inPeriod(row, query) && byHeaderFilters(row, query));
  }
  const base = baseRows(rows, state, dimensions, reference);
  if (base.sorted) return base.rows.slice(boundary(base.rows, period.from), boundary(base.rows, period.to, true));
  return base.rows.filter((row) => inPeriod(row, period));
}

function selectedPeriod(overrides, globalPeriod) {
  const hasFrom = Object.hasOwn(overrides, 'from');
  const hasTo = Object.hasOwn(overrides, 'to');
  if (hasFrom !== hasTo) throw new Error('Локальный период требует одновременно from и to');
  return hasFrom ? customPeriod(overrides.from, overrides.to) : globalPeriod;
}

export function createSelector({ rows, state, period: globalPeriod, dimensions, reference }) {
  return (overrides = {}) => {
    const period = selectedPeriod(overrides, globalPeriod);
    const previous = previousPeriod(period);
    const selectedState = { ...state, ...overrides, from: period.from, to: period.to };
    const eligible = dashboardRows(rows, selectedState, reference);

    return {
      rows: sliceRows(eligible, selectedState, period, dimensions, reference),
      previous: sliceRows(eligible, selectedState, previous, dimensions, reference),
      period,
      previousPeriod: previous,
    };
  };
}
