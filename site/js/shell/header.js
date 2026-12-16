/*
  Каркас шапки: табы каналов, панель фильтров, источник данных и дата
  актуальности.

  Состав панели генерируется из доступных измерений (D-13), табы — из данных
  (D-01), подписи — через справочник с fallback на код (D-02).
*/

import { bindShortWords, formatCount, formatDayRange } from '../core/format.js';
import { snowToggle } from './snow.js';
import { themeToggle } from './theme.js';
import { CHANNEL_DIMENSION } from '../core/dimensions.js';
import { element, withFullLabel, withOverflowTitle } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { periodPicker } from '../components/period-picker.js';
import { monthPicker } from '../components/month-picker.js';
import { dataImportControl, dataNoticeControl } from './data-import.js';
import { appUpdateControl } from './app-update.js';
import { focusInBar, headerRow } from './header-compact.js';
import { segmented } from '../components/segmented.js';
import { UNGROUPED, triggerChoices, triggerGroups } from '../components/trigger-choices.js';
import { selectionChip } from '../components/focus-chip.js';
import { filterPopover } from '../components/filter-popover.js';
import { platformTabs } from '../components/platform-tabs.js';
import { ruleHint } from '../components/rule-hint.js';
import { ROLE_AGREEMENT_DATE, roleRule } from '../core/digest.js';

/* J-26: дирекции скрыты в шапке; полный набор измерений расчётов сохраняется. */
/* Продукт убран (решение пользователя 14.11): он дублирует триггеры — триггер и так сгруппирован по продуктам в своём списке */
const HEADER_DIMENSIONS = ['segment', 'role', 'trigger', 'os'];
/* Редкие фильтры — за кнопкой «Ещё фильтры»: на виду канал, период, сегмент, триггер и ОС (у АБМ) — за кнопкой её не
   находили. Выбранный редкий фильтр виден всегда — чипом, как остальные: активный срез не прячется */
const MORE_DIMENSIONS = ['role'];
/* Раскрыт ли список «Ещё фильтры»: шапка перерисовывается после каждого выбора, а список остаётся открытым */
let moreOpen = false;

