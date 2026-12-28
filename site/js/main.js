/*
  Сборка каркаса и реестр блоков.

  Блок — модуль `blocks/<id>.js` с функцией `render(block, context)`. Реестр
  ниже — единственное место, где блок объявляется, и все блоки получают **один
  и тот же** объект контекста: разойтись в том, что считает срез, они не могут
  по построению. Контракт контекста — docs/ui-shell.md.

  Добавить блок = новый файл и одна строка в BLOCKS. Строки без `render` —
  места следующих слайсов.
*/

import { EMPTY, ERROR, LOADING, NO_DATA, READY, createBlock } from './shell/block.js';
import { renderVocChannel } from './blocks/voc-channel.js';
import { renderDynamics } from './blocks/dynamics.js';
import { renderAntidrivers } from './blocks/antidrivers.js';
import { renderInsights } from './blocks/insights.js';
import { calendarReady, prepareCalendar } from './state/event-analysis.js';
import { renderDistribution } from './blocks/distribution.js';
import { conclusionPlaceholder, conclusionReady, prepareConclusion, detachConclusion, renderConclusion } from './blocks/conclusion.js';
import { renderVerbatimCards } from './blocks/verbatim-cards.js';
import { renderVerbatimTable } from './blocks/verbatim-table.js';
import { renderCallStats } from './blocks/call-stats.js';
import { digestMonthControl, digestSegment, renderDigestDko, renderDigestStability, renderDigestSummary, renderDigestProducts, renderOtherRoles, renderRoles, digestRole, rolesReady } from './blocks/digest.js';
import { renderRollout, renderRolloutCompare, renderRolloutCuts, renderRolloutDynamics } from './blocks/rollout.js';
import { roleTile } from './blocks/role-tiles.js';
import { vocSegment } from './blocks/voc-segment.js';
import { renderPlanDays } from './blocks/plan-days.js';
import { renderEmotions } from './blocks/emotions.js';
import { incidentRule, renderIncidentRules } from './blocks/incident-rules.js';
import { renderRatingPath } from './blocks/rating-path.js';
import { renderTriggerDrift } from './blocks/trigger-drift.js';
import { renderFeatureRollouts } from './blocks/feature-rollouts.js';
import { renderCompareCategories, renderCompareRoles, renderCompareTriggers } from './blocks/voc-compare.js';
import { channelsOf, metricSegments } from './core/dimensions.js';
import { renderEmptyHeader, renderHeader } from './shell/header.js';
import { SECTIONS, renderSideNav, statusTag } from './shell/side-nav.js';
import { syncSnow } from './shell/snow.js';
import { lastRatingDates, localToday } from './core/freshness.js';
import { tag } from './components/tag.js';
import { FAILED_EXPORT, NO_EXPORT, VOC_21, weightedMeasure } from './core/voc-weighted.js';
import { bindShortWords } from './core/format.js';
import { element } from './ui/dom.js';
import { BETA, blockShown, blockStatus, pageStatus } from './core/features.js';
import { isDeveloperMode, setDeveloperAllowed } from './state/developer-mode.js';
import { alignHeaderAmbient } from './shell/header-ambient.js';
import { compactHeader } from './shell/header-compact.js';
import { sideToggle } from './components/side-toggle.js';
import { titleTooltips } from './components/hover-tooltip.js';
import { statusPanel } from './components/status-panel.js';
import { roleAvatar } from './components/role-avatar.js';
import { pointerGlow } from './components/pointer-glow.js';
import { mountFeedback } from './shell/feedback.js';
import { createLabels } from './core/labels.js';
import { SOURCE_EMPTY, loadPins, loadVerbatim as loadVerbatimFile, startLoading } from './io/loader.js';
import { developerAllowed } from './io/desktop.js';
import { defaultPeriod, metricsBase } from './core/period.js';
import { createSelector } from './state/selection.js';
import { holdPageHeight as holdPage, releasePageHeight as releasePage } from './ui/page-height.js';
import { sameInputs, staleInputs, watchInputs } from './shell/inputs.js';
import { ROLE_SLOTS } from './core/digest.js';
import { roleSwitch } from './shell/role-switch.js';
import { DECLINE_RULE, DROP_RULE, PLAN_RULE, SERIES_RULE } from './core/incident-rules.js';
import { groupStep, isAutoStep } from './state/group-step.js';
import { ANALYST_PAGE, COMPARE_PAGE, DEFAULT_PAGE, LOCAL_PERIOD_BLOCKS, ROLE_FOCUS_PAGE, ROLE_PAGES, onStateChange, opensTable, readState, syncState, toSearch, viewOf, withFilter, writeState } from './state/url-state.js';
import { SHARED_PERIOD, pageChannel, resolveState } from './state/resolve-state.js';
import { validateVerbatim } from './core/verbatim.js';
import { validatePins } from './core/rollout.js';

const NEXT_SLICE = 'Блок появится в следующем слайсе — здесь только каркас.';

