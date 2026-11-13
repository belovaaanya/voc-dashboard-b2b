/*
  Обновление на месте (docs/ui-shell.md, «Обновление на месте»): блок перерисовывается, только если изменилось то,
  что его прошлая отрисовка прочла из контекста. Входы не объявляются руками, а записываются при чтении — забыть
  зависимость нельзя по построению. Поля среза выводятся из состояния, поэтому чтение среза — это чтение его ключей
*/

const SLICE = ['channel', 'preset', 'from', 'to', 'filters', 'includeCashback'];
const SLICED = new Set(['slice', 'previousSlice', 'select', 'period', 'previousPeriod', 'periodControl', 'previewPeriod']);
const DERIVED = { rows: ['includeCashback'], dimensions: ['channel', 'includeCashback'], channelRows: ['channel'] };
/* Перечисление ключей состояния (spread, Object.keys) делает входом и сам набор ключей */
const KEY_SET = '#keys';

const valueOf = (state, key) => (key === KEY_SET ? Object.keys(state).sort().join(',') : JSON.stringify(state[key] ?? null));

/**
 * Контекст, который записывает прочитанное; `local` — у контекста свой период из `state.local`, `texts` — блок
 * читает тексты прямой речи (их приход перерисовывает только такие блоки). `inputs()` — снимок для `sameInputs`.
 */
export function watchInputs(context, { local = false, texts = false } = {}) {
  const keys = new Set();
  let verbatim = false;
  const slice = local ? [...SLICE, 'local'] : SLICE;
  const record = (key) => typeof key === 'string' && keys.add(key);
  const state = new Proxy(context.state, {
    get(target, key, receiver) { record(key); return Reflect.get(target, key, receiver); },
    has(target, key) { record(key); return Reflect.has(target, key); },
    ownKeys(target) { keys.add(KEY_SET); return Reflect.ownKeys(target); },
    getOwnPropertyDescriptor(target, key) { record(key); return Reflect.getOwnPropertyDescriptor(target, key); },
  });
  const watched = new Proxy(context, {
    get(target, key, receiver) {
      if (key === 'state') return state;
      if (key === 'verbatim' && texts) verbatim = true;
      if (SLICED.has(key)) slice.forEach((name) => keys.add(name));
      DERIVED[key]?.forEach((name) => keys.add(name));
      return Reflect.get(target, key, receiver);
    },
    ownKeys(target) {
      slice.forEach((name) => keys.add(name));
      return Reflect.ownKeys(target);
    },
  });
  const inputs = () => ({
    keys: [...keys],
    values: [...keys].map((key) => valueOf(context.state, key)).join('\u0000'),
    verbatim: verbatim ? context.verbatim : undefined,
    reads: verbatim,
  });
  return { context: watched, inputs };
}

/** Те же входы при новом контексте: прошлые прочитанные ключи равны, тексты прямой речи — тот же объект. */
export function sameInputs(previous, context) {
  if (!previous) return false;
  if (previous.reads && previous.verbatim !== context.verbatim) return false;
  return previous.keys.map((key) => valueOf(context.state, key)).join('\u0000') === previous.values;
}

/*
  Обработчик сохранённого блока держит состояние своей отрисовки. Его следующее состояние — правка к нему:
  применяется к текущему состоянию, а не заменяет его, иначе клик откатил бы то, что поменяли после
*/
const MERGED = new Set(['local', 'filters']);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function patch(latest, base, next) {
  const result = { ...latest };
  for (const key of new Set([...Object.keys(base), ...Object.keys(next)])) {
    if (same(base[key], next[key])) continue;
    if (!(key in next)) delete result[key];
    else if (MERGED.has(key) && isPlain(base[key]) && isPlain(next[key])) result[key] = patch(isPlain(latest[key]) ? latest[key] : {}, base[key], next[key]);
    else result[key] = next[key];
  }
  return result;
}

const isPlain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Следующее состояние из действия, начатого на состоянии `base`, поверх актуального `latest`. */
export function rebase(latest, base, next) {
  return latest === base ? next : patch(latest, base, next);
}