/*
  J-45: подпись «Канал» видна, а не только в имени переключателя — сразу понятно, что выбран канал и что его можно сменить.
  `pageChannel` — страница одного канала («Раскатки АБМ»): остальные каналы видны недоступными, причина — в подсказке
*/
export function renderChannels(channels, state, label, onChange, pageChannel = null) {
  const locked = (channel) => pageChannel !== null && channel !== pageChannel;
  return segmented({
    label: 'Канал',
    caption: 'Канал',
    options: channels.map((channel) => ({
      value: channel,
      label: channel,
      title: locked(channel) ? `${label(CHANNEL_DIMENSION, channel)}. На этой странице только ${pageChannel}` : label(CHANNEL_DIMENSION, channel),
      disabled: locked(channel),
    })),
    selected: state.channel,
    onSelect: onChange,
    size: 'lg',
  });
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
  /* «Все …» тоже сжимается многоточием, когда строке не хватает места (раскрыты «Ещё фильтры») — полный текст в подсказке */
  if (!selected.length) {
    caption.textContent = dimension.allCaption;
    withOverflowTitle(caption);
  }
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

/* Фильтры, которые показывает страница: счётчик компактной шапки называет только действующие на ней */
const SLIM_DIMENSIONS = ['segment', 'os'];

function shownDimensions({ month, channelOnly, periodOnly, slim }) {
  if (month || channelOnly) return [];
  if (periodOnly) return ['os'];
  return slim ? SLIM_DIMENSIONS : HEADER_DIMENSIONS;
}

const SLICE_CAPTIONS = { segment: 'Сегмент', role: 'Роль', trigger: 'Триггеры', os: 'ОС' };

/* Триггеры, покрывающие все доступные триггеры продукта, называются продуктом: в фильтре его выбирают одной галочкой */
function triggerSliceParts(dimension, selected, label, reference, channel) {
  const chosen = new Set(selected);
  const products = triggerGroups(dimension.options ?? [], reference, channel)
    .filter(({ key, values }) => key !== UNGROUPED && values.every((value) => chosen.has(value)));
  const covered = new Set(products.flatMap(({ values }) => values));
  const triggers = selected.filter((value) => !covered.has(value)).map((value) => label(dimension.key, value));
  return { caption: triggers.length ? SLICE_CAPTIONS.trigger : 'Продукт', parts: [...products.map(({ key }) => key), ...triggers] };
}

function insideHidden(node, root) {
  for (let current = node; current && current !== root; current = current.parentElement) if (current.hidden) return true;
  return false;
}

const codeWithLabel = (code, full) => (full === code ? code : `${code} — ${full}`);

/** Подпись чипа среза: код или имя значения, полный список — в подсказке и имени кнопки. */
function sliceChipText(dimension, selected, { label, reference, channel }) {
  const { caption, parts, fullParts = parts } = dimension.key === 'trigger'
    ? triggerSliceParts(dimension, selected, label, reference, channel)
    : { caption: SLICE_CAPTIONS[dimension.key] ?? dimension.title, parts: selected, fullParts: selected.map((value) => codeWithLabel(value, label(dimension.key, value))) };
  const value = parts.length > 2 ? `${parts[0]} и ещё ${formatCount(parts.length - 1)}` : parts.join(', ');
  return { caption, value, full: fullParts.join(', ') };
}

/* Срез карточек метрик словами: тон плиток после клика по сегменту (D-43) его не называет */
function sliceLine(head, dimensions, state, label, reference, onFilterChange, keys) {
  const chips = keys
    .map((key) => dimensions.find((dimension) => dimension.key === key))
    .filter((dimension) => dimension && state.filters?.[dimension.key]?.length)
    .map((dimension) => {
      const { caption, value, full } = sliceChipText(dimension, state.filters[dimension.key], { label, reference, channel: state.channel });
      return selectionChip({
        caption, value, title: full,
        label: `Снять фильтр «${caption}»: ${full}`,
        onClear: () => {
          onFilterChange(dimension.key, []);
          const controls = [...head.querySelectorAll('.filters:not(.filters--period) .filters__control')];
          const own = controls.find((control) => control.dataset.dimension === dimension.key);
          /* Снятая роль уходит за «Ещё фильтры» — скрытый контрол фокус не примет */
          const target = own && !insideHidden(own, head) ? own : head.querySelector('[data-action="more-filters"]') ?? controls[0];
          focusInBar(head, target);
        },
      });
    });
  if (!chips.length) return null;
  const line = element('span', 'shell-head__slice');
  line.append(element('span', null, 'Показан срез'), ...chips);
  return line;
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

  const trigger = element('button', 'filters__control');
  trigger.type = 'button';
  trigger.dataset.dimension = dimension.key;
  trigger.dataset.active = String(selected.length > 0);
  trigger.append(filterCaption(dimension, state, label));

  /* Крестик — после панели: с открытым списком Tab идёт от триггера в его dialog, а не на крестик */
  item.append(trigger);
  const { close } = filterPopover({
    item,
    trigger,
    id: `filter-${dimension.key}-popover`,
    optionId: `filter-${dimension.key}`,
    title: dimension.title,
    options: dimension.listed ?? dimension.options,
    unavailable: dimension.unavailable,
    selected,
    optionLabel: (value) => label(dimension.key, value),
    choices: dimension.key === 'trigger'
      ? (onDraft) => triggerChoices({ options: dimension.options, selected, label, reference, channel: state.channel, onChange: onDraft })
      : null,
    returnFocus: true,
    onApply: (values) => onChange(dimension.key, values),
    onReset: () => onChange(dimension.key, []),
  });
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
    if (dimension.key === 'role') {
      const hint = roleFilterHint(state.channel, selected, dimension);
      if (hint) item.append(hint);
    }
  }
  return item;
}