const BLOCKS = [
  { id: 'voc-channel', title: 'VOC канала', host: 'metrics', modifier: 'card--metric card--metric-big', compact: true, render: renderVocChannel },
  { id: 'voc-segment-1', title: 'VOC сегмента', host: 'metrics', modifier: 'card--metric card--metric-segment card--plan-glow', compact: true, render: vocSegment(0) },
  { id: 'voc-segment-2', title: 'VOC сегмента', host: 'metrics', modifier: 'card--metric card--metric-segment card--plan-glow', compact: true, render: vocSegment(1) },
  { id: 'voc-segment-3', title: 'VOC сегмента', host: 'metrics', modifier: 'card--metric card--metric-segment card--plan-glow', compact: true, render: vocSegment(2) },
  { id: 'plan-days', title: 'Дни относительно плана', host: 'metrics', modifier: 'card--metric card--metric-plan-days', compact: true, render: renderPlanDays },
  { id: 'distribution', title: 'Распределение оценок', host: 'metrics', modifier: 'card--distribution', render: renderDistribution },
  { id: 'summary', title: 'Главный вывод', host: 'metrics', modifier: 'card--summary pointer-lean-host', render: renderConclusion, ready: conclusionReady, prepare: prepareConclusion, placeholder: conclusionPlaceholder, detach: detachConclusion },
  { id: 'dynamics', title: 'Динамика VOC', host: 'main', modifier: 'card--dynamics card--fill card--wide-head', render: renderDynamics },
  { id: 'antidrivers', title: 'Ключевые срезы', host: 'drivers', modifier: 'card--antidrivers', render: renderAntidrivers, heavy: true },
  { id: 'verbatim-cards', title: 'Топ проблем', host: 'problems', modifier: 'card--verbatim', heavy: true, render: renderVerbatimCards, verbatim: true },
  { id: 'insights', title: 'Календарь событий', host: 'rail-main', modifier: 'card--insights card--fill', render: renderInsights, ready: calendarReady, prepare: prepareCalendar },
  /* «Для аналитика»: сфера и портрет — сразу под группой, ниже — блоки обратной связи, «Топ проблем» и таблица */
  { id: 'rating-path', title: 'Путь до оценки', host: 'analyst-top', modifier: 'card--rating-path', render: renderRatingPath, page: ANALYST_PAGE },
  /* Сдвиг триггеров за квартал: история канала до конца периода с фильтрами шапки */
  { id: 'trigger-drift', title: 'Сдвиг триггеров за квартал', host: 'analyst-top', modifier: 'card--trigger-drift', render: renderTriggerDrift, page: ANALYST_PAGE, heavy: true },
  /* J-151: таблица прямой речи — на странице «Обратная связь» */
  /* Неделя 16–22.11: таблица прямой речи — внизу «Для аналитика», только в этом режиме; на главной её нет (цитаты — в «Топ проблем») */
  /* Неделя 16–22.11: статистика обзвона по месяцам — над таблицей прямой речи, только «Для аналитика» */
  { id: 'call-stats', title: 'Статистика обзвона', host: 'analyst-top', modifier: 'card--call-stats', page: ANALYST_PAGE, render: renderCallStats, verbatim: true },
  /* J-348: эмоции — таблица и лента отзывов, только «Для аналитика», над таблицей прямой речи */
  { id: 'emotions', title: 'Эмоции', host: 'analyst-top', modifier: 'card--emotions', page: ANALYST_PAGE, render: renderEmotions, verbatim: true },
  { id: 'verbatim-table', title: 'Прямая речь: детализация', host: 'full', modifier: 'card--verbatim-table', page: ANALYST_PAGE, render: renderVerbatimTable, verbatim: true },
  /* Сравнение выборок: список пинов, сравнение групп, динамика и «Где разница»; период и фильтры — шапки */
  { id: 'rollout', title: 'Сравнение выборок', host: 'rollout', modifier: 'card--rollout card--page-head card--bare', render: renderRollout, page: 'rollout' },
  { id: 'rollout-compare', title: 'В раскатке и вне её', host: 'rollout', modifier: 'card--rollout-compare', render: renderRolloutCompare, page: 'rollout' },
  { id: 'rollout-dynamics', title: 'Динамика VOC', host: 'rollout', modifier: 'card--rollout-dynamics', render: renderRolloutDynamics, page: 'rollout' },
  { id: 'rollout-cuts', title: 'Где разница', host: 'rollout', modifier: 'card--rollout-cuts', render: renderRolloutCuts, page: 'rollout' },
  /* J-151: VOC-дайджест — месяц канала по макету */
  { id: 'digest-summary', title: 'VOC-дайджест', host: 'digest-top', modifier: 'card--digest-summary card--page-head card--bare', render: renderDigestSummary, page: 'digest' },
  { id: 'digest-segment-1', title: 'Сегмент', host: 'digest-segments', modifier: 'card--digest-segment', render: digestSegment(0), page: 'digest' },
  { id: 'digest-segment-2', title: 'Сегмент', host: 'digest-segments', modifier: 'card--digest-segment', render: digestSegment(1), page: 'digest' },
  { id: 'digest-segment-3', title: 'Сегмент', host: 'digest-segments', modifier: 'card--digest-segment', render: digestSegment(2), page: 'digest' },
  { id: 'digest-dko', title: 'Категории негатива: антидрайверы', host: 'digest-dko', modifier: 'card--digest-dko', render: renderDigestDko, page: 'digest' },
  { id: 'digest-products', title: 'Продукты: драйверы и антидрайверы', host: 'digest-side', modifier: 'card--digest-products', render: renderDigestProducts, page: 'digest' },
  { id: 'digest-stability', title: 'Категории негатива: стабильность', host: 'digest-side', modifier: 'card--digest-stability', render: renderDigestStability, page: 'digest' },
  { id: 'roles', title: 'VOC ролей', host: 'roles', modifier: 'card--roles card--page-head card--head-end card--bare', render: renderRoles, ready: rolesReady, page: 'roles' },
  /* J-197: плитка на роль, сетка 2×2 — по слоту на каждую из ROLE_SLOTS ролей */
  ...Array.from({ length: ROLE_SLOTS }, (_, index) => ({ id: `role-${index + 1}`, title: 'Роль', host: 'roles', modifier: 'card--role card--avatar-head card--plan-glow pointer-lean-host pointer-lean-host--corner', render: digestRole(index), ready: rolesReady, page: 'roles' })),
  /* Оценки ролей вне четырёх плиток — тихой строкой внизу страницы ролей */
  { id: 'roles-other', title: 'Другие роли', host: 'roles', modifier: 'card--roles-other card--bare', render: renderOtherRoles, ready: rolesReady, page: 'roles' },
  /* «Роли 2»: плитки ролей над блоками главной, блоки считаются по выбранной роли */
  ...Array.from({ length: ROLE_SLOTS }, (_, index) => ({ id: `role-tile-${index + 1}`, title: 'Роль', host: 'role-tiles', modifier: 'card--metric card--role-tile card--avatar-head', compact: true, render: roleTile(index), page: ROLE_FOCUS_PAGE })),
  /* «Подбор инцидентов»: пороги правил ползунками на всей выгрузке канала */
  { id: 'incident-rules', title: 'Подбор инцидентов', host: 'incidents', modifier: 'card--incident-rules card--page-head card--bare', render: renderIncidentRules, page: 'incidents' },
  { id: 'incident-plan', title: 'Ниже плана', host: 'incidents', modifier: 'card--incident-rule', render: incidentRule(PLAN_RULE), page: 'incidents' },
  { id: 'incident-series', title: 'Ниже плана несколько дней подряд', host: 'incidents', modifier: 'card--incident-rule', render: incidentRule(SERIES_RULE), page: 'incidents' },
  { id: 'incident-drop', title: 'Снижение к своему уровню', host: 'incidents', modifier: 'card--incident-rule', render: incidentRule(DROP_RULE), page: 'incidents' },
  { id: 'incident-decline', title: 'Затяжное снижение', host: 'incidents', modifier: 'card--incident-rule', render: incidentRule(DECLINE_RULE), page: 'incidents' },
  { id: 'feature-rollouts', title: 'Раскатки фич по версиям', host: 'features', modifier: 'card--feature-rollouts', render: renderFeatureRollouts, page: 'features' },
  /* «VOC 1.0 и 2.1»: сверка версий слева направо — каналы и роли, триггеры, категории негатива */
  { id: 'compare-roles', title: 'Каналы и роли', host: 'voc-compare', modifier: 'card--compare-roles', render: renderCompareRoles, page: COMPARE_PAGE, heavy: true },
  { id: 'compare-triggers', title: 'Триггеры', host: 'voc-compare', modifier: 'card--compare-triggers', render: renderCompareTriggers, page: COMPARE_PAGE, heavy: true },
  { id: 'compare-categories', title: 'Категории негатива', host: 'voc-compare', modifier: 'card--compare-categories', render: renderCompareCategories, page: COMPARE_PAGE, heavy: true },
];
/*
  J-?: видимый заголовок главной — «Для продакта», в паре с «Для аналитика»: «Главная» на главной ничего не различала.
  Пункт меню «Главная» и маршрут прежние; заголовок вкладки браузера — по заголовку страницы
*/
const PRODUCT_TITLE = 'Для продакта';
const BASE_DOCUMENT_TITLE = 'Дашборд VOC для PO B2B';
function pageTitleOf(page) {
  const text = page === DEFAULT_PAGE ? PRODUCT_TITLE : ROLE_PAGES[page] ?? SECTIONS.find(({ id }) => id === page)?.label ?? PRODUCT_TITLE;
  if (typeof document !== 'undefined') document.title = `${text} · ${BASE_DOCUMENT_TITLE}`;
  return text;
}

