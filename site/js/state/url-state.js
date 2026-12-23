/*
  Состояние дашборда живёт в query-параметрах и читается оттуда при загрузке —
  URL единственный источник состояния (D-31).
*/

import { normalizedDays } from './chart-selection.js';
import { DIMENSIONS } from '../core/dimensions.js';
import { normalizeDetailEvent } from './detail-event.js';
import { normalizeDriver } from './driver-pick.js';
import { PRESETS } from '../core/period.js';
import { isIsoDate } from '../core/dates.js';
import { rulesFromText, rulesToText } from '../core/incident-rules.js';
import { VOC_10 } from '../core/voc-weighted.js';
import { isStep } from './group-step.js';

const PARAM_CHANNEL = 'channel';
const PARAM_PRESET = 'preset';
const PARAM_FROM = 'from';
const PARAM_TO = 'to';
const PARAM_FOCUS = 'focus';

/*
  Блоки со своим периодом: параметры `<блок>-preset`, `<блок>-from`, `<блок>-to` рядом с общим периодом.
  J-40: период `dynamics` — общий для блока аналитики (график, календарь, антидрайверы); свой период
  антидрайверов снят, старые параметры `antidrivers-*` игнорируются.
  Своего периода таблицы прямой речи (был `verbatim`, J-105) нет с недели 16–22.11: она живёт по периоду шапки;
  старые параметры `verbatim-*` игнорируются, иначе тихо перебивали бы период шапки.
  J-?: у «Топ проблем» свой период `problems` и свой шаг `problems-step` — контролы в шапке карточки, а не группы
*/
export const LOCAL_PERIOD_BLOCKS = ['dynamics', 'problems'];

/*
  Страницы ролей — вид главной по оценкам одной роли, роль задана страницей (docs/blocks-role-focus.md#страницы-ролей).
  Порядок — порядок пунктов меню
*/
export const ROLE_PAGES = {
  'role-owner': 'Предприниматель',
  'role-accountant': 'Бухгалтер',
  'role-finexpert': 'Фин.эксперт',
  'role-boss': 'Альфа-Босс',
};
/* Сверка VOC 1.0 и VOC 2.1 — только режим разработчика (docs/blocks-voc-compare.md) */
export const COMPARE_PAGE = 'voc-compare';
/* J-151: страницы дашборда — пункты меню */
export const PAGES = ['roles', ...Object.keys(ROLE_PAGES), 'voc', 'analyst', 'roles2', 'rollout', 'features', 'digest', 'incidents', COMPARE_PAGE];
/* Вид главной: блоки метрик, динамики и проблем; на нём стоят «Для аналитика», «Роли 2» и страницы ролей */
export const DEFAULT_PAGE = 'voc';
/* «Главная» продактов — страница ролей канала; адрес без `page` открывает её */
export const HOME_PAGE = 'roles';
export const rolePageOf = (role) => Object.keys(ROLE_PAGES).find((page) => ROLE_PAGES[page] === role) ?? null;
/*
  «Для аналитика» — та же главная с теми же фильтрами и срезом, но блоки показывают продвинутые режимы и колонки.
  Режим живёт в URL (`page=analyst`): ссылка на срез и ссылка пункта меню его сохраняют. Блок проверяет
  `context.analyst`; что прятать на главной, решает он сам
*/
export const ANALYST_PAGE = 'analyst';
/* «Роли 2» — вид главной по оценкам одной роли: плитки ролей вместо карточек метрик (docs/blocks-role-focus.md) */
export const ROLE_FOCUS_PAGE = 'roles2';
/** Какой вид страницы показывать: у «Для аналитика», «Роли 2» и страниц ролей он общий с главной. */
export const viewOf = (page) => (page === ANALYST_PAGE || page === ROLE_FOCUS_PAGE || Object.hasOwn(ROLE_PAGES, page) ? DEFAULT_PAGE : page);
/*
  Отдельной страницы «Обратная связь» нет с недели 16–22.11: таблица прямой речи — внизу «Для аналитика».
  Старая ссылка `page=feedback` (или `page=verbatim`) и ссылка с прежним периодом таблицы `verbatim-*` открывают
  «Для аналитика»; к таблице её прокручивает main.js (`opensTable`)
*/
const LEGACY_TABLE_PAGES = new Set(['feedback', 'verbatim']);
/** Старая ссылка вела на таблицу прямой речи: открыть «Для аналитика» и прокрутить к таблице. */
export function opensTable(search) {
  const params = new URLSearchParams(search);
  return LEGACY_TABLE_PAGES.has(params.get('page')) || [...params.keys()].some((key) => key.startsWith('verbatim-'));
}
/* Случайный id списка раскатки; сам список — в хранилище окна (state/rollouts.js), в ссылку не попадает */
const ROLLOUT_ID = /^[\da-f]{8}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const VALID_PRESETS = new Set([...PRESETS, 'custom']);

