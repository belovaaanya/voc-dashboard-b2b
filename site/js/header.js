/*
  Каркас шапки: табы каналов, панель фильтров, источник данных и дата
  актуальности.

  Состав панели генерируется из доступных измерений (D-13), табы — из данных
  (D-01), подписи — через справочник с fallback на код (D-02).
*/

import { bindShortWords, formatBuildTime, formatCount, formatDateRange, formatDayRange } from './format.js';
import { themeToggle } from './theme.js';
import { toggleSelectedValue } from './controls.js';
import { CHANNEL_DIMENSION } from './dimensions.js';
import { element, withFullLabel, withOverflowTitle } from './dom.js';
import { icon } from './icons.js';
import { SOURCE_FIXTURE } from './loader.js';
import { methodologyItems } from './methodology.js';
import { bindPopover } from './popover.js';
import { periodPicker } from './components/period-picker.js';
import { copyButton } from './components/copy-button.js';
import { dataImportControl, dataNoticeControl } from './data-import.js';
import { appUpdateControl } from './app-update.js';
import { segmented } from './components/segmented.js';
import { triggerChoices } from './components/trigger-choices.js';

/* J-26: дирекции скрыты в шапке; полный набор измерений расчётов сохраняется. */
const HEADER_DIMENSIONS = ['segment', 'role', 'product', 'trigger', 'os'];

/* J-45: подпись «Канал» видна, а не только в имени переключателя — сразу понятно, что выбран канал и что его можно сменить */
export function renderChannels(channels, state, label, onChange) {
  const wrap = element('div', 'channel-switch');
  const caption = element('span', 'channel-switch__label', 'Канал');
  caption.setAttribute('aria-hidden', 'true');
  wrap.append(caption, segmented({
    label: 'Канал',
    options: channels.map((channel) => ({ value: channel, label: channel, title: label(CHANNEL_DIMENSION, channel) })),
    selected: state.channel,
    onSelect: onChange,
    size: 'lg',
  }));
  return wrap;
}

/*
  Разделитель декоративный: пустой и скрытый от screen reader. В макете внутри
  разделителей лежат подписи из другого состояния — их не переносим (V-04)
*/
function renderDivider() {
  const divider = element('span', 'filters__divider');
  divider.setAttribute('aria-hidden', 'true');
  return divider;
}

export function filterCaption(dimension, state, label) {
  const selected = state.filters?.[dimension.key] ?? [];
  const caption = element('span', 'filters__control-label');
  if (!selected.length) caption.textContent = dimension.allCaption;
  else if (selected.length === 1) {
    const [value] = selected;
    caption.textContent = value;
    const full = label(dimension.key, value);
    /* Значение без кода (триггер, продукт) режется по ширине контрола — полный текст в подсказке */
    if (full === value) withOverflowTitle(caption);
    else withFullLabel(caption, full);
  } else caption.textContent = `${dimension.title}: ${formatCount(selected.length)}`;
  return caption;
}

function periodControl(period, manifestPeriod, onChange) {
  return periodPicker({
    id: 'period-popover',
    period,
    manifestPeriod,
    onChange,
    itemClass: 'filters__item',
    triggerClass: 'filters__control filters__control--period',
    iconClass: 'filters__calendar-icon',
  });
}