/* J-151: страница блока; без поля — «Главная» */
/* Блок с `page: ANALYST_PAGE` — только в режиме «Для аналитика» (вид главной); остальные — на своей странице */
/* J-?: блок «в разработке» вне режима разработчика не показывается нигде (core/features.js) */
/* «Роли 2» берёт с главной группу аналитики и «Топ проблем», остальное — свои плитки */
const ROLE_FOCUS_BLOCKS = new Set(['dynamics', 'insights', 'antidrivers', 'verbatim-cards']);
const ROLE_PAGE_HIDDEN = new Set(['voc-segment-1', 'voc-segment-2', 'voc-segment-3', 'distribution']);
const shownOn = (spec, page) => blockShown(spec.id, isDeveloperMode())
  && !(ROLE_PAGES[page] && ROLE_PAGE_HIDDEN.has(spec.id))
  && (page === ROLE_FOCUS_PAGE ? spec.page === page || ROLE_FOCUS_BLOCKS.has(spec.id)
    : spec.page === ROLE_FOCUS_PAGE ? false
    : spec.page === ANALYST_PAGE ? page === ANALYST_PAGE : (spec.page ?? DEFAULT_PAGE) === viewOf(page));

/*
  J-?: статус карточек. Вне режима разработчика карточка блока «в разработке» скрыта целиком; в режиме — метка
  «В разработке» у такого блока. Статус страницы — у её h1 в шапке (`pageStatusTag`). Метку «Бета» видят все
*/
function applyFeatureStatus(blocks) {
  const developer = isDeveloperMode();
  for (const spec of BLOCKS) {
    const block = blocks.get(spec.id);
    block.element.hidden = !blockShown(spec.id, developer);
    const status = blockStatus(spec.id);
    block.setStatusLabel(status === BETA || developer ? statusTag(status) : null);
  }
}

function pageStatusTag(page) {
  const status = pageStatus(page);
  return status === BETA || isDeveloperMode() ? statusTag(status) : null;
}
/*
  `heavy`: расчёт дольше кадра — в кадре действия стоит прежнее содержимое, блок рисуется следом; на кадрах жеста таймлайна —
  по отпусканию. `ready` — то же, пока расчёта нет в кэше (docs/ui-shell.md#скорость)
*/
const waits = (spec, context, acting) => (spec.heavy && !acting) || (spec.ready && !spec.ready(context));
/* Оценки канала; кэш по массиву: от выгрузки — для дайджеста (и без поправки кэшбека), от `allRoles` — для базы дельт шапки */
const channelRowsCache = new WeakMap();
function channelRowsOf(rows, channel) {
  const saved = channelRowsCache.get(rows);
  if (saved?.channel === channel) return saved.rows;
  const picked = rows.filter((row) => row.channel === channel);
  channelRowsCache.set(rows, { channel, rows: picked });
  return picked;
}

/*
  J-40: группа аналитики, строка-заголовок над двумя карточками (J-?; J-357 разрезал на три): «Динамика, события и
  антидрайверы» и «Топ проблем» с лентой. J-?: у каждой карточки свои период и шаг — в её шапке, а не в строке группы:
  период `dynamics` и `step` — графика, календаря и антидрайверов (выбор — в шапке «Динамики VOC»), `problems` и
  `problems-step` — «Топ проблем».
  J-128: выбор антидрайвера сужает «Топ проблем»; день графика — нет (J-49)
*/
const ANALYSIS_TITLE = 'Динамика и проблемы';
/* На «Для аналитика» «Топ проблем» уходит вниз к таблице — в группе остаются график, события и антидрайверы */
const ANALYST_ANALYSIS_TITLE = 'Динамика, события и ключевые срезы';
const ANALYSIS_BLOCKS = ['dynamics', 'insights', 'antidrivers'];
const PROBLEMS_PERIOD = 'problems';
/* Колонки внутри группы: заголовок блока там — h3 под заголовком группы; «Топ проблем» вне группы — `placeProblems` */
const GROUPED_HOSTS = ['main', 'rail-main', 'drivers', 'problems'];

const TEXT_BLOCKS = BLOCKS.filter((spec) => spec.verbatim);
/* Считают по среднему всех оценок — влияние, урон, снижения: формулы с весами у них нет, поэтому в VOC 2.1 подписаны */
const PLAIN_VOC_BLOCKS = new Set(['summary', 'insights', 'antidrivers', 'verbatim-cards']);
function plainVocTag() {
  const node = tag('Без весов', 'neutral');
  node.title = 'Средняя оценка выгрузки VOC 2.1 без весов по срабатываниям: такого расчёта для этого блока нет';
  return node;
}

const PIN_BLOCKS = BLOCKS.filter((spec) => spec.page === 'rollout');

/* Скелет своей композиции держит высоту колонки; без своего — общий */
function showPlaceholder(spec, block) {
  if (spec.placeholder) {
    spec.placeholder(block);
    return;
  }
  block.setHead();
  block.setState(LOADING);
}

/* rAF срабатывает до кадра, таймер из него — уже после отрисовки; в скрытой вкладке rAF стоит, кадра нет */
function afterPaint(callback) {
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  if (typeof requestAnimationFrame === 'function' && !hidden) requestAnimationFrame(() => setTimeout(callback, 0));
  else setTimeout(callback, 0);
}

