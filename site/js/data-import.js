/*
  Загрузка CSV в десктопном приложении (docs/desktop-app.md). Кнопка появляется,
  только если сервер страницы отвечает на `api/data` — это делает лишь сервер
  приложения; на Pages и в `start.sh` шапка прежняя.

  Узел один на страницу: шапка перерисовывается на каждый фильтр, а открытое окно
  загрузки и идущая сборка не должны сбрасываться.
*/

import { element } from './dom.js';
import { formatBuildTime } from './format.js';
import { bindPopover } from './popover.js';

const API_DATA = 'api/data';
const API_IMPORT = 'api/data/import';
const API_REMOVE = 'api/data/remove';
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);
const CONFIRM_MS = 4000;

let control = null;

export function isLocalHost(hostname) {
  return LOCAL_HOSTS.has(hostname);
}

/* Имена и размеры файлов тела запроса: имена кириллические, поэтому заголовок — в URI-кодировке */
export function importHeader(files) {
  return encodeURIComponent(JSON.stringify(files.map((file) => ({ name: file.name, size: file.size }))));
}

async function request(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const body = await response.json().catch(() => ({}));
  if (response.status === 422 && Array.isArray(body.errors)) return { failed: true, errors: body.errors };
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return body;
}

/* Новый период выгрузки выбирается по умолчанию только в адресе без параметров (README, «Данные») */
function reloadClean() {
  location.assign(location.pathname);
}

function renderSheets(list, sheets, onRemove) {
  if (!sheets.length) {
    list.replaceChildren(element('li', 'data-import__empty', 'Листы не загружены — показаны демо-данные'));
    return;
  }
  list.replaceChildren(...sheets.map((sheet) => {
    const row = element('li', 'data-import__sheet');
    const name = element('span', 'data-import__name', sheet.name);
    name.title = sheet.name;
    const time = element('span', 'data-import__time', formatBuildTime(sheet.updated_at));
    const remove = element('button', 'data-import__remove', 'Убрать');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Убрать лист «${sheet.name}»`);
    let timer = null;
    /* Второе нажатие подтверждает: убранный лист вернёт только повторная загрузка */
    remove.addEventListener('click', () => {
      if (remove.dataset.confirm === 'true') {
        clearTimeout(timer);
        onRemove(sheet.name);
        return;
      }
      remove.dataset.confirm = 'true';
      remove.textContent = 'Точно убрать';
      timer = setTimeout(() => {
        delete remove.dataset.confirm;
        remove.textContent = 'Убрать';
      }, CONFIRM_MS);
    });
    row.append(name, time, remove);
    return row;
  }));
}

function renderStatus(status, { text, items = [], action = null }) {
  status.replaceChildren();
  status.hidden = !text;
  if (!text) return;
  status.append(element('p', 'data-import__status-text', text));
  if (items.length) {
    const list = element('ul', 'data-import__issues');
    for (const item of items) list.append(element('li', null, item.hint ?? item.code));
    status.append(list);
  }
  if (action) status.append(action);
}

function buildControl() {
  const item = element('div', 'shell-head__action data-import__item');
  item.hidden = true;
  const trigger = element('button', 'data-import__trigger', 'Обновить данные');
  trigger.type = 'button';
  trigger.dataset.action = 'data-import';

  const panel = element('div', 'control-popover glass data-import');
  panel.id = 'data-import-popover';
  panel.setAttribute('aria-label', 'Обновить данные');
  panel.append(element('h2', 'control-popover__title', 'Обновить данные'));
  panel.append(element('p', 'data-import__lead',
    'Выберите CSV листов выгрузки: имя файла — имя листа. Лист с тем же именем заменится, остальные останутся.'));

  const list = element('ul', 'data-import__sheets');
  list.setAttribute('aria-label', 'Загруженные листы');
  const status = element('div', 'data-import__status');
  status.setAttribute('role', 'status');
  status.hidden = true;

  const input = element('input', 'visually-hidden');
  input.type = 'file';
  input.multiple = true;
  input.accept = '.csv,text/csv';
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  const pick = element('button', 'control-popover__apply', 'Выбрать CSV');
  pick.type = 'button';
  pick.addEventListener('click', () => input.click());
  const actions = element('div', 'control-popover__actions');
  actions.append(pick, input);

  /* Последний известный список: после отказа строки рисуются заново и «Точно убрать» не остаётся взведённым */
  let sheets = [];
  const showSheets = (next) => {
    sheets = next;
    renderSheets(list, sheets, remove);
  };

  const busy = (on) => {
    pick.disabled = on;
    panel.setAttribute('aria-busy', String(on));
    for (const button of list.querySelectorAll('button')) button.disabled = on;
  };

  const settle = (result, done) => {
    if (result.failed) {
      showSheets(sheets);
      renderStatus(status, { text: 'Дашборд не обновлён — прежние данные на месте:', items: result.errors });
      return;
    }
    showSheets(result.sheets ?? []);
    if (!result.warnings?.length) {
      reloadClean();
      return;
    }
    const open = element('button', 'control-popover__reset', 'Открыть дашборд');
    open.type = 'button';
    open.addEventListener('click', reloadClean);
    renderStatus(status, { text: `${done} Обратите внимание:`, items: result.warnings, action: open });
  };

  const run = async (text, done, send) => {
    busy(true);
    renderStatus(status, { text });
    try {
      settle(await send(), done);
    } catch {
      showSheets(sheets);
      renderStatus(status, { text: 'Не удалось связаться с приложением. Перезапустите его и повторите.' });
    } finally {
      busy(false);
    }
  };

  async function remove(name) {
    await run('Пересобираем дашборд…', 'Лист убран.', () => request(API_REMOVE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }));
  }

  input.addEventListener('change', async () => {
    const files = [...input.files];
    input.value = '';
    if (!files.length) return;
    /* Blob склеивает файлы без чтения в память страницы; границы сервер берёт из заголовка */
    await run('Собираем дашборд…', 'Данные обновлены.', () => request(API_IMPORT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Import-Files': importHeader(files) },
      body: new Blob(files),
    }));
  });

  panel.append(list, actions, status);
  item.append(trigger, panel);
  bindPopover(item, trigger, panel);
  /* У правого края окно раскрывается влево; если слева ему не хватает места — вправо */
  trigger.addEventListener('click', () => {
    if (panel.hidden) return;
    const right = trigger.getBoundingClientRect().right;
    panel.classList.toggle('data-import--start', right < panel.getBoundingClientRect().width);
  });

  request(API_DATA).then((body) => {
    if (!Array.isArray(body.sheets)) return;
    showSheets(body.sheets);
    item.hidden = false;
  }).catch(() => {});
  return item;
}

/** Кнопка «Обновить данные» для шапки или null вне локального сервера. */
export function dataImportControl() {
  if (!isLocalHost(globalThis.location?.hostname)) return null;
  control ??= buildControl();
  return control;
}