function readDate(params, name) {
  const value = params.get(name);
  return isIsoDate(value) ? value : null;
}

export function readState(search = window.location.search) {
  const params = new URLSearchParams(search);
  const preset = params.get(PARAM_PRESET);
  const filters = {};
  for (const dimension of DIMENSIONS) {
    const raw = params.get(dimension.key);
    const values = raw ? raw.split(',').map((v) => v.trim()).filter(Boolean) : [];
    if (values.length) filters[dimension.key] = values;
  }
  const local = {};
  const rules = rulesFromText(params.get('rules'));
  const detailEvent = normalizeDetailEvent({
    channel: params.get('detail-channel'), dimension: params.get('detail-dimension'), key: params.get('detail-key'),
    kind: params.get('detail-kind'), id: params.get('detail-id'),
    days: (params.get('detail-days') ?? '').split(','),
  });
  /* J-128: выбранный антидрайвер — строка или ячейка карты */
  const driver = normalizeDriver({
    cut: params.get('driver-cut'), key: params.get('driver-key'),
    from: params.get('driver-from'), to: params.get('driver-to'),
  });
  for (const id of LOCAL_PERIOD_BLOCKS) {
    const localPreset = params.get(`${id}-${PARAM_PRESET}`);
    const from = readDate(params, `${id}-${PARAM_FROM}`);
    const to = readDate(params, `${id}-${PARAM_TO}`);
    if (from && to) local[id] = { preset: VALID_PRESETS.has(localPreset) ? localPreset : null, from, to };
  }
  return {
    channel: params.get(PARAM_CHANNEL) || null,
    preset: VALID_PRESETS.has(preset) ? preset : null,
    from: readDate(params, PARAM_FROM),
    to: readDate(params, PARAM_TO),
    focus: readDate(params, PARAM_FOCUS),
    ...(params.get('cashback') === '0' ? { includeCashback: false } : {}),
    ...(params.get('voc') === VOC_10 ? { vocVersion: VOC_10 } : {}),
    ...(detailEvent ? { detailEvent } : {}),
    ...(driver ? { driver } : {}),
    ...(params.has('days') ? { days: normalizedDays(params.get('days').split(',')) } : {}),
    /* J-?: шаг карточки «Динамика, события и антидрайверы»; у «Топ проблем» — свой; неизвестный — автоматический */
    ...(isStep(params.get('step')) ? { step: params.get('step') } : {}),
    ...(isStep(params.get('problems-step')) ? { problemsStep: params.get('problems-step') } : {}),
    /* J-151: страница и месяц дайджеста; тема «Детализации» ушла вместе с карточкой */
    page: PAGES.includes(params.get('page')) ? params.get('page') : opensTable(search) ? ANALYST_PAGE : HOME_PAGE,
    ...(MONTH.test(params.get('month') ?? '') ? { month: params.get('month') } : {}),
    ...(params.get('role-focus') ? { roleFocus: params.get('role-focus') } : {}),
    ...(rules ? { rules } : {}),
    ...(ROLLOUT_ID.test(params.get('rollout') ?? '') ? { rollout: params.get('rollout') } : {}),
    filters,
    local,
  };
}