/* Шапка закреплена: прокрутка к фокусу оставляет цель под ней, если не отступить на её высоту */
function keepScrollClearOfHeader(header) {
  const sync = () => document.documentElement.style.setProperty('--header-height', `${header.offsetHeight}px`);
  new ResizeObserver(sync).observe(header);
}

/*
  J-136: календарь событий справа можно скрыть, чтобы график шёл во всю ширину карточки; кнопка — в
  строке графика, выбор живёт до закрытия страницы. Графики сами перерисовываются по новой ширине (ResizeObserver)
*/
let eventsHidden = false;
/* J-148: кнопка календаря — та же, что у ленты отзывов: круг в правом верхнем углу строки группы, свёрнутый календарь — полоса «События» */
function eventsToggle(row) {
  return sideToggle({
    label: 'События',
    controls: 'rail-main',
    host: row,
    panel: row.querySelector('#rail-main'),
    hostClass: 'group-row--no-rail',
    isHidden: () => eventsHidden,
    onToggle: () => {
      eventsHidden = !eventsHidden;
    },
  });
}

function groupFromSlot(spec) {
  const group = createBlock(spec);
  const slot = document.getElementById(spec.id);
  group.element.querySelector('.card__body').append(...slot.children);
  slot.replaceWith(group.element);
  return group;
}


const HOST_IDS = ['page-title', 'header', 'page-meta', 'metrics', 'main', 'rail-main', 'drivers', 'problems', 'analyst-top', 'full',
  'digest-top', 'digest-segments', 'digest-dko', 'digest-side', 'roles', 'role-tiles', 'incidents', 'rollout', 'features', 'voc-compare'];

function pageHosts() {
  const hosts = Object.fromEntries(HOST_IDS.map((id) => [id, document.getElementById(id)]));
  hosts.nav = document.getElementById('side-nav');
  return hosts;
}

/* Карточки групп и блоков в скелете; `setAll` ставит всем одно служебное состояние */
function mountCards(hosts) {
  /* J-40: строка-заголовок группы аналитики; периоды и шаги — в шапках её карточек (J-?) */
  const analysis = groupFromSlot({ id: 'analysis', title: ANALYSIS_TITLE, modifier: 'card--group card--analysis' });
  problemsInGroup = document.getElementById('problems')?.parentElement ?? null;

  const blocks = new Map();
  for (const spec of BLOCKS) {
    const block = createBlock({ ...spec, level: GROUPED_HOSTS.includes(spec.host) ? 3 : 2 });
    blocks.set(spec.id, block);
    hosts[spec.host].append(block.element);
  }

  const setAll = (state, detail) => {
    analysis.setHead();
    for (const block of blocks.values()) {
      /* Отложенный блок мог остаться без действий (`inert`) до кадра, который ошибка отменила */
      const body = block.element.querySelector('.card__body');
      if (body) body.inert = false;
      block.setHead();
      block.setState(state, detail);
    }
  };

  for (const spec of BLOCKS) showPlaceholder(spec, blocks.get(spec.id));
  return { analysis, blocks, setAll };
}

/* Приложение без листов: пустой дашборд с кнопкой «Обновить данные»; считать и фильтровать нечего */
function showEmptyApp(hosts, cards, manifest) {
  renderEmptyHeader(hosts.header);
  renderSideNav(hosts.nav, null);
  cards.setAll(NO_DATA);
  mountFeedback(document.querySelector('.page'), manifest);
}

/* Шапка тоже строится из данных, поэтому при их отсутствии несёт только диагностику */
function showLoadError(hosts, cards, error) {
  hosts.header.replaceChildren(statusPanel('shell-head__notice', { title: 'Данные не загрузились — дашборд показан без шапки' }));
  /* Шапка могла успеть нарисоваться до ошибки: без неё заголовок и база дельт вводили бы в заблуждение */
  hosts['page-title'].replaceChildren();
  hosts['page-meta'].replaceChildren();
  hosts['page-meta'].hidden = true;
  cards.setAll(ERROR, error.message);
}

/* Достроенное по умолчанию состояние дописывается в URL: пересланная ссылка обязана быть полной (D-31) */
const currentLocation = () => window.location.search || window.location.pathname;

function keepUrlComplete(state) {
  if (toSearch(state) !== currentLocation()) syncState(state);
}

/* Один контекст на отрисовку: все блоки получают одну ссылку на срез (контракт — docs/ui-shell.md) */
function sliceContext(env, { state, period, eligible, allRoles, dimensions, exportRows, exportPeriod }, { setState, verbatim, requestVerbatim, pins, requestPins }) {
  const select = createSelector({ rows: eligible, state, period, dimensions, reference: env.reference });
  const current = select();
  const context = {
    /* Режим «Для аналитика»: та же главная, блоки сами решают, что показать (docs/ui-shell.md) */
    analyst: state.page === ANALYST_PAGE,
    /* J-?: режим разработчика — блок не ссылается на скрытые блоки «в разработке» (`blockShown`) */
    developer: isDeveloperMode(),
    rows: eligible,
    /* Оценки до сужения ролью «Роли 2»; на других страницах — те же `rows` */
    allRoles,
    /* Фильтр шапки из блока — поверх текущего состояния: блок мог не перерисовываться с тех пор */
    setFilter: (dimension, values) => {
      const latest = env.latest();
      setState({ ...latest, filters: withFilter(latest.filters, dimension, values), detailEvent: null });
    },
    selectAllRoles: createSelector({ rows: allRoles, state, period, dimensions, reference: env.reference }),
    slice: current.rows,
    previousSlice: current.previous,
    state,
    period,
    previousPeriod: current.previousPeriod,
    reference: env.reference,
    /* VOC 2.1 роли страницы: `(оценки, период) → { voc, … }`; null — блок считает VOC 1.0 */
    weighted: state.weighted && state.roleFocus ? weightedMeasure({ reference: env.reference, channel: state.channel, role: state.roleFocus }) : null,
    label: env.label,
    dimensions,
    segments: env.segments,
    select,
    setState,
    /* Переход на страницу из блока (плитка роли → страница роли) — как из меню */
    navigate: (page, slice) => openPage({ ...env.latest(), ...slice }, setState, page),
    verbatim,
    requestVerbatim,
    /* Пины всех оценок (персональные данные) — только страница «Сравнение выборок»; `data: null` — в выгрузке их нет */
    pins,
    requestPins,
    channelRows: channelRowsOf(exportRows, state.channel),
    /* Оценки и границы дат выгрузки страницы: у VOC 2.1 она своя */
    exportRows,
    exportPeriod,
    /* Оценки выгрузки VOC 2.1 на любой странице — для сверки версий; null — не загружена (`failed21` — не получена) */
    rows21: env.voc21?.rows ?? null,
    failed21: env.failed21,
    exportPeriod21: env.voc21?.manifestPeriod ?? null,
    /* Аудитория и опрос (лист audience) — воронка «Конверсии опроса в оценку»; без фильтров среза, нет листа — [] */
    audience: env.reference?.audience ?? [],
    /* J-?: с какого месяца канал размечен по эмоциям («YYYY-MM» или null) — блок подписывает, если период шире */
    emotions: { labelledFrom: env.reference?.emotions?.[state.weighted ? 'labelled_from_21' : 'labelled_from']?.[state.channel] ?? null },
  };
  return context;
}