/*
  Договорённость 19.11: у выбранной в фильтре роли, которую страница ролей считает по своему правилу (Фин.эксперт,
  Альфа-Босс АБМ), — «i» с этим правилом. Сам фильтр выбирает оценки с этой ролью в выгрузке — подсказка говорит и это.
  В «Сравнении выборок» фильтр сам считает по правилу (`hint` измерения)
*/
function roleFilterHint(channel, selected, { hint }) {
  const lines = hint ? selected.map(hint).filter(Boolean) : selected.flatMap((role) => {
    const { rule, special } = roleRule(channel, role);
    return special ? [[`На странице ролей ${role}:`, ...rule.flat()], [`Фильтр — оценки с ролью ${role} в выгрузке`]] : [];
  });
  return lines.length ? ruleHint(`Договорённость от ${ROLE_AGREEMENT_DATE}`, lines) : null;
}

/* Дайджест считается за календарный месяц: на его странице вместо периода — «Месяц» (неделя 16–22.11) */
function renderMonth({ value, months, onChange }) {
  const group = element('div', 'filters filters--period');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Месяц');
  group.append(monthPicker({
    id: 'month-popover', month: value, months, onChange,
    itemClass: 'filters__item', triggerClass: 'filters__control filters__control--period', iconClass: 'filters__calendar-icon',
  }));
  return group;
}

/* J-61: период — своя группа шапки, отдельно от фильтров разрезов: он задаёт время, а не срез */
function renderPeriod(period, manifestPeriod, onPeriodChange) {
  const group = element('div', 'filters filters--period');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Период');
  group.append(periodControl(period, manifestPeriod, onPeriodChange));
  return group;
}

/*
  J-115: «С кэшбеком» сужает все расчёты, как фильтр (J-21, J-103) — переключатель отдельным элементом сразу после пилюли
  фильтров (редизайн). В кнопке настроек (J-230) его не находили: вернулся на виду
*/
function cashbackSwitch(state, onChange) {
  const item = element('label', 'filters__item filters__switch');
  const input = element('input', 'filters__switch-input');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.dataset.action = 'cashback';
  input.checked = state.includeCashback !== false;
  input.addEventListener('change', () => onChange?.(input.checked));
  const track = element('span', 'filters__switch-track');
  track.setAttribute('aria-hidden', 'true');
  item.append(input, track, element('span', 'filters__switch-label', 'С кэшбеком'));
  return item;
}

/* J-128: «Сбросить фильтры» — только когда выбран хотя бы один фильтр среза; канал, период, кэшбек и выбор в блоках не трогает */
function resetFilters(onFiltersReset) {
  const reset = element('button', 'filters__reset');
  reset.type = 'button';
  reset.dataset.action = 'filters-reset';
  reset.append(icon('reset', 'filters__reset-icon'), element('span', 'filters__reset-label', 'Сбросить фильтры'));
  reset.addEventListener('click', () => onFiltersReset?.());
  return reset;
}

/*
  Не влезает строка (развёрнутое меню и раскрытые «Ещё фильтры» на 1440): подписи фильтров уже на минимальной ширине,
  а «Сбросить фильтры» не сжимается и выезжала за рамку на «С кэшбеком». Тогда кнопка — круглая иконка с подсказкой,
  как «Свернуть фильтры». Мерим без пометки: так кнопка возвращает подпись, когда место появилось
*/
const fitters = new WeakMap();

function fitReset(bar) {
  const reset = bar.querySelector('.filters__reset');
  if (!reset) return;
  const label = 'Сбросить фильтры';
  const sync = () => {
    if (!bar.isConnected) return;
    bar.classList.remove('filters--tight');
    const inner = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight) - parseFloat(getComputedStyle(bar).borderRightWidth);
    const tight = reset.getBoundingClientRect().right > inner + 0.5;
    bar.classList.toggle('filters--tight', tight);
    if (tight) {
      reset.setAttribute('aria-label', label);
      reset.title = label;
    } else {
      reset.removeAttribute('aria-label');
      reset.removeAttribute('title');
    }
  };
  fitters.set(bar, sync);
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(() => {
    if (!bar.isConnected) observer.disconnect();
    else sync();
  });
  observer.observe(bar);
}

