/* Входы блока записываются при чтении контекста: забыть зависимость нельзя (docs/ui-shell.md#обновление-на-месте) */

const SLICE = ['channel', 'preset', 'from', 'to', 'filters', 'includeCashback'];
const SLICED = new Set(['slice', 'previousSlice', 'select', 'period', 'previousPeriod', 'periodControl', 'previewPeriod']);
const DERIVED = { rows: ['includeCashback'], dimensions: ['channel', 'includeCashback'], channelRows: ['channel'] };
const KEY_SET = '#keys';
const STALE = { values: new Map() };

const valueOf = (state, key) => (key === KEY_SET ? Object.keys(state).sort().join(',') : JSON.stringify(state[key] ?? null));

/** После `seal()` состояние живое (`latest()`): обработчик сохранённого блока не откатывает новое состояние. */
export function watchInputs(context, { latest = () => context.state, local = false, texts = false } = {}) {
  const values = new Map();
  let sealed = false;
  const source = () => (sealed ? latest() : context.state);
  const record = (key) => {
    if (typeof key === 'string' && !values.has(key)) values.set(key, valueOf(source(), key));
  };
  const sliceKeys = local ? [...SLICE, 'local'] : SLICE;
  /* Копия состояния после отрисовки — обработчик строит следующее состояние, это не вход */
  let copying = null;
  const state = new Proxy({}, {
    get(_target, key) {
      if (key === copying) copying = null;
      else record(key);
      return Reflect.get(source(), key);
    },
    has(_target, key) { record(key); return Reflect.has(source(), key); },
    ownKeys() {
      if (!sealed) record(KEY_SET);
      return Reflect.ownKeys(source());
    },
    getOwnPropertyDescriptor(_target, key) {
      if (sealed) copying = key;
      else record(key);
      const descriptor = Reflect.getOwnPropertyDescriptor(source(), key);
      return descriptor && { ...descriptor, configurable: true };
    },
  });
  const readSlice = () => sliceKeys.forEach(record);
  const watched = new Proxy(context, {
    get(target, key, receiver) {
      if (key === 'state') return state;
      if (key === 'verbatim' && texts) values.set('#verbatim', target.verbatim);
      if (SLICED.has(key)) readSlice();
      DERIVED[key]?.forEach(record);
      return Reflect.get(target, key, receiver);
    },
    ownKeys(target) {
      readSlice();
      return Reflect.ownKeys(target);
    },
  });
  const seal = () => {
    sealed = true;
    return { values };
  };
  return { context: watched, seal };
}

/** Прочитанное прошлой отрисовкой не изменилось: тот же ключ — то же значение, тексты — тот же объект. */
export function sameInputs(previous, context) {
  if (!previous || previous === STALE) return false;
  for (const [key, value] of previous.values) {
    if (key === '#verbatim' ? value !== context.verbatim : value !== valueOf(context.state, key)) return false;
  }
  return true;
}

/** Входы, которые не совпадут ни с чем: блок с содержимым перерисуется при следующей отрисовке. */
export const staleInputs = () => STALE;