/*
  «Роли 2» снимает фильтры (`resolveState`); уход со страницы возвращает те, с которыми на неё пришли, и роль
  при новом заходе. Выбор события и антидрайвера относится к своему срезу — между видами не переносится
*/
let beforeRoleFocus = null;
let lastRoleFocus = null;
function withRoleFocusPage(state, page) {
  const entering = page === ROLE_FOCUS_PAGE;
  const selection = { days: [], focus: null, detailEvent: null, driver: null };
  if (entering === (state.page === ROLE_FOCUS_PAGE)) {
    /* Страница роли — другой срез: выбор прежней роли на нём не держится */
    const sameRows = (ROLE_PAGES[page] ?? null) === (ROLE_PAGES[state.page] ?? null);
    return sameRows ? { ...state, page } : { ...state, ...selection, page };
  }
  if (entering) {
    /* ОС и «С кэшбеком» видны на обеих страницах — выбор идёт за зрителем */
    beforeRoleFocus = { filters: state.filters };
    return { ...state, ...selection, page, roleFocus: ROLE_PAGES[state.page] ?? lastRoleFocus };
  }
  lastRoleFocus = state.roleFocus;
  return { ...state, ...selection, page, filters: withFilter(beforeRoleFocus?.filters ?? {}, 'os', state.filters.os) };
}

const manifestOf = (source, { exportPeriod }) => ({ ...source.manifest, period: exportPeriod });

/* Боковое меню и шапка страницы: их действия пишут состояние через тот же setState, что и блоки */
function renderNav(env, context) {
  const { hosts, source } = env;
  const { state, setState } = context;
  renderSideNav(hosts.nav, { manifest: manifestOf(source, context), source: source.source, dataError: source.dataError, rowsInSlice: context.slice.length,
    lastRatings: lastRatingDates(context.exportRows), today: localToday(),
    page: state.page,
    onNavigate: (page) => openPage(state, setState, page),
    vocVersion: state.vocVersion,
    onVersionChange: (vocVersion) => setState({ ...state, vocVersion, detailEvent: null }) });
}

/*
  Переход на другую страницу — из меню, переключателя ролей и плиток ролей. Другая страница читается с начала, и
  «Главная» ↔ «Для аналитика» тоже: страницы разной длины, и с длинной «Для аналитика» прежняя прокрутка оставляла на
  низу главной. Фильтры и выбор внутри страницы прокрутку не трогают
*/
function openPage(state, setState, page) {
  /* До setState: состояние меняется на месте */
  const otherPage = page !== state.page;
  setState(withRoleFocusPage(state, page));
  if (otherPage) globalThis.scrollTo?.({ top: 0 });
}

/* VOC 2.1 определён только для роли: страница по всем ролям говорит, что на ней VOC 1.0; страница роли без выгрузки — почему пуста */
function vocNotice({ state, channelRows }, failed21) {
  if (state.weighted && ROLE_PAGES[state.page] && !channelRows.length) {
    return element('span', 'shell-head__compared', bindShortWords(failed21 ? `${FAILED_EXPORT} — обновите страницу`
      : `${NO_EXPORT}: страница появится, когда загрузят выгрузку`));
  }
  if (state.vocVersion !== VOC_21 || state.weighted || state.page === 'features' || state.page === COMPARE_PAGE) return null;
  return element('span', 'shell-head__compared', bindShortWords('На этой странице VOC 1.0: VOC 2.1 считается только по ролям — на «Главной» и страницах ролей'));
}

function renderPageHeader(env, context) {
  const { hosts, source, channels, label, reference } = env;
  const { state, setState, period, dimensions } = context;
  const onChannelChange = (channel) => setState({ ...state, channel, days: [], detailEvent: null, driver: null });
  renderHeader(hosts.header, {
    /* Заголовок страницы — строкой над закреплёнными фильтрами, база дельт — под ними; обе прокручиваются со страницей */
    titleHost: hosts['page-title'],
    metaHost: hosts['page-meta'],
    /* J-168: на странице ролей фильтры и база дельт не действуют — в шапке канал, период, сегмент, ОС и «С кэшбеком» */
    slim: state.page === 'roles',
    channelOnly: state.page === 'incidents' || state.page === 'features',
    /* Сверка версий: срез — канал и период, фильтры сузили бы VOC 1.0 и не тронули бы веса VOC 2.1 */
    unfiltered: state.page === COMPARE_PAGE,
    pageChannel: pageChannel(state.page, channels),
    periodOnly: state.page === ROLE_FOCUS_PAGE,
    /* Заголовок страницы — имя пункта меню с меткой статуса страницы на каждой странице; второго заголовка у первой карточки нет */
    homeView: viewOf(state.page) === DEFAULT_PAGE,
    pageTitle: { text: pageTitleOf(state.page), statusNode: pageStatusTag(state.page),
      marker: ROLE_PAGES[state.page] ? roleAvatar(ROLE_PAGES[state.page], 'shell-head__avatar') : null,
      compactMarker: ROLE_PAGES[state.page] ? roleAvatar(ROLE_PAGES[state.page], 'shell-head__compact-avatar') : null,
      aside: ROLE_PAGES[state.page] ? roleSwitch(state.page, (page) => openPage(state, setState, page)) : null,
      notice: vocNotice(context, env.failed21) },
    /* Дайджест считается по всему каналу за календарный месяц: в шапке канал и «Месяц», без фильтров и периода */
    month: state.page === 'digest' ? digestMonthControl(context, (month) => setState({ ...state, month })) : null,
    channels,
    /* Страница роли: роль задана страницей — фильтра «Роли» в шапке нет */
    dimensions: ROLE_PAGES[state.page] ? dimensions.filter(({ key }) => key !== 'role') : dimensions,
    state,
    period,
    label,
    reference,
    manifest: manifestOf(source, context),
    source: source.source,
    dataError: source.dataError,
    rowsInSlice: context.slice.length,
    /* J-65: база дельт карточек метрик — одна строка шапки вместо подписи в каждой карточке */
    comparedTo: viewOf(state.page) === DEFAULT_PAGE ? metricsBase(context.previousPeriod, channelRowsOf(context.allRoles, state.channel)) : null,
    onChannelChange,
    /* Новый общий период снимает local period блоков: иначе блок молча остаётся на старом */
    onPeriodChange: (nextPeriod) =>
      setState({ ...state, preset: nextPeriod.preset, from: nextPeriod.from, to: nextPeriod.to, local: {}, days: [], detailEvent: null, driver: null, step: null, problemsStep: null }),
    onFilterChange: context.setFilter,
    onCashbackChange: (includeCashback) => setState({ ...state, includeCashback, detailEvent: null }),
    onFiltersReset: () => setState({ ...state, filters: {}, detailEvent: null }),
  });
}