/* Кнопка раскрывает редкие фильтры в той же строке: у них те же списки и чипы, без вложенного popover */
function moreFiltersButton(hidden) {
  const button = element('button', 'filters__control filters__more');
  button.type = 'button';
  button.dataset.action = 'more-filters';
  /* Шеврон горизонтальный: «›» — фильтры раскроются вправо, в раскрытом поворот на 180° — «‹», свернуть влево.
     Раскрытый список — только стрелка: открытые фильтры сами показывают раскрытие, а подпись
     «Меньше фильтров» вместе с «С кэшбеком» не помещалась в строку на 1280 */
  const sync = () => {
    button.setAttribute('aria-expanded', String(moreOpen));
    button.classList.toggle('filters__more--open', moreOpen);
    if (moreOpen) {
      button.setAttribute('aria-label', 'Свернуть фильтры');
      button.title = 'Свернуть фильтры';
      button.replaceChildren(icon('chevron-right', 'filters__more-icon'));
    } else {
      button.removeAttribute('aria-label');
      button.removeAttribute('title');
      button.replaceChildren(element('span', 'filters__control-label', 'Ещё фильтры'), icon('chevron-right', 'filters__more-icon'));
    }
    for (const node of hidden) node.hidden = !moreOpen;
  };
  button.addEventListener('click', () => {
    moreOpen = !moreOpen;
    sync();
    /* Раскрытие меняет ширину строки: кнопка сброса мерится сразу, не дожидаясь кадра ResizeObserver */
    fitters.get(button.closest('.filters'))?.();
  });
  sync();
  return button;
}

/* J-174: `keys` — какие фильтры показать; страница ролей показывает только сегмент и ОС (у АБМ).
   `more` — редкие фильтры за кнопкой. «С кэшбеком» — не в пилюле фильтров, а отдельным элементом после неё (редизайн) */
function renderFilters(dimensions, state, label, onFilterChange, reference, onFiltersReset, { keys = HEADER_DIMENSIONS, more = MORE_DIMENSIONS } = {}) {
  const bar = element('div', 'filters');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Фильтры среза');
  const controls = keys.map((key) => dimensions.find((candidate) => candidate.key === key)).filter(Boolean);
  if (!controls.length) return null;
  const folded = [];
  controls.forEach((dimension, index) => {
    const nodes = [...(index ? [renderDivider()] : []), filterControl(dimension, state, label, onFilterChange, reference)];
    /* Редкий фильтр без выбора — за кнопкой; с выбором — чип на виду */
    if (more.includes(dimension.key) && !state.filters?.[dimension.key]?.length && controls.length > 1) folded.push(...nodes);
    bar.append(...nodes);
  });
  if (folded.length) bar.append(renderDivider(), moreFiltersButton(folded));
  const shown = keys.filter((key) => dimensions.some((candidate) => candidate.key === key));
  if (shown.some((key) => state.filters?.[key]?.length)) {
    bar.append(resetFilters(onFiltersReset));
    fitReset(bar);
  }
  return bar;
}

/* Меняет соседей `kept`, не вынимая его: вынутый и вставленный узел теряет фокус и перезапускает CSS-анимацию */
function replaceAround(parent, kept, before, after) {
  if (kept.parentElement !== parent) {
    parent.replaceChildren(...before, kept, ...after);
    return;
  }
  for (const child of [...parent.childNodes]) if (child !== kept) child.remove();
  kept.before(...before);
  kept.after(...after);
}

const shells = new WeakMap();

/* Действия всей страницы — справа в строке заголовка: загрузка CSV (J-75, только в приложении), снежинки и тема (J-115) */
function pageActions() {
  const dataImport = dataImportControl();
  return [dataImport, snowToggle(), themeToggle()].filter(Boolean);
}

