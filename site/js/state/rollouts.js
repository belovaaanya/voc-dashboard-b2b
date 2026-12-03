/*
  Сохранённые раскатки: название, дата начала и список пинов. Пины — персональные данные, поэтому они живут только в хранилище
  этого окна: не в URL, не в данных дашборда и не в запросах. В URL — случайный id (`rollout`).
  Новая версия списка получает новый id: блоки перерисовываются по изменению состояния, а не по содержимому списка.
  Прежние id остаются в `previous`: закладка и «Назад» открывают текущую версию
*/

export const ROLLOUTS_KEY = 'voc.rollouts';
export const NAME_MAX = 40;

let saved = [];
let savedRaw = null;

const isRollout = (item) => typeof item?.id === 'string' && typeof item.name === 'string' && Array.isArray(item.pins);

function storedRaw() {
  try {
    return globalThis.localStorage?.getItem(ROLLOUTS_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Списки по текущему хранилищу: второе окно дашборда могло записать своё. */
export function listRollouts() {
  const raw = storedRaw();
  if (raw === savedRaw) return saved;
  savedRaw = raw;
  try {
    const stored = JSON.parse(raw ?? '[]');
    saved = Array.isArray(stored) ? stored.filter(isRollout) : [];
  } catch {
    saved = [];
  }
  return saved;
}

/* Не записалось (нет места, хранилище закрыто) — список живёт до закрытия страницы, и блок это говорит */
function write(next) {
  saved = next;
  try {
    if (!globalThis.localStorage) return false;
    const raw = JSON.stringify(next);
    globalThis.localStorage.setItem(ROLLOUTS_KEY, raw);
    savedRaw = raw;
    return true;
  } catch {
    return false;
  }
}

/** `replaces` — id прежней версии: новая встаёт на её место. Возвращает `{ id, stored }`. */
export function saveRollout({ name, date = null, pins }, replaces = null) {
  const id = globalThis.crypto.randomUUID().slice(0, 8);
  const list = listRollouts();
  const old = list.find((other) => other.id === replaces);
  const item = { id, name: name.trim().slice(0, NAME_MAX), date, pins, previous: old ? [...(old.previous ?? []), old.id] : [] };
  return { id, stored: write(old ? list.map((other) => (other === old ? item : other)) : [...list, item]) };
}

export function removeRollout(id) {
  return write(listRollouts().filter((item) => item.id !== id));
}

/** Раскатка из URL, в том числе по id прежней версии; без id — последняя сохранённая; неизвестный id — `null`. */
export function currentRollout(id) {
  const list = listRollouts();
  return id ? list.find((item) => item.id === id || item.previous?.includes(id)) ?? null : list.at(-1) ?? null;
}