/* Чей `state.local` читает контекст группы — для входов, блокам не виден */
const periodIds = new WeakMap();
const periodOf = (context, id) => (periodIds.set(context, id), context);

/* Блок со своим периодом получает контекст того же среза, но со своим периодом и своим select */
function localContext(env, { localPeriods, eligible, dimensions }, context, id) {
  const { state, setState } = context;
  /* Выбор периода сохранённой шапки — поверх текущего состояния, а не состояния её отрисовки */
  const latest = env.latest;
  const local = localPeriods[id] ?? null;
  /* Период группы снимает событие из календаря, иначе таблица осталась бы на его днях */
  /* J-?: ручной шаг карточки — для её периода (J-181): новый период снова получает автоматический */
  const selectionReset = id === SHARED_PERIOD ? { days: [], focus: null, detailEvent: null, driver: null, step: null }
    : id === PROBLEMS_PERIOD ? { problemsStep: null } : { detailEvent: null };
  const periodControl = {
    manifestPeriod: context.exportPeriod,
    local: Boolean(local),
    onChange: (next) => setState({ ...latest(), ...selectionReset, local: { ...latest().local, [id]: { preset: next.preset, from: next.from, to: next.to } } }),
    onReset: local ? () => setState({ ...latest(), ...selectionReset, local: Object.fromEntries(Object.entries(latest().local).filter(([key]) => key !== id)) }) : null,
  };
  if (!local) return periodOf({ ...context, periodControl }, id);
  const localSelect = createSelector({ rows: eligible, state, period: local, dimensions, reference: env.reference });
  const localSlice = localSelect();
  return periodOf({
    ...context,
    slice: localSlice.rows,
    previousSlice: localSlice.previous,
    period: local,
    previousPeriod: localSlice.previousPeriod,
    select: localSelect,
    periodControl,
  }, id);
}

/* Период и шаг карточки группы: свой local period и свой параметр шага в URL */
/* `shared`: период и шаг общие у нескольких блоков карточки — выбор только в шапке одного из них */
function cardContext(env, resolved, context, { periodId, stepKey, shared = false }) {
  const baseContext = localContext(env, resolved, context, periodId);
  return periodOf({
    ...baseContext,
    /* J-360: период карточки — пилюлей, как период в шапке дашборда */
    periodControl: { ...baseContext.periodControl, pill: true, shared },
    step: groupStep(context.state[stepKey], baseContext.period, context.analyst),
    /* Автоматический шаг блоки подбирают себе молча; подпись замены — только у выбранного вручную */
    stepIsAuto: isAutoStep(context.state[stepKey]),
    setStep: (step) => context.setState({ ...env.latest(), [stepKey]: step }),
    stepKey,
  }, periodId);
}

/*
  J-40, J-?: график, календарь и антидрайверы — один период `dynamics` и один шаг, выбор в шапке «Динамики VOC»;
  «Топ проблем» — свой период в шапке и шаг в строке фильтров; таблица «Обратная связь» — по шапке дашборда
*/
function groupContexts(env, resolved, context) {
  /* Период и шаг общие у графика, календаря и антидрайверов: выбор — в шапке «Динамики VOC», у остальных его нет */
  const analysisContext = cardContext(env, resolved, context, { periodId: SHARED_PERIOD, stepKey: 'step', shared: true });
  const problemsContext = cardContext(env, resolved, context, { periodId: PROBLEMS_PERIOD, stepKey: 'problemsStep' });
  const contextFor = (id) => {
    if (ANALYSIS_BLOCKS.includes(id)) return analysisContext;
    if (id === 'verbatim-cards') return problemsContext;
    return LOCAL_PERIOD_BLOCKS.includes(id) ? localContext(env, resolved, context, id) : context;
  };
  return { analysisContext, contextFor };
}

/* J-?: в строке группы — только заголовок; кнопка календаря событий — в строке первой карточки */
function paintGroupHeads({ analysis }, { roleFocus, page }) {
  const title = page === ANALYST_PAGE ? ANALYST_ANALYSIS_TITLE : ANALYSIS_TITLE;
  /* На странице роли роль — в заголовке страницы, повтор в группе не нужен */
  analysis.setTitle(roleFocus && !ROLE_PAGES[page] ? `${title} · ${roleFocus}` : title);
  const analysisRow = analysis.element.querySelector('.group-row');
  /* Кнопка календаря — в строке карточки, одна на строку */
  if (analysisRow?.querySelector('#rail-main') && !analysisRow.querySelector(':scope > .side-toggle')) analysisRow.append(eventsToggle(analysisRow));
}

/* Блок, в котором нажали, рисуется сразу: его обработчик следом возвращает фокус и прокрутку в новое содержимое */
function actsIn(card) {
  const target = globalThis.event?.target;
  return card.contains(document.activeElement) || Boolean(target?.nodeType && card.contains(target));
}

/* Блок с теми же входами стоит; блок с `ready` не из кэша рисуется следующим кадром, скелет — только у первой отрисовки */
function renderBlocks(blocks, { only, mayDefer, page, live }, contextFor, context, paint) {
  const deferred = [];
  /* J-151: карточки скрытых страниц не считаются и не висят в загрузке — пусты, пока страницу не откроют */
  for (const spec of only.filter((item) => !shownOn(item, page))) {
    const block = blocks.get(spec.id);
    if (block.element.querySelector('.state--loading')) {
      paint.forget(spec.id);
      block.setHead();
      block.setContent(document.createElement('div'));
    }
  }
  for (const spec of only.filter((item) => shownOn(item, page))) {
    const block = blocks.get(spec.id);
    /* Копии контекста делят с общим состояние и тексты — сверка входов не строит срез своего периода */
    if (paint.current(spec.id, context)) continue;
    const blockContext = contextFor(spec.id);
    const body = block.element.querySelector('.card__body');
    if (mayDefer && waits(spec, blockContext, !live && actsIn(block.element))) {
      if (paint.painted(spec.id)) {
        /* Прежнее содержимое до кадра — без действий: его обработчики помнят прошлый срез */
        if (body) body.inert = true;
        spec.detach?.(block);
        paint.expire(spec.id);
      } else showPlaceholder(spec, block);
      deferred.push({ spec, steps: spec.prepare?.(blockContext) });
      continue;
    }
    if (body?.inert) body.inert = false;
    paint.draw(spec.id, blockContext, (watched) => {
      if (spec.render) spec.render(block, watched);
      else block.setState(watched.slice.length ? READY : EMPTY, watched.slice.length ? NEXT_SLICE : undefined);
    }, { local: periodIds.get(blockContext), texts: Boolean(spec.verbatim) });
    if (live) paint.markLive(spec.id);
    if (PLAIN_VOC_BLOCKS.has(spec.id)) block.setVocLabel(context.weighted ? plainVocTag() : null);
  }
  return deferred;
}