export function toSearch(state) {
  const params = new URLSearchParams();
  if (state.page && state.page !== HOME_PAGE && PAGES.includes(state.page)) params.set('page', state.page);
  if (state.channel) params.set(PARAM_CHANNEL, state.channel);
  if (state.month && MONTH.test(state.month)) params.set('month', state.month);
  /* У страницы роли роль задана самой страницей */
  if (state.roleFocus && state.page === ROLE_FOCUS_PAGE) params.set('role-focus', state.roleFocus);
  const rules = rulesToText(state.rules);
  if (rules) params.set('rules', rules);
  if (ROLLOUT_ID.test(state.rollout ?? '')) params.set('rollout', state.rollout);
  if (VALID_PRESETS.has(state.preset)) params.set(PARAM_PRESET, state.preset);
  if (state.from) params.set(PARAM_FROM, state.from);
  if (state.to) params.set(PARAM_TO, state.to);
  if (state.focus) params.set(PARAM_FOCUS, state.focus);
  if (state.includeCashback === false) params.set('cashback', '0');
  if (state.vocVersion === VOC_10) params.set('voc', VOC_10);
  const detailEvent = normalizeDetailEvent(state.detailEvent);
  if (detailEvent) {
    params.set('detail-channel', detailEvent.channel);
    params.set('detail-dimension', detailEvent.dimension);
    params.set('detail-key', detailEvent.key);
    params.set('detail-days', detailEvent.days.join(','));
    if (detailEvent.kind) params.set('detail-kind', detailEvent.kind);
    if (detailEvent.id) params.set('detail-id', detailEvent.id);
  }
  const driver = normalizeDriver(state.driver);
  if (driver) {
    params.set('driver-cut', driver.cut);
    params.set('driver-key', driver.key);
    if (driver.from) {
      params.set('driver-from', driver.from);
      params.set('driver-to', driver.to);
    }
  }
  const days = normalizedDays(state.days);
  if (days.length) params.set('days', days.join(','));
  if (isStep(state.step)) params.set('step', state.step);
  if (isStep(state.problemsStep)) params.set('problems-step', state.problemsStep);
  for (const id of LOCAL_PERIOD_BLOCKS) {
    const local = state.local?.[id];
    if (!local?.from || !local?.to) continue;
    if (VALID_PRESETS.has(local.preset)) params.set(`${id}-${PARAM_PRESET}`, local.preset);
    params.set(`${id}-${PARAM_FROM}`, local.from);
    params.set(`${id}-${PARAM_TO}`, local.to);
  }
  for (const dimension of DIMENSIONS) {
    const values = state.filters?.[dimension.key];
    if (values?.length) params.set(dimension.key, values.join(','));
  }
  const query = params.toString();
  return query ? `?${query}` : window.location.pathname;
}

export function writeState(state) {
  window.history.pushState(null, '', toSearch(state));
}

/*
  Достроенное по умолчанию состояние дописывается в URL без новой записи в
  истории: иначе пересланная ссылка без ?channel покажет получателю его первый
  канал, а не срез отправителя (D-31)
*/
export function syncState(state) {
  window.history.replaceState(null, '', toSearch(state));
}

export function onStateChange(handler) {
  window.addEventListener('popstate', () => handler(readState()));
}

/*
  Точечная замена одного измерения: блок, который ставит свой фильтр, не должен
  знать про остальные и уж тем более их пересобирать. Пустой список убирает
  параметр целиком — иначе в URL остаётся `segment=` без значения.
*/
export function withFilter(filters, dimension, values) {
  const next = { ...filters };
  if (values?.length) next[dimension] = values;
  else delete next[dimension];
  return next;
}

/* Дату выбирают и на графике со своим периодом: она валидна внутри любого из показанных периодов */
export function focusInPeriod(focus, ...periods) {
  return focus && periods.some((period) => focus >= period.from && focus <= period.to) ? focus : null;
}