function filterControl(dimension, state, label, onChange, reference) {
  const item = element('div', 'filters__item');
  const selected = state.filters?.[dimension.key] ?? [];
  let draft = [...selected];

  const trigger = element('button', 'filters__control');
  trigger.type = 'button';
  trigger.dataset.dimension = dimension.key;
  trigger.dataset.active = String(selected.length > 0);
  trigger.append(filterCaption(dimension, state, label));

  const panel = element('div', 'control-popover glass');
  panel.id = `filter-${dimension.key}-popover`;
  panel.setAttribute('aria-label', `Фильтр: ${dimension.title}`);
  panel.append(element('h2', 'control-popover__title', dimension.title));

  const choices = dimension.key === 'trigger' ? triggerChoices({
    options: dimension.options,
    selected,
    label,
    reference,
    channel: state.channel,
    onChange: (values) => { draft = values; },
  }) : element('fieldset', 'control-popover__choices');
  if (dimension.key !== 'trigger') {
    const legend = element('legend', 'visually-hidden', dimension.title);
    choices.append(legend);
    for (const [index, value] of dimension.options.entries()) {
      const option = element('label', 'control-popover__option');
      const input = element('input', 'control-popover__checkbox');
      input.type = 'checkbox';
      input.value = value;
      input.checked = selected.includes(value);
      input.id = `filter-${dimension.key}-${index}`;
      input.addEventListener('change', () => {
        draft = toggleSelectedValue(draft, value);
      });
      option.append(input, element('span', null, label(dimension.key, value)));
      choices.append(option);
    }
  }
  panel.append(choices);

  const actions = element('div', 'control-popover__actions');
  const reset = element('button', 'control-popover__reset', 'Сбросить');
  reset.type = 'button';
  const apply = element('button', 'control-popover__apply', 'Применить');
  apply.type = 'button';
  let close;
  reset.addEventListener('click', () => {
    close(true);
    onChange(dimension.key, []);
  });
  apply.addEventListener('click', () => {
    close(true);
    onChange(dimension.key, draft);
  });
  actions.append(reset, apply);
  panel.append(actions);

  /* Крестик — после панели: с открытым списком Tab идёт от триггера в его dialog, а не на крестик */
  item.append(trigger, panel);
  close = bindPopover(item, trigger, panel);
  /* Выбранный фильтр — чип со значением и крестиком (R-34): крестик снимает фильтр, не открывая список */
  if (selected.length) {
    item.classList.add('filters__item--chip');
    const clear = element('button', 'filters__clear');
    clear.type = 'button';
    clear.dataset.clears = dimension.key;
    clear.setAttribute('aria-label', `Снять фильтр «${dimension.title}»`);
    clear.append(icon('close', 'filters__clear-icon'));
    clear.addEventListener('click', () => {
      close();
      onChange(dimension.key, []);
    });
    item.append(clear);
  }
  return item;
}

/* J-61: период — своя группа шапки, отдельно от фильтров разрезов: он задаёт время, а не срез */
function renderPeriod(period, manifestPeriod, onPeriodChange) {
  const group = element('div', 'filters filters--period');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Период');
  group.append(periodControl(period, manifestPeriod, onPeriodChange));
  return group;
}

function renderFilters(dimensions, state, label, onFilterChange, reference) {
  const bar = element('div', 'filters');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Фильтры среза');
  HEADER_DIMENSIONS.map((key) => dimensions.find((candidate) => candidate.key === key)).filter(Boolean).forEach((dimension, index) => {
    if (index) bar.append(renderDivider());
    bar.append(filterControl(dimension, state, label, onFilterChange, reference));
  });
  return bar;
}

function renderSource(source, dataError) {
  if (source !== SOURCE_FIXTURE) {
    return element('span', 'source-note', 'Данные выгрузки');
  }
  /* Явная пометка: молчаливый fallback маскирует сломанный pipeline */
  const note = element('span', 'source-note source-note--demo');
  note.append(element('span', 'source-note__mark', 'Демо-данные'));
  note.append(
    element('span', null, dataError ? 'выгрузка недоступна, показана фикстура' : 'показана фикстура'),
  );
  return note;
}

/* J-43: «Как считается» — методика в popover у служебной строки шапки, рядом с источником данных */
function methodControl() {
  const item = element('div', 'shell-head__action');
  const trigger = element('button', 'chart-toggle', 'Как считается');
  trigger.type = 'button';
  trigger.dataset.action = 'methodology';
  const panel = element('div', 'control-popover glass method-popover');
  panel.id = 'method-popover';
  panel.setAttribute('aria-label', 'Как считается');
  panel.append(element('h2', 'control-popover__title', 'Как считается'));
  const list = element('dl', 'method-popover__list');
  for (const [term, text] of methodologyItems()) {
    list.append(element('dt', 'method-popover__term', term), element('dd', 'method-popover__text', bindShortWords(text)));
  }
  panel.append(list);
  item.append(trigger, panel);
  bindPopover(item, trigger, panel);
  return item;
}

/* J-44: ссылка на срез — текущий адрес: канал, период, фильтры и выбор уже живут в URL (url-state.js) */
export function copyLinkControl(copy) {
  const item = copyButton({
    label: 'Скопировать ссылку на срез',
    done: 'Ссылка скопирована',
    className: 'chart-toggle',
    text: () => location.href,
    ...(copy ? { copy } : {}),
  });
  item.classList.add('shell-head__action');
  item.querySelector('.chart-toggle').dataset.action = 'copy-link';
  return item;
}