/* Следующая часть расчёта отложенного блока; true — готово. Ошибку покажет отрисовка: она посчитает то же и упадёт в своё состояние */
function prepared(steps) {
  try {
    return !steps || steps.next().done;
  } catch {
    return true;
  }
}

/* Части страницы рисуются заново, только если прочитанное прошлой отрисовкой изменилось (docs/ui-shell.md) */
function createPainter(latest) {
  const inputs = new Map();
  const drawnLive = new Set();
  const draw = (id, context, paintPart, options) => {
    inputs.delete(id);
    const watch = watchInputs(context, { ...options, latest });
    paintPart(watch.context);
    inputs.set(id, watch.seal());
  };
  const paint = (id, context, paintPart, options) => {
    if (!sameInputs(inputs.get(id), context)) draw(id, context, paintPart, options);
  };
  Object.assign(paint, {
    draw,
    current: (id, context) => sameInputs(inputs.get(id), context),
    painted: (id) => inputs.has(id),
    expire: (id) => inputs.set(id, staleInputs()),
    forget: (id) => inputs.delete(id),
    markLive: (id) => drawnLive.add(id),
    isLive: (id) => drawnLive.has(id),
    /* Нарисованное на кадре жеста держит шкалу жеста: отпускание того же состояния рисует его заново */
    expireLive: () => {
      for (const id of drawnLive) inputs.set(id, staleInputs());
      drawnLive.clear();
    },
    clear: () => inputs.clear(),
  });
  return paint;
}

/* «Для аналитика»: «Топ проблем» — внизу, вплотную к таблице прямой речи; на остальных страницах — в группе аналитики */
let problemsInGroup = null;
function placeProblems(analyst) {
  const problems = document.getElementById('problems');
  const home = analyst ? document.getElementById('full') : problemsInGroup;
  /* Вне группы заголовок «Топ проблем» — для диктора на уровне карточек страницы, а не подраздел соседней */
  const title = problems?.querySelector('.card__title');
  if (analyst) title?.setAttribute('aria-level', '2');
  else title?.removeAttribute('aria-level');
  if (!problems || !home || problems.parentElement === home) return;
  if (analyst) home.prepend(problems);
  else home.append(problems);
}

/* Отрисовка разрешённого состояния: контекст, страница, шапка и блоки; возвращает отложенные блоки */
function paintPage(env, resolved, context, { only, withHeader, mayDefer, live }) {
  const { state } = context;
  const { paint } = env;
  /* J-151: видна одна страница; блоки других страниц не считаются. «Для аналитика» показывает вид главной */
  const view = viewOf(state.page);
  for (const node of document.querySelectorAll('.page-view')) node.hidden = node.dataset.page !== view;
  /* Слоты вида главной, которые видны не на каждой его странице: `data-mode` — список страниц */
  for (const node of document.querySelectorAll('[data-mode]')) node.hidden = !node.dataset.mode.split(' ').includes(state.page);
  document.getElementById('metrics')?.classList.toggle('metrics-grid--role', Boolean(ROLE_PAGES[state.page]));
  placeProblems(state.page === ANALYST_PAGE);
  if (withHeader) {
    paint('#nav', context, (watched) => renderNav(env, watched));
    paint('#header', context, (watched) => renderPageHeader(env, watched));
  }
  const groups = groupContexts(env, resolved, context);
  if (withHeader) paintGroupHeads(env.cards, state);
  return renderBlocks(env.cards.blocks, { only, mayDefer, page: state.page, live }, groups.contextFor, context, paint);
}

/*
  Прокрутка к таблице по старой ссылке: блоки выше дорисовываются кадрами позже и сдвигают её вниз, поэтому прокрутка
  повторяется, пока место таблицы не простоит секунду (не дольше 5 с: скелеты выше сначала выше готовых блоков); своя
  прокрутка зрителя её останавливает. Отступ под липкую шапку даёт scroll-padding-top у html
*/
function scrollToTable(target) {
  if (!target?.scrollIntoView) return;
  const stopOn = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
  let last = null;
  let still = 0;
  let timer = null;
  const stop = () => {
    clearTimeout(timer);
    for (const type of stopOn) globalThis.removeEventListener?.(type, stop);
  };
  const started = Date.now();
  const step = () => {
    target.scrollIntoView({ block: 'start' });
    const top = Math.round(target.getBoundingClientRect().top);
    still = top === last ? still + 1 : 0;
    if (still >= 4 || Date.now() - started > 5000) return stop();
    last = top;
    timer = setTimeout(step, 250);
  };
  for (const type of stopOn) globalThis.addEventListener?.(type, stop, { once: true, passive: true });
  step();
}

