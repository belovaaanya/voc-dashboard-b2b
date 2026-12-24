/* Полное состояние из запрошенного в URL (D-31), без DOM: запись в URL остаётся за main.js */

import { dashboardRows } from '../core/cashback.js';
import { VERSION_CHANNEL } from '../core/antidrivers.js';
import { MOBILE_CHANNEL, channelDimensions, platformOptions, servableFilters } from '../core/dimensions.js';
import { blockShown, pageShown } from '../core/features.js';
import { focusedRole, rowsOfRole, withRoleChoices } from '../core/role-focus.js';
import { VOC_10, VOC_21 } from '../core/voc-weighted.js';
import { normalizedDays } from './chart-selection.js';
import { periodFromState } from './controls.js';
import { normalizeDetailEvent } from './detail-event.js';
import { normalizeDriver } from './driver-pick.js';
import { isDeveloperMode } from './developer-mode.js';
import { currentRollout } from './rollouts.js';
import { COMPARE_PAGE, HOME_PAGE, LOCAL_PERIOD_BLOCKS, PAGES, ROLE_FOCUS_PAGE, ROLE_PAGES, focusInPeriod, withFilter } from './url-state.js';

/* J-40: общий период группы аналитики — выбранный день живёт в нём, период прямой речи день не продлевает */
export const SHARED_PERIOD = 'dynamics';

/* Local period из URL правится руками: вывернутый диапазон гасит только его, а не весь дашборд */
export function resolveLocalPeriods(requested, manifestPeriod, otherExports = []) {
  const periods = {};
  for (const id of LOCAL_PERIOD_BLOCKS) {
    const local = requested.local?.[id];
    if (!local) continue;
    try {
      periods[id] = periodFromState(local, null, manifestPeriod, otherExports);
    } catch {
      /* невалидный local period — блок показывает общий */
    }
  }
  return periods;
}

/* J-128: версия — разрез только АБМ; выбор версии на другом канале снимается */
function resolvedDriver(requested, channel) {
  const driver = normalizeDriver(requested.driver);
  return driver && (driver.cut !== 'app_version' || channel === VERSION_CHANNEL) ? driver : null;
}

/* Событие календаря держится, пока его канал выбран и выбранный день входит в его дни */
function resolvedDetailEvent(requested, channel, focus) {
  const detail = normalizeDetailEvent(requested.detailEvent);
  return detail && detail.channel === channel && focus && detail.days.includes(focus) ? detail : null;
}

/*
  «Роли 2»: в шапке только канал, период, ОС и «С кэшбеком», поэтому остальные фильтры среза сняты — невидимый фильтр
  сужал бы роль молча. Страница роли — роль задана ею; фильтр «Роли» там снят: роль уже выбрана.
  На других страницах выбранной роли нет
*/
function ofPage(requested) {
  const page = PAGES.includes(requested.page) && pageShown(requested.page, isDeveloperMode()) ? requested.page : HOME_PAGE;
  if (page === ROLE_FOCUS_PAGE) return { ...requested, page, filters: withFilter({}, 'os', requested.filters?.os) };
  if (Object.hasOwn(ROLE_PAGES, page)) return { ...requested, page, roleFocus: ROLE_PAGES[page], filters: withFilter(requested.filters ?? {}, 'role', []) };
  const { roleFocus: _roleFocus, ...rest } = requested;
  return { ...rest, page };
}

/* На «Роли 2» ОС выбирают только табами: значение, которого в них нет, снять было бы нечем */
function tabFilters(filters, dimensions) {
  const [platform, ...others] = filters.os ?? [];
  return !others.length && platformOptions(dimensions).includes(platform) ? { os: [platform] } : {};
}

/* «Раскатки АБМ» — раскатки фич мобильного приложения: у страницы один канал, переход на неё из НИБ переключает на АБМ */
const PAGE_CHANNELS = { features: MOBILE_CHANNEL };

/** Канал, которым страница ограничена, если он есть в выгрузке; иначе `null` — канал выбирается как обычно. */
export function pageChannel(page, channels) {
  const channel = PAGE_CHANNELS[page];
  return channel && channels.includes(channel) ? channel : null;
}