/* Десктопное приложение без листов: фильтровать нечего, в шапке только источник данных, тема и следующий шаг */
export function renderEmptyHeader(host) {
  const head = element('header', 'shell-head');
  const appUpdate = appUpdateControl();
  if (appUpdate) head.append(appUpdate);
  const notice = dataNoticeControl();
  if (notice) head.append(notice);
  const top = element('div', 'shell-head__top');
  top.append(element('div', 'shell-head__heading'), ...pageActions());
  head.append(top);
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
    comparedTo = null,
    onChannelChange,
    onPeriodChange,
    onFilterChange,
    reference,
    onCashbackChange,
    onFiltersReset,
    slim = false,
    channelOnly = false,
    pageChannel = null,
    periodOnly = false,
    month = null,
    pageTitle = null,
    homeView = false,
    titleHost = null,
    metaHost = null,
  } = context;

  let shell = shells.get(host);
  if (!shell) {
    shell = { head: element('header', 'shell-head'), ...headerRow() };
    shells.set(host, shell);
  }
  const { head, row, bar, update: updateCompact } = shell;
  const headBefore = [];
  /* Новая версия приложения — строкой над шапкой: в строке фильтров на 1280 места нет, а появляется она редко */
  const appUpdate = appUpdateControl();
  if (appUpdate) headBefore.push(appUpdate);
  /* Confluence: новые данные или нужен вход — той же строкой */
  const dataNotice = dataNoticeControl();
  if (dataNotice) headBefore.push(dataNotice);

  const barBefore = [renderChannels(channels, state, label, onChannelChange, pageChannel)];
  /* Период — тот же разрешённый период, по которому считают карточки: иначе шапка и цифры расходятся */
  /* `month` — страница дайджеста: месяц вместо периода, фильтров среза и кэшбека нет — дайджест считается по всему каналу */
  /* `channelOnly` — «Подбор инцидентов»: правила считаются на всей выгрузке канала, период и фильтры на него не действуют */
  if (!channelOnly) barBefore.push(month ? renderMonth(month) : renderPeriod(period, manifest.period, onPeriodChange));
  /* `periodOnly` — «Роли 2»: срез задаёт плитка роли, в шапке канал, период, у АБМ — ОС и «С кэшбеком» */
  if (periodOnly) {
    const platforms = platformTabs({ dimensions, filters: state.filters, onChange: (values) => onFilterChange('os', values), size: 'lg' });
    if (platforms) barBefore.push(platforms);
    barBefore.push(cashbackSwitch(state, onCashbackChange));
  } else if (month || channelOnly) {
    /* срез страница не сужает — фильтров нет */
  } else if (!slim) {
    const filters = renderFilters(dimensions, state, label, onFilterChange, reference, onFiltersReset);
    if (filters) barBefore.push(filters);
    /* Редизайн (макет 5362:3817): «С кэшбеком» — отдельным элементом после пилюли фильтров, без точки-разделителя */
    barBefore.push(cashbackSwitch(state, onCashbackChange));
  } else {
    /* J-174: на странице ролей из фильтров — сегмент и ОС (ОС — лишь у АБМ); за кнопку их не прячем */
    const osFilter = renderFilters(dimensions, state, label, onFilterChange, reference, onFiltersReset, { keys: SLIM_DIMENSIONS, more: [] });
    if (osFilter) barBefore.push(osFilter);
    /* VOC 2.1 кэшбек не исключает (D-65): переключатель ничего бы не менял */
    if (!state.vocVersion) barBefore.push(cashbackSwitch(state, onCashbackChange));
  }
  /*
    Строка заголовка — над фильтрами (просьба пользователя 10.12, на всех страницах): h1 с именем пункта меню, на
    странице роли — портрет и переключатель ролей; справа — действия страницы. Высота строки — по кнопке темы, поэтому
    фильтры под ней стоят на одной высоте на любой странице. Строка рисуется в слот `titleHost` перед закреплённой
    шапкой и уходит вверх со страницей; закреплены только фильтры
  */
  const top = element('div', 'shell-head__top');
  const heading = element('div', 'shell-head__heading');
  if (pageTitle) {
    const title = element('h1', 'shell-head__title', pageTitle.text);
    if (pageTitle.marker) {
      title.classList.add('shell-head__title--marked');
      title.prepend(pageTitle.marker);
    }
    heading.append(title);
    if (pageTitle.statusNode) heading.append(pageTitle.statusNode);
    if (pageTitle.aside) heading.append(pageTitle.aside);
  }
  top.append(heading, ...pageActions());

  /* Под фильтрами — то, что поясняет их выбор: база дельт, названный срез и почему страница роли пуста */
  const meta = element('div', 'shell-head__meta');
  /* J-65: база дельт всех карточек метрик — одной строкой под фильтрами, а не под каждой дельтой (было J-37); J-?: обе даты — «к …» читали как «на …» */
  if (!slim && !month) {
    const base = comparedTo && `Дельта в ${periodOnly ? 'плитках ролей' : 'карточках метрик'} — от ${formatDayRange(comparedTo.from, comparedTo.to)} к ${formatDayRange(period.from, period.to)}`;
    if (base) meta.append(element('span', 'shell-head__compared', bindShortWords(base)));
  }
  /* Срез — только на виде главной, где над строкой метрик есть фильтры шапки */
  const slice = homeView && !slim && !month && !channelOnly && !periodOnly
    ? sliceLine(head, dimensions, state, label, reference, onFilterChange, HEADER_DIMENSIONS)
    : null;
  if (slice) meta.append(slice);
  if (pageTitle?.notice) meta.append(pageTitle.notice);
  const metaShown = meta.childNodes.length > 0;

  /* Перерисовка шапки не выбрасывает фокус клавиатуры в начало страницы: он остаётся на фильтре, который менялся */
  const hosts = [host, titleHost, metaHost].filter(Boolean);
  const focused = hosts.some((node) => node.contains(document.activeElement)) ? document.activeElement : null;
  const focusedRole = focused?.closest?.('.role-switch') ? focused.dataset.action : null;
  const focusedNotice = Boolean(focused?.closest?.('.shell-head__role-notice'));
  if (titleHost) titleHost.replaceChildren(...headBefore, top);
  if (metaHost) {
    metaHost.replaceChildren(...(metaShown ? [meta] : []));
    metaHost.hidden = !metaShown;
  }

  const focusedDimension = focused?.dataset.dimension ?? focused?.dataset.clears;
  const focusedReset = focused?.dataset.action === 'filters-reset';
  const focusedPeriod = Boolean(focused?.closest?.('.filters--period'));
  const focusedCashback = focused?.dataset.action === 'cashback';
  bar.replaceChildren(...barBefore);
  updateCompact({
    name: pageTitle?.text ?? '',
    marker: pageTitle?.compactMarker,
    channel: withFullLabel(element('span', 'shell-head__compact-channel', state.channel), label(CHANNEL_DIMENSION, state.channel)),
    count: shownDimensions({ month, channelOnly, periodOnly, slim })
      .filter((key) => dimensions.some((dimension) => dimension.key === key) && state.filters?.[key]?.length).length,
  });
  /* Без слотов (тесты, встраивание) строка заголовка и пояснения — в самой шапке, в том же порядке */
  replaceAround(head, row, titleHost ? [] : [...headBefore, top], metaHost || !metaShown ? [] : [meta]);
  if (head.parentElement !== host) host.replaceChildren(head);
  /* После сброса кнопки нет: фокус — на первый фильтр, а не в начало страницы */
  if (focusedReset) head.querySelector('.filters:not(.filters--period) .filters__control')?.focus();
  else if (focusedPeriod) head.querySelector('.filters__control--period')?.focus();
  else if (focusedCashback) head.querySelector('[data-action="cashback"]')?.focus();
  /* Ссылки открытой роли в переключателе нет — фокус на первый портрет */
  else if (focusedRole) {
    const roleHost = titleHost ?? head;
    (roleHost.querySelector(`[data-action="${focusedRole}"]`) ?? roleHost.querySelector('.role-switch__item'))?.focus();
  }
  /* «Показать НИБ» с пояснением исчезает — фокус на выбранный канал */
  else if (focusedNotice) focusInBar(head, head.querySelector('.segmented [aria-checked="true"], .segmented [aria-selected="true"], .segmented .is-active'));
  else if (focusedDimension) {
    [...head.querySelectorAll('.filters__control')].find((control) => control.dataset.dimension === focusedDimension)?.focus();
  }
}