/* Десктопное приложение без листов: фильтровать нечего, в шапке только источник данных, тема и следующий шаг */
export function renderEmptyHeader(host) {
  const head = element('header', 'shell-head');
  const appUpdate = appUpdateControl();
  if (appUpdate) head.append(appUpdate);
  const notice = dataNoticeControl();
  if (notice) head.append(notice);
  const bar = element('div', 'shell-head__bar');
  const dataImport = dataImportControl();
  if (dataImport) bar.append(dataImport);
  bar.append(themeToggle());
  head.append(bar);
  const meta = element('div', 'shell-head__meta');
  meta.append(element('span', null, 'Данные не загружены. Нажмите «Обновить данные».'));
  head.append(meta);
  host.replaceChildren(head);
}

export function renderHeader(host, context) {
  const {
    channels,
    dimensions,
    state,
    period,
    label,
    manifest,
    source,
    dataError,
    rowsInSlice,
    comparedTo = null,
    onChannelChange,
    onPeriodChange,
    onFilterChange,
    reference,
    onCashbackChange,
  } = context;

  const head = element('header', 'shell-head');
  /* Новая версия приложения — строкой над шапкой: в строке фильтров на 1280 места нет, а появляется она редко */
  const appUpdate = appUpdateControl();
  if (appUpdate) head.append(appUpdate);
  /* Confluence: новые данные или нужен вход — той же строкой */
  const dataNotice = dataNoticeControl();
  if (dataNotice) head.append(dataNotice);

  const bar = element('div', 'shell-head__bar');
  bar.append(renderChannels(channels, state, label, onChannelChange));
  /* Период — тот же разрешённый период, по которому считают карточки: иначе шапка и цифры расходятся */
  bar.append(
    renderPeriod(period, manifest.period, onPeriodChange),
    renderFilters(dimensions, state, label, onFilterChange, reference),
  );
  /* J-75: загрузка CSV — только в десктопном приложении, справа в строке шапки перед темой:
     в служебной строке места нет, она переносилась бы на вторую строку */
  const dataImport = dataImportControl();
  if (dataImport) bar.append(dataImport);
  /* J-69: переключатель темы — справа в строке шапки */
  bar.append(themeToggle());
  head.append(bar);

  const meta = element('div', 'shell-head__meta');
  const cashbackLabel = element('label', 'shell-head__cashback');
  const cashback = element('input', 'control-popover__checkbox');
  cashback.type = 'checkbox';
  cashback.dataset.action = 'cashback';
  cashback.checked = state.includeCashback !== false;
  cashback.addEventListener('change', () => onCashbackChange?.(cashback.checked));
  cashbackLabel.append(cashback, element('span', null, 'С кэшбеком'));
  meta.append(cashbackLabel);
  meta.append(renderSource(source, dataError));
  /* Дата актуальности — из манифеста (D-35) */
  meta.append(element('span', null, `Данные актуальны на ${formatBuildTime(manifest.generated_at)}`));
  meta.append(
    element(
      'span',
      null,
      `Выгрузка: ${formatDateRange(manifest.period?.from, manifest.period?.to)}, оценок в срезе: ${formatCount(rowsInSlice)}`,
    ),
  );
  /* J-65: база дельт всех карточек метрик — одной строкой здесь, а не под каждой дельтой (было J-37) */
  if (comparedTo) meta.append(element('span', 'shell-head__compared', bindShortWords(`Изменения в карточках метрик — к ${formatDayRange(comparedTo.from, comparedTo.to)}`)));
  meta.append(methodControl(), copyLinkControl());
  head.append(meta);

  /* Перерисовка шапки не выбрасывает фокус клавиатуры в начало страницы: он остаётся на фильтре, который менялся */
  const focused = host.contains(document.activeElement) ? document.activeElement : null;
  const focusedDimension = focused?.dataset.dimension ?? focused?.dataset.clears;
  const focusedCashback = focused?.dataset.action === 'cashback';
  host.replaceChildren(head);
  if (focusedCashback) cashback.focus();
  else if (focusedDimension) {
    [...head.querySelectorAll('.filters__control')].find((control) => control.dataset.dimension === focusedDimension)?.focus();
  }
}