function startDashboard(env) {
  const { source, rows, reference, cards } = env;
  let failed = false;
  /* Отложенный кадр устаревает, если до него прошла новая полная отрисовка: она запланировала свой */
  let generation = 0;
  /* Состояние последней полной отрисовки: его видят обработчики сохранённых блоков */
  let current = null;
  env.latest = () => current;
  env.paint = createPainter(env.latest);

  /* Тексты у выгрузок свои: один код оценки бывает в обеих, а комментарии к нему — разные */
  const lazyTexts = (role) => {
    const texts = { verbatim: { status: 'idle', data: null, error: null }, promise: null };
    texts.request = () => {
      if (texts.verbatim.status !== 'idle') return texts.promise;
      texts.verbatim = { status: 'loading', data: null, error: null };
      texts.promise ??= Promise.resolve()
        .then(() => loadVerbatimFile(source, role))
        .then((data) => {
          validateVerbatim(data);
          texts.verbatim = { status: 'ready', data, error: null };
        })
        .catch((error) => {
          texts.verbatim = { status: 'error', data: null, error: error.message };
        })
        .finally(() => renderRest(TEXT_BLOCKS));
      return texts.promise;
    };
    return texts;
  };
  const plainTexts = lazyTexts('verbatim');
  const texts21 = env.voc21 ? lazyTexts('verbatim-21') : { verbatim: { status: 'ready', data: { items: {} }, error: null }, request() {} };

  let pins = { status: 'idle', data: null, error: null };
  /* `fresh` — приложение дописало файл пинов к открытым данным: имя берётся из нового манифеста */
  function requestPins({ fresh = false } = {}) {
    if (pins.status === 'loading' || (pins.status !== 'idle' && !fresh)) return;
    pins = { status: 'loading', data: null, error: null };
    Promise.resolve()
      .then(() => loadPins(source, { fresh }))
      .then((data) => {
        pins = { status: 'ready', data: data && validatePins(data), error: null };
      })
      .catch((error) => {
        pins = { status: 'error', data: null, error: error.message };
      })
      .finally(() => renderRest(PIN_BLOCKS));
  }

  /*
    J-187: на время перерисовки страница держит прежнюю высоту. Скелет отложенной карточки ниже её содержимого:
    без scroll anchoring (WebKit — окно приложения, Safari) укоротившаяся страница прижимала прокрутку вверх.
    Удержание снимается после догрузки; новая перерисовка до неё продлевает текущее
  */
  let heightHeld = false;
  const holdPageHeight = () => {
    if (heightHeld) return;
    heightHeld = true;
    holdPage();
  };
  const releasePageHeight = () => {
    if (!heightHeld) return;
    heightHeld = false;
    releasePage();
  };

  /* Адрес до жеста таймлайна: жест — одна запись истории (docs/ui-shell.md, `setState`) */
  let gestureFrom = null;
  /* Возвращает true, если запись жеста снята: состояние до жеста нарисует popstate */
  const writeGesture = (next, gesture) => {
    if (gestureFrom === null || !gesture) {
      gestureFrom = gesture === 'move' ? currentLocation() : null;
      writeState(next);
      return false;
    }
    const back = gesture === 'end' && toSearch(next) === gestureFrom;
    if (back) window.history.back();
    else syncState(next);
    if (gesture === 'end') gestureFrom = null;
    return back;
  };

  /* Новые данные встают на место прежних без проявления и скелета (D-56): движение — только у нажатого контрола */
  const setState = (next, { gesture = null } = {}) => {
    holdPageHeight();
    if (gesture !== 'move') env.paint.expireLive();
    if (!writeGesture(next, gesture)) renderSafely(next, { live: gesture === 'move' });
  };

  function render(requested, options) {
    const resolved = resolveState(requested, { rows, voc21: env.voc21, reference, channels: env.channels, fallbackPeriod: env.fallbackPeriod, manifestPeriod: source.manifest.period });
    keepUrlComplete(resolved.state);
    if (options.withHeader) current = resolved.state;
    const { verbatim, request: requestVerbatim } = resolved.state.weighted ? texts21 : plainTexts;
    const context = sliceContext(env, resolved, { setState, verbatim, requestVerbatim, pins, requestPins });
    return paintPage(env, resolved, context, options);
  }

  /*
    Период живёт в URL и правится руками (D-31), поэтому вывернутый диапазон приходит и после загрузки — на popstate.
    Ядро на нём падает намеренно, и падение обязано стать состоянием ошибки, а не необработанным исключением
  */
  function renderSafely(state, { only = BLOCKS, withHeader = true, mayDefer = true, live = false } = {}) {
    try {
      if (mayDefer) generation += 1;
      const deferred = render(state, { only, withHeader, mayDefer, live });
      failed = false;
      const scheduled = generation;
      if (live) return;
      /* По блоку или части его расчёта за задачу: между ними браузер успевает показать готовое и принять следующий клик */
      const drawNext = () => {
        if (scheduled !== generation) return;
        if (prepared(deferred[0].steps)) renderRest([deferred.shift().spec]);
        if (deferred.length) setTimeout(drawNext, 0);
        else releasePageHeight();
      };
      if (deferred.length) afterPaint(drawNext);
      else if (mayDefer) releasePageHeight();
    } catch (error) {
      failed = true;
      releasePageHeight();
      env.paint.clear();
      env.paint.expireLive();
      cards.setAll(ERROR, error.message);
    }
  }

  /* Догрузка перерисовывает только свои блоки; после ошибки того же состояния все уже в ошибке — не смешиваем с содержимым */
  function renderRest(only) {
    if (failed) return;
    renderSafely(readState(), { only, withHeader: false, mayDefer: false });
  }

  /* Старая ссылка на страницу «Обратная связь» — «Для аналитика», прокрученная к таблице прямой речи */
  const toTable = opensTable(globalThis.location?.search ?? '');
  renderSafely(readState());
  if (toTable) scrollToTable(document.querySelector('.card--verbatim-table') ?? document.getElementById('full'));
  onStateChange((state) => {
    gestureFrom = null;
    /* Back посреди жеста: жест кончился без отпускания — шапки, нарисованные в нём, следующий жест рисует заново */
    env.paint.expireLive();
    renderSafely(state);
  });
}

function main() {
  const hosts = pageHosts();
  keepScrollClearOfHeader(hosts.header);
  pointerGlow();
  syncSnow();
  alignHeaderAmbient(hosts.header, globalThis, { onStuck: compactHeader(hosts.header) });
  const cards = mountCards(hosts);
  titleTooltips();

  /* Загрузку обычно уже запустил boot.js */
  /* J-?: режим разработчика решается до первой отрисовки; без ответа среды — обычный режим */
  Promise.all([startLoading(), developerAllowed().catch(() => false)])
    .then(([{ source, rows, rows21, failed21, reference }, developer]) => {
      setDeveloperAllowed(developer);
      applyFeatureStatus(cards.blocks);
      if (!Array.isArray(rows)) throw new Error('ratings: ожидался массив объектов (data-model §7)');
      if (source.source === SOURCE_EMPTY) {
        showEmptyApp(hosts, cards, source.manifest);
        return;
      }
      const shown21 = blockShown('voc-toggle', isDeveloperMode()) ? rows21 : null;
      startDashboard({
        hosts, cards, source, rows, reference,
        label: createLabels(reference),
        failed21,
        voc21: shown21 && { rows: shown21, fallbackPeriod: defaultPeriod(source.manifest.period_21), manifestPeriod: source.manifest.period_21 },
        channels: channelsOf(shown21 ? rows.concat(shown21) : rows),
        segments: metricSegments(),
        /* Период по умолчанию — из манифеста, а не из часов машины (D-41) */
        fallbackPeriod: defaultPeriod(source.manifest.period),
      });
      /* Обратная связь — только в десктопном приложении; страница не ждёт ответа приложения */
      mountFeedback(document.querySelector('.page'), source.manifest);
    })
    .catch((error) => showLoadError(hosts, cards, error));
}

main();