/*
  Без выбора — VOC 2.1; VOC 1.0 — только в режиме разработчика: у продакта нет переключателя, чтобы вернуться со ссылки.
  `weighted` — страница считает VOC 2.1: он определён для роли (D-65), поэтому это «Главная» и страницы ролей
*/
function withVersion({ vocVersion: asked, weighted: _derived, ...rest }) {
  if (asked === VOC_10 && blockShown('voc-toggle', isDeveloperMode())) return { ...rest, vocVersion: VOC_10 };
  return { ...rest, vocVersion: VOC_21, ...(rest.page === HOME_PAGE || ROLE_PAGES[rest.page] ? { weighted: true } : {}) };
}

const NO_ROWS = [];

/*
  Бросает на вывернутом общем периоде намеренно: каркас показывает состояние ошибки (D-41).
  `voc21` — `{ rows, fallbackPeriod, manifestPeriod }` выгрузки VOC 2.1: страница с VOC 2.1 берёт оценки и границы дат
  только из неё; `null` — не загружена, оценок нет
*/
export function resolveState(asked, { voc21 = null, reference, channels, ...plain }) {
  /* J-151: страница — из URL; без неё, с неизвестной и «в разработке» вне режима разработчика — «Главная» (`HOME_PAGE`) */
  const requested = withVersion(ofPage(asked));
  const { rows, fallbackPeriod, manifestPeriod } = requested.weighted ? voc21 ?? { ...plain, rows: NO_ROWS } : plain;
  const bothExports = voc21 ? [plain.manifestPeriod, voc21.manifestPeriod] : [];
  const period = periodFromState(requested, fallbackPeriod, manifestPeriod, bothExports);
  const localPeriods = resolveLocalPeriods(requested, manifestPeriod, bothExports);
  const focusPeriods = localPeriods[SHARED_PERIOD] ? [localPeriods[SHARED_PERIOD]] : [];
  const channel = pageChannel(requested.page, channels)
    ?? (requested.channel && channels.includes(requested.channel) ? requested.channel : channels[0] ?? null);
  /* Сверка версий — по одним оценкам: VOC 2.1 кэшбек не исключает, поэтому и VOC 1.0 здесь с ним */
  const allRoles = requested.page === COMPARE_PAGE ? rows : dashboardRows(rows, requested, reference);
  const exported = channelDimensions(allRoles, channel, reference);
  const dimensions = requested.page === 'rollout' ? withRoleChoices(exported) : exported;
  const roleFocus = requested.page === ROLE_FOCUS_PAGE ? focusedRole(requested.roleFocus) : requested.roleFocus ?? null;
  const eligible = roleFocus ? rowsOfRole(allRoles, channel, roleFocus) : allRoles;
  /* J-21/J-26: ФО и дирекция скрыты в панели, прежние global filters снимаются. Продукт убран из шапки (дублирует
     триггеры): старая ссылка с `product` открывается без ошибки и не сужает срез молча — параметр снимается */
  const { domain: removedDomain, cp: removedDirection, product: removedProduct, ...requestedFilters } = requested.filters ?? {};
  const filters = servableFilters(requestedFilters, dimensions);
  const state = {
    ...requested,
    filters: requested.page === ROLE_FOCUS_PAGE ? tabFilters(filters, dimensions) : filters,
    channel,
    ...(roleFocus ? { roleFocus } : {}),
    preset: period.preset,
    from: period.from,
    to: period.to,
    focus: focusInPeriod(requested.focus, period, ...focusPeriods),
    ...(requested.days ? { days: normalizedDays(requested.days).filter((day) => focusInPeriod(day, period, ...focusPeriods)) } : {}),
    local: Object.fromEntries(Object.entries(localPeriods).map(([id, { preset, from, to }]) => [id, { preset, from, to }])),
  };
  /* Показанная раскатка всегда названа в состоянии: после удаления списка блоки страницы видят другой id */
  if (state.page === 'rollout') state.rollout = currentRollout(requested.rollout)?.id ?? requested.rollout;
  const driver = resolvedDriver(requested, channel);
  if (driver) state.driver = driver;
  else delete state.driver;
  if (Object.hasOwn(requested, 'detailEvent')) state.detailEvent = resolvedDetailEvent(requested, channel, state.focus);
  return { state, period, localPeriods, eligible, allRoles, dimensions, exportRows: rows, exportPeriod: manifestPeriod };
}
