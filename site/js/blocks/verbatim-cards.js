import { EMPTY, ERROR, LOADING } from '../shell/block.js';
import { delta } from '../components/delta.js';
import { driverChip } from '../components/driver-chip.js';
import { selectionChip } from '../components/focus-chip.js';
import { icon } from '../ui/icons.js';
import { element, withFullLabel } from '../ui/dom.js';
import { formatBucket, formatCount, formatDate, formatImpact, formatInterval, formatNumber, formatShare, plural, quoted } from '../core/format.js';
import { metricSegments } from '../core/dimensions.js';
import { driverRows, normalizeDriver } from '../state/driver-pick.js';
import { roundImpact, roundShare } from '../core/round.js';
import { segmented } from '../components/segmented.js';
import { sharePie } from '../components/share-pie.js';
import { columnBars, labelledColumns } from '../components/column-bars.js';
import { sortButton } from '../components/sort-button.js';
import { pagingButtons } from '../components/paging.js';
import { fitStep, stepNote } from '../state/group-step.js';
import { searchField } from '../components/search-field.js';
import { emptyTableRow, statusPanel } from '../components/status-panel.js';
import { hScroll, rememberScroll } from '../components/h-scroll.js';
import { emptyValue } from '../components/empty-value.js';
import { tag } from '../components/tag.js';
import { heatCell } from '../components/heat-cell.js';
import { SCALE_OPTIONS, buildTimeSeries } from '../core/timeseries.js';
import { scaleTabs } from '../components/scale-tabs.js';
import { equalDaysPeriod } from '../core/period.js';
import { earliestDate } from '../core/dates.js';
import { holdPageHeight, releasePageHeight } from '../ui/page-height.js';
import { CLASSIFICATION_HINTS, FEW_COMPLAINTS, HEAT_MIN_NEGATIVE, INTENSITY_HINTS, INTENSITY_LABELS, emotionsNoteFor, heatZones, inHeatZone, NEGATIVE_EMOTIONS, SHARP_INTENSITY, NO_CATEGORY_GROUP, NO_DOMAIN, PEAK_RULE, POSITIVE_GROUP, buildProblemCards, buildVerbatimRows, damageOf, negativeShare, emotionTone, heatOf } from '../core/verbatim.js';
import { hotStep } from '../core/heat-scale.js';
import { callFunnel, callStats } from '../core/call-stats.js';
import { ringLegend } from './plan-days.js';
import { blockShown } from '../core/features.js';
import { DEFAULT_PAGE, ROLE_PAGES } from '../state/url-state.js';
import { exportFileName, problemSheets } from '../core/export.js';
import { downloadAction } from '../ui/download.js';
import { copyButton } from '../components/copy-button.js';
import { detailTable, tableView } from './verbatim-table.js';

let selectedCut = 'domainProblem';
/*
  J-142: итог за период — жалобы с «было» и долей, у аналитика ещё урон; переключатель «Динамика» (только у аналитика)
  меняет только колонки шагов: жалобы, доля негатива или урон. По умолчанию — главная метрика разреза: у ФО и проблематики —
  жалобы, у ДКО — урон; смена разреза возвращает умолчание. Порядок строк — по той же главной метрике разреза
*/
/* J-150: у ДКО по умолчанию в шаге сразу урон и жалобы — их смотрят вместе, переключаться неудобно */
/* Режима «Урон и жалобы» больше нет: число жалоб — подписью в каждом шаге; у ДКО по умолчанию — урон */
const DYNAMICS_DEFAULT = { domainProblem: 'count', domainType: 'count', categoryPair: 'damage' };
let selectedDynamics = DYNAMICS_DEFAULT.domainProblem;
/*
  Главная облегчена: «Урон», сегменты, ОС с версиями, «Есть ли закономерность?» и режимы динамики «Доля / Урон» —
  только в разделе «Для аналитика» (`context.analyst`). На главной динамика — частотность, выбор аналитика не теряется
*/
const shownDynamics = (context) => (context.analyst ? selectedDynamics : 'count');
/* J-146: после смены динамики таблица сама прокручивается к шагам — иначе смена не видна за правым краем */
let revealSteps = false;
/* J-114: шаг частотности — недели или месяцы; дней нет */
let selectedScale = 'week';
/*
  Сортировка — кликом в шапке (J-521, вместо переключателя J-139): «Проблематика» — по частотности значений,
  «Функ. область» — по частотности групп, у аналитика «Накал» — по доле накалённых (J-348); повторный клик — обратно
*/
const DEFAULT_SORT = Object.freeze({ key: 'value', direction: 'desc' });
let problemSort = DEFAULT_SORT;
/* Новая колонка — сначала частые (накалённые), та же — в обратную сторону */
export const nextProblemSort = (current, key) => (current.key === key
  ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
  : { key, direction: 'desc' });
/* J-128: плоский список значений по убыванию жалоб, по десять */
const PROBLEM_PAGE = 10;
/* J-130: поиск по названию значения и его группы — вхождением строки, как в таблице детализации (D-57); до закрытия страницы */
let problemQuery = '';
export const matchesProblemQuery = (item, query) => {
  const needle = String(query ?? '').trim().toLocaleLowerCase('ru');
  return !needle || `${item.name ?? item.key} ${item.group ?? ''}`.toLocaleLowerCase('ru').includes(needle);
};
/* Фильтр по группе строки (ФО или группе негатива ДКО): блок-локальный, шапку и другие блоки не сужает */
export const filterByGroup = (items, group) => (group === null || group === undefined ? items : items.filter((item) => item.group === group));
/* Карточка выбранной проблемы над таблицей: первая порция цитат — два ряда по две, «Показать ещё» — по столько же */
const FEED_PAGE = 4;
/* Цитаты страницы роли дописываются порциями по мере прокрутки: у частой проблемы сотни комментариев */
const QUOTES_PAGE = 12;
/* Страницы ролей и «Для продакта»: таблица слева, справа — сводка выбранной проблемы и под ней её цитаты */
export const isSideBySide = (context) => {
  const page = context.state?.page;
  return page === DEFAULT_PAGE || Object.hasOwn(ROLE_PAGES, page ?? '');
};
const SPOTLIGHT_ID = 'verbatim-problem-spotlight';
const REVIEWS_FILTER = 'problem-reviews-filter';
const viewStates = new WeakMap();

function viewState(block, context) {
  const key = JSON.stringify([context.state.channel, context.period, context.state.filters, context.state.includeCashback !== false, context.state.roleFocus,
    normalizeDriver(context.state.driver), selectedCut]);
  let state = viewStates.get(block);
  if (state?.key !== key) {
    /* Вид «Отзывы» переживает смену периода и фильтров: тот же вид, его поиск, фильтры колонок и чипы выбора */
    const { view = 'summary', reviews = tableView(REVIEWS_FILTER) } = state ?? {};
    const kept = view === 'reviews' ? { selected: state.selected, problem: state.problem, groupPick: state.groupPick, tilePick: state.tilePick } : null;
    state = { key, view, reviews, shown: PROBLEM_PAGE, side: null, selected: null, feedShown: FEED_PAGE, tilePick: null, groupPick: null, problem: null,
      restoreTable: null, returnTop: null, ...kept };
    viewStates.set(block, state);
  }
  return state;
}

/*
  J-128: слева — группы разреза (ФО или группы негатива ДКО), в таблице — значения одним списком по убыванию жалоб.
  ДКО считается как в антидрайверах (J-33, J-34, J-109), урон — формулой ДКО (J-110)
*/
export const CUT_OPTIONS = [
  /* Подсказка разреза — что это за классификация и откуда она (CLASSIFICATION_HINTS ядра) */
  { value: 'domainProblem', label: 'Функ. область и проблематика', title: `Функциональная область и проблематика. ${CLASSIFICATION_HINTS.labeling}`, empty: 'с проблематикой' },
  /* J-437: какие типы проблем чаще в какой ФО — только «Для аналитика» */
  { value: 'domainType', label: 'Тип проблемы', title: `Функциональная область и тип проблемы. ${CLASSIFICATION_HINTS.labeling}`, empty: 'с типом проблемы', analyst: true },
  { value: 'categoryPair', label: 'Категория негатива', title: `Группа и категория основного негатива. ${CLASSIFICATION_HINTS.dko}`, empty: 'с категорией негатива' },
];
const cutOptions = (context) => CUT_OPTIONS.filter(({ analyst }) => !analyst || context.analyst);
const GROUPINGS = {
  domainProblem: { groupHead: 'Функ. область', groupTitle: 'Функциональная область', nameHead: 'Проблематика', none: NO_DOMAIN, all: 'Все функ. области',
    unit: 'проблемы' },
  domainType: { groupHead: 'Функ. область', groupTitle: 'Функциональная область', nameHead: 'Тип проблемы', none: NO_DOMAIN, all: 'Все функ. области',
    unit: 'типы проблем' },
  categoryPair: { groupHead: 'Группа негатива', groupTitle: 'Группа категорий основного негатива', nameHead: 'Категория', nameTitle: 'Категория основного негатива', none: NO_CATEGORY_GROUP,
    all: 'Все группы', unit: 'категории' },
};
const grouping = () => GROUPINGS[selectedCut];
const nameOf = (item) => item.name ?? item.key;
/* Ключ выбранной группы — отдельный префикс: не совпадёт с ключом пары */
const GROUP_KEY = '\u001e';
const groupKey = (group) => `${GROUP_KEY}${group}`;

/*
  Перерисовка по действию внутри блока не двигает страницу: блок остаётся на том же месте экрана. Без scroll anchoring
  (WebKit — окно приложения, Safari) замена содержимого и фокус нового таба уносили прокрутку вверх
*/
export function keepPagePosition(anchor, action) {
  const view = anchor?.ownerDocument?.defaultView;
  const before = anchor?.getBoundingClientRect?.().top;
  if (!view?.scrollBy || !Number.isFinite(before)) return action();
  holdPageHeight(view);
  const settle = () => {
    if (!anchor.isConnected) return;
    const shift = anchor.getBoundingClientRect().top - before;
    if (Math.abs(shift) >= 1) view.scrollBy(0, shift);
  };
  const result = action();
  settle();
  /* Фокус нового таба ставит переключатель уже после перерисовки — место проверяется ещё раз перед кадром */
  const release = () => {
    settle();
    releasePageHeight(view);
  };
  if (view.requestAnimationFrame) view.requestAnimationFrame(release);
  else release();
  return result;
}

const rerenderInPlace = (block, context) => keepPagePosition(block.element, () => renderVerbatimCards(block, context));

/* После кадра `keepPagePosition`: его выравнивание иначе отменило бы прокрутку */
function afterFrame(block, action) {
  const view = block.element.ownerDocument?.defaultView;
  if (view?.requestAnimationFrame) view.requestAnimationFrame(() => action(view));
}

const headerHeight = (view) => parseFloat(view.getComputedStyle?.(view.document.documentElement).scrollPaddingTop) || 0;

/* Сводка (проблемы или категории со счётом) и исходные отзывы — два вида одних данных на одном месте карточки, без слоя */
const VIEWS = [
  { value: 'summary', label: 'Сводка', title: 'Проблемы или категории: число жалоб, доля и динамика' },
  { value: 'reviews', label: 'Отзывы', title: 'Отзывы клиентов по строкам: дата, оценка, комментарий и признаки' },
];
const VIEW_LABEL = 'Вид «Топ проблем»';

function showView(block, context, state, view) {
  const returnTop = view === 'summary' ? state.returnTop : null;
  if (view === 'reviews') state.restoreTable = rememberScroll(block.element, '.problem-table-scroll');
  /* Поиск и фильтры отзывов одной проблемы на все отзывы не переходят */
  const leaveProblem = view === 'summary' && state.problem !== null ? { problem: null, reviews: tableView(REVIEWS_FILTER) } : {};
  Object.assign(state, { view, returnTop: null, ...leaveProblem });
  rerenderInPlace(block, context);
  if (returnTop === null) return;
  afterFrame(block, (page) => {
    page.scrollBy(0, block.element.getBoundingClientRect().top - returnTop);
    /* Переключатель остался выше экрана — фокус на кнопке, с которой ушли */
    block.element.querySelector('.problem-spotlight__reviews')?.focus({ preventScroll: true });
  });
}

function viewTabs(block, context, state) {
  return segmented({ label: VIEW_LABEL, className: 'problem-views', options: VIEWS, selected: state.view, onSelect: (view) => showView(block, context, state, view) });
}

const focusViewTab = (block) => [...block.element.querySelectorAll('.segmented')].find((group) => group.getAttribute('aria-label') === VIEW_LABEL)
  ?.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });

/* Из карточки проблемы — вид «Отзывы» только с её отзывами; начало карточки под шапкой страницы — доезжаем до него, «Сводка» вернёт назад */
function openProblemReviews(block, context, state, item) {
  const top = block.element.getBoundingClientRect?.().top ?? 0;
  Object.assign(state, { problem: item.key, selected: item.key, reviews: tableView(REVIEWS_FILTER) });
  showView(block, context, state, 'reviews');
  focusViewTab(block);
  afterFrame(block, (page) => {
    if (block.element.getBoundingClientRect().top >= headerHeight(page)) return;
    state.returnTop = top;
    block.element.scrollIntoView({ block: 'start' });
  });
}

function cutTabs(block, context) {
  return segmented({
    label: 'Разрез топа проблем',
    options: cutOptions(context).map(({ value, label, title }) => ({ value, label, title })),
    selected: selectedCut,
    onSelect: (value) => {
      selectedCut = value;
      selectedDynamics = DYNAMICS_DEFAULT[value];
      rerenderInPlace(block, context);
    },
  });
}

const SHARE_TITLE = 'Доля значения в потерях (5 − оценка) размеченных оценок 1–4: размеченные отзывы растянуты на весь негатив. Оценка с несколькими проблемами входит в каждую';

/* J-348: накал — по тону эмоции (точная эмоция путается), только в «Для аналитика»: разметка не проверена вручную */
const NEGATIVE_LIST = NEGATIVE_EMOTIONS.map((emotion) => emotion.toLowerCase()).join(', ');
const HEAT_RULE = `Накалённая жалоба — негативный тон (${NEGATIVE_LIST}) с накалом ${quoted(INTENSITY_LABELS[SHARP_INTENSITY])} или ${quoted(INTENSITY_LABELS[3])}. Доля — от размеченных комментариев проблемы, при ${HEAT_MIN_NEGATIVE} и больше комментариях с негативным тоном; при меньшем — «N из M»: накалённые из размеченных комментариев. Без размеченных комментариев — нет данных. Тон и накал — автоматическая разметка`;

const DAMAGE_TITLE = 'На сколько VOC был бы выше без этих жалоб, в пунктах VOC: доля негатива × (5 − VOC)';
const DYNAMICS = {
  count: { label: 'Частотность', title: 'Число жалоб за шаг', of: 'Жалоб' },
  share: { label: 'Доля', title: `Доля негатива за шаг, под ней — число жалоб. ${SHARE_TITLE}`, of: 'Доля негатива' },
  damage: { label: 'Урон', title: `Урон за шаг, под ним — число жалоб. ${DAMAGE_TITLE}`, of: 'Урон' },
};

/* J-142: что показывают колонки шагов; итог за период от выбора не зависит */
/*
  Урон по проблематикам — методика не согласована: в разрезе «ФО и проблематика» таб и колонка «Урон» с меткой «бета»;
  урон ДКО — своя, принятая формула (J-110), без метки
*/
export const DAMAGE_BETA = { text: 'бета', tone: 'neutral', title: 'Методика урона по проблематикам пока не согласована — значения предварительные' };
const damageBeta = () => (selectedCut === 'categoryPair' ? null : DAMAGE_BETA);
function betaMark() {
  const beta = damageBeta();
  if (!beta) return [];
  const badge = tag(beta.text, beta.tone);
  badge.title = beta.title;
  return [' ', badge];
}

function dynamicsTabs(block, context) {
  return segmented({
    label: 'Динамика топа проблем',
    options: Object.entries(DYNAMICS).map(([value, { label, title }]) => ({ value, label, title,
      ...(value === 'damage' && damageBeta() ? { tag: damageBeta() } : {}) })),
    selected: selectedDynamics,
    onSelect: (value) => {
      selectedDynamics = value;
      revealSteps = true;
      rerenderInPlace(block, context);
    },
  });
}

/* J-29: ±0,1 п. п. — нейтральный тон, направление и точные доли сохраняются. */
/* J-123: у позитива рост доли — хорошо: тоны меняются местами, направление и подпись те же */
export function shareTrend(shareDelta, { positive = false } = {}) {
  if (shareDelta === null) return { direction: 'flat', tone: 'neutral', label: 'нет данных прошлого периода' };
  /* Разность долей на границе может отличаться на погрешность float. */
  const neutral = Math.abs(shareDelta) <= 0.1 + 1e-12;
  const [rise, fall] = positive ? ['positive', 'negative'] : ['negative', 'positive'];
  if (shareDelta > 0) return { direction: 'up', tone: neutral ? 'neutral' : rise, label: 'доля выросла' };
  if (shareDelta < 0) return { direction: 'down', tone: neutral ? 'neutral' : fall, label: 'доля снизилась' };
  return { direction: 'flat', tone: 'neutral', label: 'доля без изменения' };
}

const complaints = (count) => `${formatCount(count)} ${plural(count, ['жалоба', 'жалобы', 'жалоб'])}`;
const comments = (count) => `${formatCount(count)} ${plural(count, ['комментарий', 'комментария', 'комментариев'])}`;
/* Цитата — `quoted` из format.js: та же, что при копировании отзыва из детализации (J-44) */
export { quoted };

const NO_SEGMENT = 'без сегмента';

/* Оценка отзыва: пять звёзд, заполнено по оценке. */
function reviewStars(rating) {
  const stars = element('span', 'verbatim-card__rating');
  stars.setAttribute('role', 'img');
  stars.setAttribute('aria-label', `Оценка отзыва: ${rating} из 5`);
  for (let index = 1; index <= 5; index += 1) {
    stars.append(icon('star', `verbatim-card__star${index <= rating ? ' verbatim-card__star--filled' : ''}`));
  }
  return stars;
}

/* Сегмент — кодом, полная подпись в подсказке (D-53) */
function segmentCode(code, label) {
  const node = element('span', null, code ?? NO_SEGMENT);
  if (code) withFullLabel(node, label('segment', code));
  return node;
}

const CHANNEL_WITH_OS = 'АБМ';
/* Шаги таблицы динамики: свой переключатель «Топ проблем» предлагает только их (J-?) */
const TABLE_STEPS = ['week', 'month'];
/*
  J-?: шаг — свой шаг карточки (`problems-step`); дни и кварталы из ссылки таблице не подходят — она берёт ближайший;
  выбранный вручную шаг подписывает в динамике («по неделям: дни для таблицы слишком мелкие»), автоматический заменяет молча
*/
const STEP_FIT_REASON = { day: 'дни для таблицы слишком мелкие', quarter: 'кварталы для таблицы слишком крупные' };
const groupStepFit = { from: null };
function takeGroupStep(step, auto) {
  /* Без шага группы (блок вне группы аналитики) — недели, как раньше по умолчанию, без подписи замены */
  if (!step) {
    selectedScale = 'week';
    groupStepFit.from = null;
    return;
  }
  /* Автоматический шаг заменяется молча: подпись замены — только у выбранного вручную */
  const fit = fitStep(step, TABLE_STEPS, { auto });
  selectedScale = fit.step;
  groupStepFit.from = fit.fitted ? step : null;
}
/* J-?: шаг таблицы — только недели и месяцы: другие ей не подходят (TABLE_STEPS) */
function stepTabs(context) {
  if (!context.setStep) return null;
  return scaleTabs({
    label: 'Шаг «Топ проблем»',
    options: SCALE_OPTIONS.filter(({ value }) => TABLE_STEPS.includes(value)),
    selected: selectedScale,
    onSelect: (step) => context.setStep(step),
  });
}
const maxDate = (left, right) => (left > right ? left : right);
const minDate = (left, right) => (left < right ? left : right);
const segmentKey = (code) => (!code || code === 'Без сегмента' ? '' : code);


/*
  Колонки сегментов — только ММБ, СБ, КИБ в порядке карточек метрик (J-42, J-120) и только те, что есть в срезе.
  N/A, «Без сегмента» (J-128) и новые коды колонкой не выводятся — их оценки только в общем числе жалоб
*/
const SEGMENT_ORDER = metricSegments();

function segmentColumns(cards) {
  const present = new Set(cards.flatMap((card) => card.segments.map(({ code }) => segmentKey(code))));
  return SEGMENT_ORDER.filter((code) => present.has(code));
}

const formatNegative = (value) => formatShare(value * 100);
/* В пунктах VOC — урон доли: на сколько вырос бы VOC без этих жалоб */
const pointsCaption = (share, base) => {
  const damage = damageOf(share, base);
  return damage === null ? '' : `VOC без этих жалоб — выше примерно на ${formatNumber(roundImpact(damage), 3)}`;
};
/* J-128: пустое значение — серым прочерком, а не цветом числа */
/* Пустое значение — общий прочерк emptyValue (аудит 13.11): один вид на всех страницах */
/*
  J-348: накал проблемы — доля накалённых жалоб; при малом числе негатива — «N из M» (накалённые из размеченных) без доли, у похвалы и без
  разметки — прочерк «нет данных». Средний накал и база — в подсказке
*/
function heatCellOf(item) {
  const heat = item.positive ? null : item.heat;
  if (!heat) {
    const cell = valueCell(null, 'problem-table__count problem-table__heat');
    cell.title = item.positive ? 'Накал считается только у жалоб' : 'Нет размеченных комментариев: накала нет данных';
    return cell;
  }
  /* «N из M» — та же база, что у доли: накалённые из размеченных комментариев, а не из негатива (иначе «4 из 4» читалось бы как 100 %) */
  const text = heat.share === null ? `${formatCount(heat.sharp)} из ${formatCount(heat.labelled)}` : formatShare(heat.share);
  const cell = valueCell(text, `problem-table__count problem-table__heat${heat.share === null ? ' problem-table__heat--few' : ''}`);
  const average = heat.averageIntensity === null ? '' : `средний накал негатива ${formatNumber(heat.averageIntensity, 1)} из 3`;
  cell.title = [
    `Накалённых жалоб: ${formatCount(heat.sharp)}. Размечено комментариев: ${formatCount(heat.labelled)}, с негативным тоном: ${formatCount(heat.negative)}`,
    average,
    heat.share === null ? `комментариев с негативным тоном меньше ${HEAT_MIN_NEGATIVE} — доля не считается, показано «накалённые из размеченных комментариев»` : '',
  ].filter(Boolean).join('; ');
  return cell;
}

function valueCell(text, className = 'problem-table__count') {
  if (text !== null) return element('td', className, text);
  const cell = element('td', `${className} problem-table__none`);
  cell.append(emptyValue());
  return cell;
}
const countCell = (value) => valueCell(value ? formatCount(value) : null);
const bucketCaption = (bucket) => (selectedScale === 'month' ? formatBucket(bucket.from, 'month') : formatInterval(bucket));
/*
  J-131: шапка шага — коротко, без года: «01–07.05», через границу месяца — «28.04–04.05»; год у периода блока уже есть.
  Полный диапазон — в подсказке заголовка. Месяц — «май 26», как был
*/
const dayMonth = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
export function shortBucket({ from, to }) {
  if (from.slice(0, 7) === to.slice(0, 7)) return from === to ? dayMonth(from) : `${from.slice(8, 10)}–${dayMonth(to)}`;
  return `${dayMonth(from)}–${dayMonth(to)}`;
}
const headCaption = (bucket) => (selectedScale === 'month' ? formatBucket(bucket.from, 'month') : shortBucket(bucket));
/* J-142: значение шага по выбранной динамике; урон — доля негатива шага × разрыв VOC шага */
export function stepValue(bucket, positive, gap, metric = selectedDynamics) {
  if (metric === 'count') return bucket.count || null;
  if (positive || bucket.negativeShare === null) return null;
  return metric === 'share' ? bucket.negativeShare : damageOf(bucket.negativeShare, { gap });
}
const stepText = (value, metric) => {
  if (value === null) return null;
  if (metric === 'count') return formatCount(value);
  return metric === 'share' ? formatNegative(value) : formatImpact(-roundImpact(value));
};
/* J-142: шаг подсвечен тоном негатива по силе: чем больше жалоб, доли или урона, тем краснее — как карта антидрайверов */
/*
  Шаг — пилюля тепловой карты (heatCell, как в антидрайверах и дайджесте): ячейка таблицы
  без заливки, сила значения — свечением, яркостью края и заливкой центра пилюли по уровню heatLevel. Похвала —
  зелёной пилюлей.
  Доля и урон — значение крупно, число жалоб шага под ним тише: частотность видна в любом режиме; в «Частотности»
  значение и есть число жалоб — второй строки нет. Пустой шаг — пилюля без тона с прочерком
*/
/*
  Шкала подсветки — квантили, а не доля от максимума: один выброс не гасит остальные. Ранг значения среди всех
  ненулевых шагов списка от 0 (наименьшее) до 1 (наибольшее), равные значения — средним рангом
*/
export function heatRank(values) {
  const sorted = values.filter((value) => value > 0).sort((left, right) => left - right);
  const last = sorted.length - 1;
  return (value) => {
    if (!(value > 0) || last < 0) return null;
    if (last === 0) return 1;
    let low = sorted.findIndex((item) => item >= value);
    if (low < 0) low = last;
    let high = low;
    while (high < last && sorted[high + 1] === value) high += 1;
    return Math.min(1, Math.max(0, (low + high) / 2 / last));
  };
}
/*
  Уровень подсветки 0…1 — смесь ранга и самого значения: 0,5 · ранг + 0,5 · √(значение / максимум). Ранг растягивает
  низ (один выброс не гасит остальные), корень из значения — верх: 19 заметно ярче 10, а 10 — ярче 5, хотя у всех
  ранг выше половины. Ноль и нет данных — null
*/
export function heatLevel(values) {
  const rank = heatRank(values);
  const max = Math.max(0, ...values.filter((value) => value > 0));
  return (value) => {
    const position = rank(value);
    if (position === null || !(max > 0)) return null;
    return Math.min(1, 0.5 * position + 0.5 * Math.sqrt(value / max));
  };
}
/*
  Уровень задаёт три свойства пилюли: радиус свечения (10–100 %), яркость края (25–100 %) и заливку центра —
  со степенью 1,8, чтобы во всю силу входили только верхние значения (0–42 % тона в центре)
*/
const HEAT_FLOOR = 0.1;
const EDGE_FLOOR = 0.25;
const FILL_MAX = 0.42;
const FILL_GAMMA = 1.8;
/*
  Горячая пилюля (макет «Топ проблем», светлая тема): верхняя треть шкалы — пять ступеней вида, от мягкой (5) у порога
  к самой яркой (1); порог и ступени — общие с картой антидрайверов (core/heat-scale.js). Включает вид тема
  (--pill-hot-on), в тёмной — прежний. Только у жалоб: светлое ядро ступеней — оттенок тона негатива
*/

function bucketCell(bucket, positive, gap, heatLevelOf, metric) {
  const value = stepValue(bucket, positive, gap, metric);
  const main = stepText(value, metric);
  /* В «Доле» и «Уроне» вторая строка у каждого шага, и у пустого («нет жалоб»): пилюли строки одной высоты */
  const withCount = metric !== 'count';
  const cell = element('td', `problem-table__count problem-table__step${withCount ? ' problem-table__step--with-count' : ''}${main === null ? ' problem-table__none' : ''}`);
  /*
    Цветом на дашборде заливаются только средний VOC и урон: в «Частотности» и «Доле» — просто число, без пилюли,
    фона и рамки (как вторая таблица частотности у антидрайверов); в «Уроне» — пилюля с заливкой по силе
  */
  if (metric !== 'damage') {
    const shown = element('span', 'problem-table__step-main');
    if (main === null) shown.append(emptyValue());
    else shown.append(main);
    cell.append(shown);
    if (withCount) cell.append(element('small', 'problem-table__step-sub', bucket.count ? complaints(bucket.count) : 'нет жалоб'));
    return cell;
  }
  const level = value === null || metric !== 'damage' ? null : heatLevelOf(value);
  const strength = level === null ? null : HEAT_FLOOR + (1 - HEAT_FLOOR) * level;
  const pill = heatCell({ tone: level === null ? null : (positive ? 'good' : 'bad'), strength, className: 'problem-step-pill' });
  if (level !== null) {
    const edge = `${Math.round((EDGE_FLOOR + (1 - EDGE_FLOOR) * level) * 100)}%`;
    const fill = `${Math.round(FILL_MAX * level ** FILL_GAMMA * 100)}%`;
    const hot = positive ? null : hotStep(level);
    if (hot) {
      /* Край и заливка обычной пилюли гаснут, где тема включает горячий вид: значения — как базовые */
      pill.classList.add('problem-step-pill--hot', `problem-step-pill--hot-${hot}`);
      pill.style.setProperty('--pill-edge-base', edge);
      pill.style.setProperty('--pill-fill-base', fill);
    } else {
      pill.style.setProperty('--pill-edge', edge);
      pill.style.setProperty('--pill-fill', fill);
    }
  }
  const shown = element('span', 'problem-table__step-main');
  if (main === null) shown.append(emptyValue());
  else shown.append(main);
  pill.append(shown);
  if (withCount) pill.append(element('small', 'problem-table__step-sub', bucket.count ? complaints(bucket.count) : 'нет жалоб'));
  cell.append(pill);
  return cell;
}

/* Значения шагов для графика детализации: в «Частотности» шаг без жалоб — 0, в «Доле» и «Уроне» значения нет — без столбика */
export const trendValues = (item, metric, gaps) => item.buckets.map((bucket, index) => (metric === 'count'
  ? bucket.count ?? 0 : stepValue(bucket, item.positive, gaps[index], metric)));
/* Подпись шага: «02–08.11: 3 жалобы»; в «Доле» и «Уроне» — ещё число жалоб шага, как во второй строке колонки шага */
export function stepTitle(period, bucket, value, metric) {
  const empty = value === null || (metric === 'count' && !value);
  const main = empty ? (metric === 'count' ? 'нет жалоб' : 'нет данных') : metric === 'count' ? complaints(value) : stepText(value, metric);
  const count = metric === 'count' ? '' : `, ${bucket.count ? complaints(bucket.count) : 'нет жалоб'}`;
  return `${bucketCaption(period)}: ${main}${count}`;
}
const trendTone = (positive, metric) => (positive ? 'positive' : metric === 'damage' ? 'negative' : 'neutral');

/* J-120: частая версия — номер и сектор её доли; процент — в подсказке. J-190: у каждой ОС своя, доля — от жалоб с этой ОС */
function versionCell(found, os, positive = false) {
  if (!found) return valueCell(null, 'problem-table__version');
  const cell = element('td', 'problem-table__version');
  const body = element('span', 'problem-table__version-body');
  const label = `${os} ${found.value}: ${formatShare(found.share)} ${positive ? 'отзывов' : 'жалоб'} проблемы с ${os}`;
  const pie = sharePie(found.share, { tone: positive ? 'positive' : 'negative', label });
  /* J-195: подсказка — на номере и круге вместе, одна: в маленький круг трудно попасть указателем */
  pie.removeAttribute('title');
  body.append(element('span', null, found.value), pie);
  body.title = `${label}. Закрашенная часть круга — эта доля`;
  cell.append(body);
  return cell;
}

/* J-195: круг у частой версии читали не все — легенда под таблицей, когда колонки версий есть */
export const VERSION_LEGEND = 'доля частой версии среди жалоб проблемы с этой ОС';
function versionLegend() {
  const legend = element('p', 'problem-table__legend');
  const pie = sharePie(30);
  pie.removeAttribute('role');
  pie.setAttribute('aria-hidden', 'true');
  legend.append(pie, element('span', null, `— ${VERSION_LEGEND}`));
  return legend;
}

export const PATTERN_HEAD = 'Есть ли закономерность?';
const NO_PATTERN = new Set(['few', 'none']);

function textCell(text, className = 'problem-table__text') {
  if (text === null) return valueCell(null, className);
  const cell = element('td', className);
  const value = element('span', null, text);
  value.title = text;
  cell.append(value);
  return cell;
}

/* Группа строки — кнопка фильтра блока (aria-pressed): клик оставляет в таблице и цитатах только эту группу, повторный — снимает */
function groupCell(group, { picked, onGroup }) {
  if (group === null) return textCell(null, 'problem-table__text problem-table__group-name');
  const cell = element('td', 'problem-table__text problem-table__group-name');
  const picks = picked === group;
  const button = element('button', 'problem-table__group-button');
  button.type = 'button';
  button.dataset.group = group;
  button.setAttribute('aria-pressed', String(picks));
  button.setAttribute('aria-label', `${group} — фильтр по группе: ${grouping().groupTitle.toLowerCase()}`);
  button.title = picks ? `Снять фильтр: ${group}` : `Показать только: ${group}`;
  button.append(element('span', null, group));
  cell.append(button);
  button.addEventListener('click', (event) => {
    event.stopPropagation?.();
    onGroup(group);
  });
  return cell;
}

/*
  J-114, J-128: строка — значение разреза. Первая колонка — кнопка выбора (цитаты — в карточке над таблицей, D-26: выбор — подложкой строки
  и жирным названием); дальше группа, жалобы и доля с треугольником (J-29), у аналитика — урон, сегменты, iOS / Android
  и частая версия у АБМ, «Есть ли закономерность?»; затем шаги периода
*/
function problemRow(item, { columns, selected, onSelect, base, groupPick, onGroup }) {
  const { previousPeriod } = columns;
  const trend = shareTrend(item.shareDelta, { positive: item.positive });
  const row = element('tr', `problem-table__row${selected ? ' is-selected' : ''}${item.positive ? ' problem-table__row--positive' : ''}`);
  row.dataset.problemKey = item.key;
  const head = element('th', 'problem-table__problem');
  head.setAttribute('scope', 'row');
  const button = element('button', 'problem-table__name');
  button.type = 'button';
  button.dataset.problemKey = item.key;
  button.setAttribute('aria-pressed', String(selected));
  button.setAttribute('aria-controls', SPOTLIGHT_ID);
  const few = item.count < FEW_COMPLAINTS;
  const damage = damageOf(item.negativeShare, base);
  /* Урон в имени строки — только там, где его колонка видна */
  const shareText = damage === null || !columns.analyst ? '' : `, урон ${formatImpact(-roundImpact(damage))}`;
  /* J-132: значения нет в прошлом периоде — «было —» без стрелки, а не «было 0» с ростом */
  const absent = item.previousCount === 0;
  const was = !Number.isFinite(item.previousCount) ? '' : absent ? ', в прошлом периоде не было' : `, было ${formatCount(item.previousCount)}`;
  button.setAttribute('aria-label', `${item.group ? `${item.group}: ` : ''}${nameOf(item)}. ${complaints(item.count)} за период${was}, ${formatShare(item.currentShare)}${absent ? '' : `, ${trend.label}`}${shareText}. ${comments(item.feed.length)}. Показать комментарии`);
  /* Название длиннее двух строк обрезается многоточием (на внутреннем span: у button clamp работает не везде) — целиком в подсказке */
  const label = element('span', 'problem-table__name-text', nameOf(item));
  label.title = nameOf(item);
  button.append(label);
  head.append(button);

  /*
    J-195: жалобы, «было» и доля — не одной строкой. Число жалоб крупно, «было N» — тише строкой под ним,
    период «было» — в подсказке; доля с треугольником — своей колонкой
  */
  const total = element('td', 'problem-table__count problem-table__total');
  const frequency = element('span', 'problem-table__stack');
  frequency.append(element('strong', null, formatCount(item.count)));
  if (Number.isFinite(item.previousCount)) {
    const previous = element('small', 'problem-table__was', `было ${absent ? '—' : formatCount(item.previousCount)}`);
    previous.title = absent ? 'В прошлом периоде этого значения не было' : `${item.positive ? 'Отзывов' : 'Жалоб'} за ${previousPeriod ? formatInterval(previousPeriod) : 'прошлый период'}`;
    frequency.append(previous);
  }
  total.append(frequency);
  const share = element('td', 'problem-table__count problem-table__share');
  /* J-136: без сравнения треугольник невидим, но место за ним остаётся — доли строк стоят в одну колонку */
  const arrowless = absent ? 'delta--no-arrow' : undefined;
  share.append(delta({ text: formatShare(item.currentShare), direction: trend.direction, tone: trend.tone, caption: absent ? 'в прошлом периоде не было' : trend.label,
    plain: true, triangle: true, className: arrowless }));

  const bySegment = new Map(item.segments.map(({ code, count }) => [segmentKey(code), count]));
  row.append(head, groupCell(item.group ?? null, { picked: groupPick, onGroup }), total, share);
  /*
    J-139, J-142: урон за период — в пунктах VOC со знаком минус, как у антидрайверов; доля негатива — в подсказке.
    J-129: при малом числе жалоб доля неустойчива — предупреждение в подсказке, подписи нет (J-136)
  */
  const damageCell = valueCell(damage === null ? null : formatImpact(-roundImpact(damage)), 'problem-table__count problem-table__damage');
  if (damage !== null) damageCell.title = [`Доля негатива ${formatNegative(item.negativeShare)}`, pointsCaption(item.negativeShare, base),
    few ? `меньше ${FEW_COMPLAINTS} жалоб — доля неустойчива` : ''].filter(Boolean).join('. ');
  if (columns.analyst) row.append(damageCell, heatCellOf(item));
  row.append(...columns.segments.map((code) => countCell(bySegment.get(code))));
  if (columns.os) {
    row.append(countCell(item.os.ios), versionCell(item.versions.ios, 'iOS', item.positive),
      countCell(item.os.and), versionCell(item.versions.and, 'Android', item.positive));
  }
  /*
    J-140: «Когда чаще» — до двух закономерностей; во сколько раз доля жалоб выше обычной — в подсказке.
    J-195: каждая закономерность — своей строкой, колонка по левому краю и отделена от соседней
  */
  /* Колонка «Есть ли закономерность?»: «мало жалоб» и «нет закономерности» — серым прочерком, причина — в подсказке */
  const pattern = !NO_PATTERN.has(item.peak.kind);
  const peak = pattern ? element('td', `problem-table__peak problem-table__peak--${item.peak.kind}`)
    : valueCell(null, `problem-table__peak problem-table__peak--${item.peak.kind}`);
  if (pattern) {
    const lines = element('span', 'problem-table__peak-lines');
    for (const line of item.peak.lines ?? [item.peak.label]) lines.append(element('span', null, line));
    if (item.peak.title) lines.title = `${item.peak.label}. ${item.peak.title}`;
    peak.append(lines);
  } else peak.title = item.peak.kind === 'few' ? `Меньше ${complaints(PEAK_RULE.minComplaints)} — закономерность не ищется` : 'Закономерности нет';
  if (columns.analyst) row.append(peak);
  /* J-142: динамика — после итога за период, правой частью таблицы */
  item.buckets.forEach((bucket, index) => {
    const cell = bucketCell(bucket, item.positive, columns.bucketGaps[index], columns.heatLevel, columns.metric);
    if (index === 0) cell.classList.add('problem-table__step--first');
    cell.dataset.step = String(index);
    row.append(cell);
  });
  row.addEventListener('click', onSelect);
  return row;
}

/*
  Колонка названий тянется ручкой у её правого края — как колонка названий тепловой карты антидрайверов (J-68):
  длинная проблематика читается целиком. Ширина — от исходной (токен --problem-name-flat) до NAME_WIDTH_MAX и не шире
  половины таблицы; между визитами — в localStorage как удобство зрителя. Стрелки — по 16 px, Home и двойной клик —
  исходная ширина, End — наибольшая
*/
const NAME_WIDTH_KEY = 'voc.problems.nameWidth';
export const NAME_WIDTH_MIN = 240;
export const NAME_WIDTH_MAX = 480;
const NAME_WIDTH_STEP = 16;
const NAME_DRAG_THRESHOLD = 3;
const nameWidth = { value: readNameWidth() };

function readNameWidth() {
  try {
    const stored = Number(globalThis.localStorage?.getItem(NAME_WIDTH_KEY));
    return Number.isFinite(stored) && stored > NAME_WIDTH_MIN ? Math.min(stored, NAME_WIDTH_MAX) : null;
  } catch {
    return null;
  }
}

function storeNameWidth(width) {
  try {
    if (width === null) globalThis.localStorage?.removeItem(NAME_WIDTH_KEY);
    else globalThis.localStorage?.setItem(NAME_WIDTH_KEY, String(width));
  } catch {
    /* Хранилище недоступно (приватное окно) — ширина живёт до перезагрузки */
  }
}

/** Ширина колонки названий в пределах: не уже исходной, не больше максимума и половины видимой таблицы. */
export function clampNameWidth(width, frameWidth = 0) {
  const ceiling = Math.max(NAME_WIDTH_MIN, Math.min(NAME_WIDTH_MAX, frameWidth > 0 ? Math.floor(frameWidth / 2) : NAME_WIDTH_MAX));
  return Math.round(Math.min(ceiling, Math.max(NAME_WIDTH_MIN, width)));
}

function applyNameWidth(table, resizer, width, frameWidth) {
  const shown = clampNameWidth(width ?? NAME_WIDTH_MIN, frameWidth);
  table.style.setProperty('--problem-name-width', shown === NAME_WIDTH_MIN ? '' : `${shown}px`);
  /* Прокрутке тоже: левое затухание начинается за закреплённой колонкой её текущей ширины */
  table.parentElement?.style.setProperty('--problem-name-width', shown === NAME_WIDTH_MIN ? '' : `${shown}px`);
  resizer.setAttribute('aria-valuenow', String(shown));
  resizer.setAttribute('aria-valuemax', String(clampNameWidth(Infinity, frameWidth)));
  resizer.setAttribute('aria-valuetext', `${shown} пикселей`);
  return shown;
}

function nameResizer(table) {
  const resizer = element('div', 'problem-table__resizer');
  resizer.setAttribute('role', 'separator');
  resizer.setAttribute('aria-orientation', 'vertical');
  resizer.setAttribute('aria-label', 'Ширина колонки названий');
  resizer.setAttribute('aria-valuemin', String(NAME_WIDTH_MIN));
  resizer.setAttribute('tabindex', '0');
  resizer.title = 'Потяните, чтобы увидеть названия длиннее. Двойной клик — исходная ширина';
  const frameWidth = () => table.parentElement?.getBoundingClientRect?.().width ?? 0;
  let shown = NAME_WIDTH_MIN;
  const set = (width) => {
    nameWidth.value = width === null ? null : clampNameWidth(width, frameWidth());
    shown = applyNameWidth(table, resizer, nameWidth.value, frameWidth());
  };
  /* Клик и выбор строки под ручкой не срабатывают: ручка — не часть строки */
  resizer.addEventListener('click', (event) => event.stopPropagation());
  resizer.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = shown;
    resizer.setPointerCapture?.(event.pointerId);
    resizer.dataset.dragging = '';
    let moved = false;
    const move = (moveEvent) => {
      const shift = moveEvent.clientX - startX;
      if (!moved && Math.abs(shift) < NAME_DRAG_THRESHOLD) return;
      moved = true;
      set(startWidth + shift);
    };
    const stop = () => {
      delete resizer.dataset.dragging;
      resizer.removeEventListener('pointermove', move);
      resizer.removeEventListener('lostpointercapture', stop);
      if (resizer.hasPointerCapture?.(event.pointerId)) resizer.releasePointerCapture(event.pointerId);
      if (moved) storeNameWidth(nameWidth.value);
    };
    resizer.addEventListener('pointermove', move);
    resizer.addEventListener('lostpointercapture', stop);
  });
  resizer.addEventListener('dblclick', () => {
    set(null);
    storeNameWidth(null);
  });
  resizer.addEventListener('keydown', (event) => {
    const next = { ArrowRight: shown + NAME_WIDTH_STEP, ArrowLeft: shown - NAME_WIDTH_STEP, Home: null, End: NAME_WIDTH_MAX }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    set(next);
    storeNameWidth(nameWidth.value);
  });
  /* Ширина таблицы известна после вставки: применяется в следующем кадре, сохранённая — и сразу */
  shown = applyNameWidth(table, resizer, nameWidth.value, 0);
  globalThis.requestAnimationFrame?.(() => { shown = applyNameWidth(table, resizer, nameWidth.value, frameWidth()); });
  return resizer;
}

function tableHead(context, columns) {
  const head = element('thead');
  const row = element('tr');
  const th = (text, title) => {
    const cell = element('th', 'problem-table__head', text);
    cell.setAttribute('scope', 'col');
    if (title) cell.title = title;
    return cell;
  };
  const { groupHead, groupTitle, nameHead, nameTitle } = grouping();
  /* J-521: сортировка — кнопкой в шапке колонки, у активной — треугольник направления и aria-sort */
  const sortable = (text, key, name, title) => {
    const cell = th(null, title);
    const direction = problemSort.key === key ? problemSort.direction : null;
    cell.append(sortButton({ label: text, name, direction, next: nextProblemSort(problemSort, key).direction, onSort: () => columns.onSort(key) }));
    if (direction) cell.setAttribute('aria-sort', direction === 'asc' ? 'ascending' : 'descending');
    return cell;
  };
  /* J-142: строка над шапкой — две части таблицы: итог «За период» и «Динамика»; разделитель — у первого шага */
  const parts = element('tr', 'problem-table__parts');
  const part = (text, span, className) => {
    const cell = element('th', `problem-table__part${className ? ` ${className}` : ''}`, text);
    cell.setAttribute('scope', 'colgroup');
    cell.colSpan = span;
    return cell;
  };
  /* Название и группа — без подписи части; итог — жалобы, доля, урон, сегменты, ОС с версиями и «Когда чаще» */
  const summarySpan = 2 + 2 + (columns.analyst ? 3 : 0) + columns.segments.length + (columns.os ? 4 : 0);
  /*
    Над названием — закреплённая ячейка того же фона, что колонка под ней: подписи частей при горизонтальной прокрутке
    уходят под неё, а не проезжают поверх названий; над группой — пустая обычная ячейка
  */
  /*
    Над одним шагом (месяц по месяцам) подписи группы нет — название в подсказке: даже «Динамика» шире колонки шага
    и раздвинула бы её; один шаг и так равен итогу за период
  */
  const dynamicsCaption = `Динамика · ${DYNAMICS[columns.metric].label.toLowerCase()} ${stepNote(selectedScale, STEP_FIT_REASON[groupStepFit.from] ?? '')}`;
  const dynamicsPart = part(columns.buckets.length > 1 ? dynamicsCaption : '', columns.buckets.length, 'problem-table__part--steps');
  if (columns.buckets.length === 1) dynamicsPart.title = dynamicsCaption;
  parts.append(part('', 1, 'problem-table__part--lead'), part('', 1), part('За период', summarySpan - 2), dynamicsPart);
  head.append(parts);
  /* Шапки названия и группы — с источником классификации: разметка или категория из выгрузки */
  const hint = selectedCut === 'categoryPair' ? CLASSIFICATION_HINTS.dko : CLASSIFICATION_HINTS.labeling;
  const nameCell = sortable(nameHead, 'value', `${nameHead} ${valueSortBasis(columns.analyst)}`, `${nameTitle ?? nameHead}. ${hint}`);
  nameCell.append(columns.resizer);
  /* Шапка группы — по левому краю, над значениями: значения группы стоят у названий */
  const groupCell = sortable(groupHead, 'group', `${groupHead} по частотности`, `${groupTitle}. ${hint}`);
  groupCell.classList.add('problem-table__group-head');
  row.append(nameCell, groupCell);
  /* J-139: «было» — за какой период. J-195: период — в подсказке шапки и «было», а не второй строкой шапки */
  const was = columns.previousPeriod ? `было — за ${formatInterval(columns.previousPeriod)}` : null;
  /* J-348: при выбранном накале или тоне числитель — жалобы выбора, база — весь срез: так и названо в подсказках шапки */
  const zoneBase = columns.tilePick ? `. ${PICK_BASE}` : '';
  row.append(th('Жалоб', `Жалоб за период${was ? `; ${was}` : ''}${zoneBase ? `. Только жалобы: ${pickName(columns.tilePick)}` : ''}`),
    th('Доля', `Доля жалоб — от кейсов с обратной связью, где проблема выявлена: без недозвонов, «без категории» и «Невозможно выделить проблему». Треугольник — изменение доли к прошлому периоду${zoneBase}`));
  const coverage = columns.coverage === null ? '' : `. Размечено ${formatNegative(columns.coverage)} оценок 1–4`;
  if (columns.analyst) {
    const damageHead = th('Урон', `${DAMAGE_TITLE}${coverage}${zoneBase}`);
    damageHead.append(...betaMark());
    row.append(damageHead, sortable('Накал', 'heat', 'Накал по доле накалённых', `Доля накалённых: выраженный и острый. ${HEAT_RULE}. При сортировке проблемы, где комментариев с негативным тоном меньше ${HEAT_MIN_NEGATIVE}, — в конце${columns.labelledSince ? `. ${columns.labelledSince}` : ''}${zoneBase ? '. При выбранном накале или тоне — накалённые жалобы выбора от всех размеченных комментариев проблемы' : ''}`));
  }
  for (const code of columns.segments) row.append(th(code, context.label('segment', code)));
  if (columns.os) {
    const versionHead = (os) => th(`Версия ${os}`, `Частая версия ${os} в жалобах проблемы. Круг — её доля среди жалоб проблемы с ${os}: закрашенная часть — доля`);
    row.append(th('iOS'), versionHead('iOS'), th('Android'), versionHead('Android'));
  }
  /* J-139: колонки «Частый триггер» нет — по просьбе заказчика */
  const peakHead = th(PATTERN_HEAD, `Доля жалоб в день недели, часть месяца или конкретную дату против среза: от ${PEAK_RULE.minComplaints} жалоб, перекос от ${formatNumber(PEAK_RULE.ratio, 1)} раза, у даты — от ${formatNumber(PEAK_RULE.dateRatio, 1)} раза. Время опроса в закономерность не входит. Прочерк — меньше ${complaints(PEAK_RULE.minComplaints)} или закономерности нет`);
  peakHead.classList.add('problem-table__peak-head');
  if (columns.analyst) row.append(peakHead);
  columns.buckets.forEach((bucket, index) => {
    const cell = th(headCaption(bucket), `${DYNAMICS[columns.metric].of} за ${bucketCaption(bucket)}`);
    /* Шапка шага — той же ширины, что колонка пилюль, подпись по центру в строку */
    cell.classList.add('problem-table__step');
    if (index === 0) cell.classList.add('problem-table__step--first');
    cell.dataset.step = String(index);
    row.append(cell);
  });
  head.append(row);
  return head;
}

/* Отзыв (цитаты карточки и лента «Эмоций»): звёзды, пометка «Фрагмент экспертизы», если цитата разметки взята из экспертизы, а не из комментария клиента */
export const EXPERTISE_QUOTE = 'Фрагмент экспертизы';
export function feedEntry(entry, label, { copy = true } = {}) {
  const node = element('article', 'verbatim-feed__item');
  const text = element('p', 'verbatim-feed__quote', quoted(entry.comment));
  const badge = entry.expertise ? [element('p', 'verbatim-feed__kind', EXPERTISE_QUOTE)] : [];
  const source = element('p', 'verbatim-feed__source');
  const date = element('time', null, [formatDate(entry.date), entry.time].filter(Boolean).join(' '));
  date.setAttribute('datetime', entry.time ? `${entry.date}T${entry.time}` : entry.date);
  source.append(date, ' · ', segmentCode(entry.segment, label));
  const device = [entry.os, entry.version && `версия ${entry.version}`].filter(Boolean).join(' ');
  const details = [pinsText(entry), device, entry.products.join(', '), entry.triggers.join(', ')].filter(Boolean);
  for (const part of details) source.append(' · ', part);
  const stars = reviewStars(entry.rating);
  node.append(copy ? feedTop(stars, entry, [date.textContent, entry.segment ?? 'без сегмента', ...details]) : stars, ...badge, text, source);
  return node;
}

/* Звёзды и «Скопировать отзыв»: в буфер уходит то же, что видно у цитаты */
function feedTop(stars, entry, caption) {
  const top = element('div', 'verbatim-feed__top');
  top.append(stars, copyButton({
    label: `Скопировать отзыв: ${[caption[0], entry.segment].filter(Boolean).join(', ')}`,
    className: 'verbatim-table__copy', iconName: 'copy',
    text: () => [quoted(entry.comment), ...(entry.expertise ? [EXPERTISE_QUOTE] : []), [`Оценка ${entry.rating}`, ...caption].join(' · ')].join('\n'),
  }));
  return top;
}

/* U-pin и X-pin различаются форматом — подпись одна на оба */
function pinsText({ uPin, xPin }) {
  const pins = [uPin, xPin].filter(Boolean);
  return pins.length ? `${pins.length > 1 ? 'Пины' : 'Пин'} ${pins.join(' / ')}` : null;
}

/* J-121: лента группы — комментарии всех её значений, каждая оценка один раз, свежие сверху, как у значения */
const feedOrder = (left, right) => right.date.localeCompare(left.date) || left.rating - right.rating || left.id.localeCompare(right.id);

/*
  J-128: группы для списка слева — по числу жалоб (уникальные оценки, а не сумма значений); «Без ФО» / «Без группы» —
  после групп жалоб, «Позитив» — последней: это не жалобы (J-123). J-129: доля негатива группы — по её уникальным оценкам
*/
function sideGroups(cards) {
  const byGroup = new Map();
  for (const item of cards) {
    if (!byGroup.has(item.group)) byGroup.set(item.group, { name: item.group, items: [], rows: new Set(), feed: new Map() });
    const group = byGroup.get(item.group);
    group.items.push(item);
    for (const row of item.rows) group.rows.add(row);
    for (const entry of item.feed) group.feed.set(entry.id, entry);
  }
  const none = grouping().none;
  return [...byGroup.values()]
    .sort((left, right) => (left.name === POSITIVE_GROUP) - (right.name === POSITIVE_GROUP)
      || (left.name === none) - (right.name === none) || right.rows.size - left.rows.size || left.name.localeCompare(right.name, 'ru'))
    .map(({ name, items, rows, feed }) => ({
      name, items, rows, count: rows.size, positive: name === POSITIVE_GROUP,
      entry: { key: groupKey(name), name, group: null, isGroup: true, feed: [...feed.values()].sort(feedOrder) },
    }));
}

/* Сводка выбранной проблемы: число жалоб с «было», доля с треугольником, у аналитика — урон */
function spotlightFigures(item, columns, base) {
  const figures = element('dl', 'problem-spotlight__figures');
  const figure = (term, value, badges = []) => {
    const wrap = element('div', 'problem-spotlight__figure');
    const definition = element('dd', 'problem-spotlight__value');
    definition.append(...value);
    const name = element('dt', 'problem-spotlight__term', term);
    name.append(...badges);
    wrap.append(name, definition);
    figures.append(wrap);
  };
  const absent = item.previousCount === 0;
  const was = !Number.isFinite(item.previousCount) ? [] : [element('small', 'problem-spotlight__was', absent ? 'в прошлом периоде не было' : `было ${formatCount(item.previousCount)}`)];
  figure(item.positive ? 'Отзывов' : 'Жалоб', [element('strong', null, formatCount(item.count)), ...was]);
  const trend = shareTrend(item.shareDelta, { positive: item.positive });
  figure('Доля', [delta({ text: formatShare(item.currentShare), direction: trend.direction, tone: trend.tone,
    caption: absent ? 'в прошлом периоде не было' : trend.label, plain: true, triangle: true, className: absent ? 'delta--no-arrow' : undefined })]);
  const damage = damageOf(item.negativeShare, base);
  /* Урон по проблематикам — с той же меткой «бета», что у колонки и таба */
  if (columns.analyst && damage !== null) figure('Урон', [element('strong', null, formatImpact(-roundImpact(damage)))], betaMark());
  return figures;
}

/* J-521: динамика выбранной проблемы — столбиками, число над каждым в потоке — верхние значения не обрезаются */
/* Подписей значений — не больше восьми, шагов — не больше пяти: иначе в колонке слипаются; остальные — в подсказке столбика */
const SPOTLIGHT_VALUES = 8;
const SPOTLIGHT_LABELS = 5;
const labelledStep = (count) => {
  const every = Math.ceil((count - 1) / (SPOTLIGHT_LABELS - 1));
  return (index) => count <= SPOTLIGHT_LABELS || index === count - 1 || (index % every === 0 && count - 1 - index >= every / 2);
};
function spotlightTrend(item, columns) {
  const values = trendValues(item, columns.metric, columns.bucketGaps);
  if (!values.some(Number.isFinite)) return null;
  const valued = labelledColumns(values, SPOTLIGHT_VALUES);
  const labelled = labelledStep(columns.buckets.length);
  const wrap = element('figure', 'problem-spotlight__trend');
  const caption = `${DYNAMICS[columns.metric].label} по ${selectedScale === 'month' ? 'месяцам' : 'неделям'}`;
  const titles = item.buckets.map((bucket, index) => stepTitle(columns.buckets[index], bucket, values[index], columns.metric));
  const chart = columnBars(values, { tone: trendTone(item.positive, columns.metric),
    label: (value, index) => (value === null || !valued.has(index) ? null : stepText(value, columns.metric)),
    axis: columns.buckets.map((bucket, index) => (labelled(index) ? headCaption(bucket) : '')), title: (index) => titles[index] });
  chart.setAttribute('aria-hidden', 'true');
  wrap.append(element('figcaption', 'problem-spotlight__caption', caption), chart, element('p', 'visually-hidden', titles.join('; ')));
  return wrap;
}

/* Жалоба без текста клиента входит в «Жалоб», но цитаты не даёт; среди цитат есть фрагмент экспертизы — это не комментарий (D-05) */
function quoteCoverage({ feed, count, positive }) {
  if (feed.length >= count) return comments(feed.length);
  const subject = feed.some(({ expertise }) => expertise) ? 'цитата' : 'комментарий';
  const total = plural(count, positive ? ['отзыва', 'отзывов', 'отзывов'] : ['жалобы', 'жалоб', 'жалоб']);
  return `${subject} есть у ${formatCount(feed.length)} из ${formatCount(count)} ${total}`;
}

/*
  Карточка выбранной проблемы над таблицей (вместо ленты справа): слева — название, сводка и динамика с точными
  значениями, справа — цитаты, свежие сверху, порциями. Выбор строки меняет только её
*/
/* J-125: сверху служебная строка «группа · N комментариев», под ней название целиком */
function spotlightTitle(item) {
  const title = element('p', 'verbatim-feed__title problem-spotlight__title');
  title.append(element('small', null, [item.group, quoteCoverage(item)].filter(Boolean).join(' · ')), element('span', null, nameOf(item)));
  return title;
}

function reviewsButton(item, onReviews) {
  const button = element('button', 'problem-spotlight__reviews', 'Открыть отзывы');
  button.type = 'button';
  button.setAttribute('aria-label', `Открыть отзывы: ${nameOf(item)}`);
  button.addEventListener('click', () => onReviews(item));
  return button;
}

function spotlightSummary(item, { columns, base, onReviews }) {
  const summary = element('div', 'problem-spotlight__summary');
  summary.append(...[spotlightTitle(item), spotlightFigures(item, columns, base), spotlightTrend(item, columns),
    reviewsButton(item, onReviews)].filter(Boolean));
  return summary;
}

function spotlightSection(item, className) {
  const panel = element('section', className);
  panel.setAttribute('id', SPOTLIGHT_ID);
  panel.setAttribute('aria-label', `Выбранная проблема: ${nameOf(item)}`);
  return panel;
}

const noQuotes = (className) => statusPanel(className, { title: 'Комментариев с текстом нет', look: 'quiet' });

/* Страница роли: справа от таблицы — сводка выбранной проблемы и под ней её цитаты */
function spotlightSide(item, options, context) {
  const panel = spotlightSection(item, 'problem-spotlight problem-spotlight--side');
  panel.append(spotlightSummary(item, options), quoteColumn(item, context));
  return panel;
}

/* Цитаты под сводкой — списком со своей вертикальной прокруткой, свежие сверху, вместо «Показать ещё» */
export function quoteColumn(item, context) {
  if (!item.feed.length) return noQuotes('problem-spotlight__empty');
  const list = element('div', 'verbatim-feed__list problem-side__quotes scroll-area');
  list.tabIndex = 0;
  list.setAttribute('role', 'region');
  list.setAttribute('aria-label', `Комментарии: ${nameOf(item)}`);
  let shown = 0;
  const more = () => {
    list.append(...item.feed.slice(shown, shown + QUOTES_PAGE).map((entry) => feedEntry(entry, context.label)));
    shown = Math.min(shown + QUOTES_PAGE, item.feed.length);
  };
  /* До конца списка меньше его высоты — дописываем; короткие цитаты не дают прокрутки, поэтому и при раскладке и смене высоты */
  const fill = () => {
    while (shown < item.feed.length && list.scrollHeight - list.scrollTop - list.clientHeight < list.clientHeight) more();
  };
  more();
  list.addEventListener('scroll', fill, { passive: true });
  if (typeof ResizeObserver === 'function') {
    let seen = false;
    const observer = new ResizeObserver(() => {
      if (list.isConnected) seen = true;
      else if (seen) return observer.disconnect();
      fill();
    });
    observer.observe(list);
  }
  return list;
}

function spotlightPanel(item, state, context, options) {
  const panel = spotlightSection(item, 'problem-spotlight');
  const summary = spotlightSummary(item, options);
  const quotes = element('div', 'problem-spotlight__quotes');
  quotes.setAttribute('aria-label', `Комментарии: ${nameOf(item)}`);
  quotes.setAttribute('role', 'group');
  const list = element('div', 'verbatim-feed__list problem-spotlight__list');
  const actions = element('div', 'verbatim-problems__actions');
  const paint = () => {
    list.replaceChildren(...item.feed.slice(0, state.feedShown).map((entry) => feedEntry(entry, context.label)));
    if (!item.feed.length) list.append(noQuotes('problem-spotlight__empty'));
    actions.replaceChildren(...pagingButtons({
      shown: state.feedShown, total: item.feed.length, page: FEED_PAGE,
      moreClass: 'verbatim-feed__more', collapseClass: 'verbatim-feed__collapse',
      moreLabel: `Показать ещё комментарии: ${nameOf(item)}`, collapseLabel: `Скрыть дополнительные комментарии: ${nameOf(item)}`,
      onMore: () => {
        const firstNew = state.feedShown;
        state.feedShown += FEED_PAGE;
        paint();
        list.children[firstNew]?.setAttribute('tabindex', '-1');
        return list.children[firstNew];
      },
      /* «Скрыть» убирает цитаты над кнопкой: кнопка остаётся под указателем, страница не прыгает */
      onCollapse: () => {
        keepPagePosition(actions, () => {
          state.feedShown = FEED_PAGE;
          paint();
        });
        return actions.querySelector('.verbatim-feed__more');
      },
    }));
  };
  paint();
  quotes.append(list, actions);
  panel.append(summary, quotes);
  return panel;
}

const withoutRepeats = (rows) => [...new Set(rows)];

/* Вид «Отзывы» — строки того же среза, что сводка: выбор плитки, группы и проблемы сужает оба вида и виден чипами */
function reviewRows(state, { cards, current }) {
  if (state.problem !== null) return cards.find(({ key }) => key === state.problem).rows;
  if (state.groupPick !== null) return withoutRepeats(filterByGroup([...cards, ...cards.withoutQuotes], state.groupPick).flatMap((card) => card.rows));
  return state.tilePick === null ? current : current.filter(pickMatch(state.tilePick));
}

function reviewsView(context, state, { cards, current, driver, chips }) {
  const problem = cards.find(({ key }) => key === state.problem);
  const rows = buildVerbatimRows(reviewRows(state, { cards, current }), context.verbatim.data, context.reference);
  const toolbar = element('div', 'problem-toolbar');
  const content = element('div', 'problem-reviews');
  if (!rows.length) {
    toolbar.append(...chips);
    content.append(toolbar, unavailable('Нет отзывов с текстом', 'В выбранном срезе нет комментариев и экспертизы.'));
    return { content, actions: [] };
  }
  const { nameHead, groupHead } = grouping();
  const { content: table, search, download } = detailTable(rows, context, state.reviews, {
    name: problem ? 'Отзывы по проблеме' : 'Отзывы',
    parameters: [
      ...(problem ? [[nameHead, nameOf(problem)]] : []),
      ...(problem?.group || state.groupPick !== null ? [[groupHead, problem?.group ?? state.groupPick]] : []),
      ...(state.tilePick ? [['Только отзывы', pickName(state.tilePick)]] : []),
      ...driverParameter(context, driver),
    ],
  });
  search.classList.add('problem-search');
  toolbar.append(search, ...chips, element('p', 'problem-toolbar__hint', 'Фильтры и сортировка — в заголовках колонок'));
  content.append(toolbar, table);
  return { content, actions: [download] };
}

const SKELETON_ENTRY = { comment: '\u00a0', date: '2026-01-01', rating: 3, segment: '\u00a0', products: [], triggers: [] };

/* Скелет — та же раскладка со скрытым содержимым: карточка выбранной проблемы с цитатами и таблица первой порции */
function skeleton(split = false) {
  const content = element('div', 'problem-view');
  content.setAttribute('aria-hidden', 'true');
  const spotlight = element('section', `problem-spotlight problem-spotlight--skeleton${split ? ' problem-spotlight--side' : ''}`);
  const summary = element('div', 'problem-spotlight__summary');
  summary.append(element('p', 'verbatim-feed__title', '\u00a0'), element('div', 'problem-spotlight__trend'));
  const entries = element('div', `verbatim-feed__list ${split ? 'problem-side__quotes' : 'problem-spotlight__list'}`);
  for (let index = 0; index < FEED_PAGE; index += 1) entries.append(feedEntry(SKELETON_ENTRY, (dimension, code) => code, { copy: false }));
  if (split) spotlight.append(summary, entries);
  else {
    const quotes = element('div', 'problem-spotlight__quotes');
    quotes.append(entries);
    spotlight.append(summary, quotes);
  }
  const table = element('table', 'problem-table problem-table--skeleton');
  const body = element('tbody');
  for (let index = 0; index < PROBLEM_PAGE; index += 1) {
    const row = element('tr', 'problem-table__row');
    row.append(element('td', null, '\u00a0'));
    body.append(row);
  }
  table.append(body);
  const column = element('div', 'verbatim-problems__list');
  if (split) column.append(splitLayout(table, slot('problem-view__spotlight', spotlight)));
  else column.append(spotlight, table);
  content.append(column);
  return content;
}

function slot(className, child) {
  const node = element('div', className);
  node.append(child);
  return node;
}

/* Страница роли: таблица с кнопками слева, сводка выбранной проблемы справа */
function splitLayout(main, side) {
  const grid = element('div', 'problem-view__split');
  const left = element('div', 'problem-view__main');
  left.append(...[main].flat());
  grid.append(left, side);
  return grid;
}

/*
  J-348: ряд плиток-сводок над таблицей («Для аналитика») вместо полосы зон накала — «Накал», «Обзвон», «Эмоции».
  Плитка — заголовок, главное число и мини-визуализация, нейтральным приглушённым тоном: цветом на дашборде — только
  средний VOC и урон; негатив в кольце эмоций — приглушённым тоном негатива. Столбик накала и сегмент тона сужают
  «Топ проблем» и цитаты (один выбор на ряд, повторное нажатие снимает); «Обзвон» ведёт к «Статистике обзвона»
*/
export const PICK_BASE = 'При выбранном накале или тоне — жалобы выбора от всех оценок среза';
export const TONE_NAMES = { negative: 'Негатив', neutral: 'Нейтрально', positive: 'Позитив' };
const TONE_ORDER = ['negative', 'neutral', 'positive'];
export const pickMatch = (pick) => (pick.zone !== undefined
  ? (row) => inHeatZone(row, pick.zone)
  : (row) => emotionTone(row.emotion ?? null) === pick.tone);
export const pickName = (pick) => (pick.zone !== undefined ? `накал ${quoted(INTENSITY_LABELS[pick.zone])}` : `тон ${quoted(TONE_NAMES[pick.tone])}`);
const samePick = (left, right) => Boolean(left && right && left.zone === right.zone && left.tone === right.tone);

function summaryTile(name, title, hint) {
  const node = element('section', `problem-tile problem-tile--${name}`);
  node.setAttribute('aria-label', title);
  /* Шапка — как у карточек шапки страницы: заголовок ролью --type-title в строке --space-6 */
  const head = element('div', 'problem-tile__head');
  const heading = element('h3', 'problem-tile__title', title);
  heading.title = hint;
  head.append(heading);
  node.append(head);
  return node;
}
const tileEmpty = (node, text) => {
  node.append(statusPanel('problem-tile__empty', { title: text, look: 'quiet' }));
  return node;
};

function pickButton(block, context, state, pick, className, label) {
  const button = element('button', className);
  button.type = 'button';
  button.dataset.pick = pick.zone !== undefined ? `zone-${pick.zone}` : `tone-${pick.tone}`;
  const selected = samePick(state.tilePick, pick);
  button.setAttribute('aria-pressed', String(selected));
  button.setAttribute('aria-label', `${label}. ${selected ? 'Снять выбор' : 'Показать в топе и цитатах только их'}`);
  button.title = label;
  button.addEventListener('click', () => {
    state.tilePick = selected ? null : pick;
    rerenderInPlace(block, context);
    block.element.querySelector(`.problem-tiles [data-pick='${button.dataset.pick}']`)?.focus();
  });
  return button;
}

/*
  «Накал»: строки накала негативного тона словами — «Нет / Слабый / Выраженный / Острый» — подпись, полоса по числу
  жалоб, число (как воронка «Обзвона»); строка — кнопка выбора. Внизу — доля накалённых (выраженный и острый)
*/
function heatTile(block, context, state, rows) {
  const node = summaryTile('heat', 'Накал', `Жалобы с негативным тоном по накалу: ${INTENSITY_LABELS.map((label) => label.toLowerCase()).join(', ')}; нажатие сужает топ и цитаты. Доля накалённых: выраженный и острый. ${HEAT_RULE}`);
  const heat = heatOf(rows);
  const { zones } = heatZones(rows);
  if (!heat) return tileEmpty(node, 'Эмоции не размечены');
  const bars = element('div', 'problem-tile__funnel');
  const max = Math.max(1, ...zones.map(({ count }) => count));
  for (const { zone, count } of zones) {
    const button = pickButton(block, context, state, { zone }, 'problem-tile__step problem-tile__bar', `${INTENSITY_LABELS[zone]} накал (${INTENSITY_HINTS[zone]}): ${complaints(count)}`);
    button.disabled = !count;
    button.style.setProperty('--bar-level', String(Math.round((count / max) * 100) / 100));
    button.append(element('span', 'problem-tile__step-label problem-tile__bar-label', INTENSITY_LABELS[zone]), element('span', 'problem-tile__step-bar'), element('span', 'problem-tile__step-value', formatCount(count)));
    bars.append(button);
  }
  node.append(bars);
  const share = heat.share === null ? `${formatCount(heat.sharp)} из ${formatCount(heat.labelled)}` : formatShare(heat.share);
  node.append(element('p', 'problem-tile__top problem-tile__value', `Накалённых: ${share}`));
  return node;
}

/*
  «Обзвон»: воронка по убыванию от базы — оценки 1–3 = 100 %, попытки и успешные — доли от неё; у успешных в скобках
  второстепенно — доля от попыток. Ступени и доли от предыдущей — `callFunnel` из core/call-stats.js (как в «Статистике
  обзвона»), своего счёта нет: успешные от 1–3 — частное двух его ступеней. Подробно — карточка «Статистика обзвона»
*/
const FUNNEL_LABELS = { negative: 'Оценки 1–3', attempts: 'Попытки', success: 'Успешные' };
function callTile(context, rows) {
  const node = summaryTile('calls', 'Обзвон', 'Сниженные оценки 1–3 — база 100 %; попытки звонка (экспертиза УИУКО) и успешные звонки — доли от неё. Поля «звонок» в выгрузке нет — попытка определяется по экспертизе');
  const { total } = callStats(rows, context.verbatim.data, context.period, context.periodControl?.manifestPeriod ?? context.period);
  if (!total.attempts) return tileEmpty(node, 'Нет данных обзвона');
  const funnel = element('div', 'problem-tile__funnel');
  const steps = Object.fromEntries(callFunnel(total).steps.map((step) => [step.key, step]));
  const base = steps.negative;
  const shown = [
    { ...base, fromBase: 100 },
    { ...steps.attempts, fromBase: steps.attempts.step.share },
    { ...steps.success, fromBase: base.share ? (steps.success.share * 100) / base.share : null, note: steps.success.step },
  ];
  for (const step of shown) {
    const row = element('div', 'problem-tile__step');
    row.title = `${FUNNEL_LABELS[step.key]}: ${formatCount(step.count)}`;
    row.style.setProperty('--bar-level', String(Math.round(step.fromBase ?? 0) / 100));
    const value = element('span', 'problem-tile__step-value', formatShare(step.fromBase));
    if (step.note) value.append(' ', element('span', 'problem-tile__step-note', `(${formatShare(step.note.share)} от ${step.note.of})`));
    row.append(element('span', 'problem-tile__step-label', FUNNEL_LABELS[step.key]), element('span', 'problem-tile__step-bar'), value);
    funnel.append(row);
  }
  node.append(funnel);
  /* J-?: «Статистика обзвона» в разработке — у продакта её нет, и ссылки на неё тоже (core/features.js) */
  if (!blockShown('call-stats', context.developer)) return node;
  const more = element('button', 'problem-tile__details', 'Подробно');
  more.type = 'button';
  more.setAttribute('aria-label', 'Статистика обзвона по месяцам — выше на странице');
  more.addEventListener('click', () => document.querySelector('.card--call-stats')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  node.append(more);
  return node;
}

/*
  «Эмоции»: тон размеченных комментариев таблицы — компонент «Дней относительно плана» (ringLegend): слева точки с
  долями, справа градиентное кольцо. Строка легенды — кнопка выбора тона; ниже — три частые негативные эмоции
*/
const TONE_RING = { negative: { status: 'below', tone: 'negative' }, neutral: { status: 'in', tone: 'plan-in' }, positive: { status: 'above', tone: 'positive' } };
function emotionTile(block, context, state, rows) {
  /* J-?: отсылка к блоку «Эмоции» — только где он виден: в разработке у продакта его нет */
  const hint = 'Тон размеченных комментариев таблицы: негатив, нейтрально, позитив. Строка легенды сужает топ и цитаты.';
  const node = summaryTile('emotions', 'Эмоции', blockShown('emotions', context.developer)
    ? `${hint} Точные эмоции — в блоке «Эмоции» выше: они размечены с меньшей уверенностью` : hint);
  const counts = Object.fromEntries(TONE_ORDER.map((tone) => [tone, 0]));
  const emotions = new Map();
  for (const row of rows) {
    const tone = emotionTone(row.emotion ?? null);
    if (tone === null) continue;
    counts[tone] += 1;
    if (tone === 'negative') emotions.set(row.emotion, (emotions.get(row.emotion) ?? 0) + 1);
  }
  const total = TONE_ORDER.reduce((sum, tone) => sum + counts[tone], 0);
  if (!total) return tileEmpty(node, 'Эмоции не размечены');
  const parts = TONE_ORDER.map((tone) => ({ ...TONE_RING[tone], key: tone, caption: TONE_NAMES[tone], value: counts[tone], count: formatShare((counts[tone] / total) * 100) }));
  node.append(ringLegend(parts, {
    row: (part) => {
      const button = pickButton(block, context, state, { tone: part.key }, 'problem-tile__tone', `${part.caption}: ${comments(part.value)}, ${part.count}`);
      button.disabled = !part.value;
      return button;
    },
  }));
  const top = [...emotions].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], 'ru')).slice(0, 3).map(([emotion]) => emotion);
  if (top.length) node.append(element('p', 'problem-tile__top', `Чаще: ${top.join(', ')}`));
  return node;
}

function summaryTiles(block, context, state, { complaintRows, cardRows, current }) {
  const tiles = element('div', 'problem-tiles');
  tiles.append(heatTile(block, context, state, complaintRows), callTile(context, current), emotionTile(block, context, state, cardRows));
  /* Период шапки раньше разметки — подпись под рядом: месяцы без разметки не считаются накалом «Нет» */
  const since = emotionsNoteFor(context);
  if (!since) return tiles;
  const wrap = element('div', 'problem-tiles-wrap');
  wrap.append(tiles, element('p', 'problem-tiles__since', since));
  return wrap;
}

function unavailable(title, detail) {
  return statusPanel('verbatim-unavailable', { title, detail });
}

/* Тексты прямой речи грузятся отдельно: до них — скелетон, при ошибке — состояние ошибки */
function waitingForTexts(block, context, head) {
  if (context.verbatim.status === 'idle') context.requestVerbatim();
  if (context.verbatim.status === 'idle' || context.verbatim.status === 'loading') {
    head();
    block.setState(LOADING, skeleton(isSideBySide(context)));
    return true;
  }
  if (context.verbatim.status === 'error') {
    block.setState(ERROR, context.verbatim.error);
    return true;
  }
  return false;
}

/* Чипы вида «Отзывы»: плитки и выбранной строки сводки там нет, поэтому сужение называет чип */
function problemChip(item, onClear) {
  const { nameHead } = grouping();
  return selectionChip({ caption: nameHead, value: nameOf(item), action: 'problem-clear', label: `Показать все отзывы, снять выбор: ${nameOf(item)}`,
    title: `Только отзывы: ${nameOf(item)}`, onClear });
}

function pickChip(pick, onClear) {
  return selectionChip({ caption: 'Только', value: pickName(pick), action: 'pick-clear', label: `Снять выбор: ${pickName(pick)}`, onClear });
}

/* Чип фильтра по группе в шапке карточки: что сужает таблицу и цитаты; клик снимает (по образцу чипа антидрайвера) */
function groupChip(group, onClear) {
  const { groupHead, groupTitle } = grouping();
  return selectionChip({
    caption: groupHead,
    value: group,
    action: 'group-clear',
    label: `Снять фильтр по группе: ${groupTitle.toLowerCase()} ${group}`,
    title: `В топе проблем и цитатах только: ${group}`,
    onClear,
  });
}

/*
  Порядок строк — по problemSort. «Позитив» — после жалоб (J-123), «Без ФО» / «Без группы» — после групп жалоб, в обоих
  направлениях. По возрастанию — устойчивая сортировка, а не разворот: равные стоят в прежнем порядке
*/
function problemOrder(cards, analyst) {
  const base = cards.negative?.base ?? null;
  /* J-142: главная метрика разреза: у ДКО — урон (на главной его не видно — там жалобы), у ФО и проблематики — жалобы */
  const rankDamage = (item) => damageOf(item.negativeShare, base) ?? -1;
  const byDamage = selectedCut === 'categoryPair' && analyst;
  const frequency = (left, right) => (byDamage ? rankDamage(left) - rankDamage(right) : 0) || left.count - right.count;
  const complaintCards = cards.filter((item) => !item.positive);
  if (byDamage) complaintCards.sort((left, right) => frequency(right, left));
  const praise = cards.filter((item) => item.positive);
  const sign = problemSort.direction === 'asc' ? 1 : -1;
  const byValue = (left, right) => sign * frequency(left, right);
  /* Группы — по числу уникальных жалоб (sideGroups) */
  const pinned = (name) => name === grouping().none;
  const groupNames = sideGroups(complaintCards).map(({ name }) => name);
  const ranked = sign > 0 ? [...groupNames.filter((name) => !pinned(name)).reverse(), ...groupNames.filter(pinned)] : groupNames;
  const groupRank = new Map(ranked.map((name, index) => [name, index]));
  const byGroup = (left, right) => groupRank.get(left.group) - groupRank.get(right.group) || byValue(left, right);
  /* J-348: накал — по доле накалённых; без доли (мало негатива или нет разметки) — в конце, там по числу накалённых и жалоб */
  const heatShare = (item) => item.heat?.share ?? null;
  const byHeat = (left, right) => (heatShare(left) === null) - (heatShare(right) === null)
    || sign * ((heatShare(left) ?? 0) - (heatShare(right) ?? 0) || (left.heat?.sharp ?? -1) - (right.heat?.sharp ?? -1) || left.count - right.count);
  const compare = problemSort.key === 'group' ? byGroup : problemSort.key === 'heat' && analyst ? byHeat : byValue;
  const ordered = () => [...complaintCards].sort(compare).concat(praise);
  return { base, complaintCards, ordered };
}

function problemColumns(context, { cards, complaintCards, buckets, previous, compared, base }) {
  const columns = {
    /* Период шапки раньше разметки эмоций — подпись в подсказке «Накала»; месяц начала отдаёт контекст, иначе — по данным */
    labelledSince: emotionsNoteFor(context),
    analyst: Boolean(context.analyst),
    metric: shownDynamics(context),
    segments: context.analyst ? segmentColumns(cards) : [],
    os: Boolean(context.analyst) && context.state.channel === CHANNEL_WITH_OS,
    buckets,
    previousPeriod: previous.length ? compared : null,
    coverage: base?.coverage ?? null,
    bucketGaps: buckets.map((_, index) => cards.negative?.buckets?.[index]?.gap ?? 0),
  };
  /* Шкала подсветки шагов — по всем жалобам списка, а не по показанным: «Показать ещё» цвета не меняет */
  columns.heatLevel = heatLevel(complaintCards.flatMap((item) => item.buckets
    .map((bucket, index) => stepValue(bucket, false, columns.bucketGaps[index], columns.metric) ?? 0)));
  return columns;
}

function emptyProblemRow(table) {
  return emptyTableRow(table.tHead?.lastElementChild?.cells.length ?? 1, 'Нет проблем по поиску', 'problem-table__empty');
}

/* Выбор проблемы меняет только карточку выбранной проблемы: таблица и фокус остаются */
function problemTable(context, state, { cards, ordered, columns, base, onGroup, split, onReviews }) {
  const items = () => ordered().filter((item) => matchesProblemQuery(item, problemQuery));
  const visible = () => items().slice(0, state.shown);
  /* Выбор остаётся видимым: иначе — первое показанное значение */
  const keepSelection = () => {
    if (visible().some(({ key }) => key === state.selected)) return;
    state.selected = visible()[0]?.key ?? null;
    state.feedShown = FEED_PAGE;
  };
  keepSelection();
  const table = element('table', 'problem-table');
  /* «Доля» и «Урон» с числом жалоб под значением — колонки шагов и пилюли шире */
  table.classList.toggle('problem-table--with-count', columns.metric !== 'count');
  const body = element('tbody');
  columns.resizer = nameResizer(table);
  table.append(tableHead(context, columns), body);
  /* Наведение на шаг подсвечивает его колонку — шапку и ячейки всех строк */
  const markStep = (step) => {
    for (const cell of table.querySelectorAll('.problem-table__step')) cell.classList.toggle('is-column-hover', step !== undefined && cell.dataset.step === step);
  };
  table.addEventListener('pointerover', (event) => markStep(event.target.closest?.('.problem-table__step')?.dataset.step));
  table.addEventListener('pointerleave', () => markStep());
  /* Аудит 13.11: таблица шире видимой — общая прокрутка с затуханием края (hScroll), колонка не режется посреди слова */
  const scroll = hScroll(table, { className: 'problem-table-scroll', label: 'Таблица топа проблем', fade: 'none' });
  const buttons = element('div', 'verbatim-problems__actions');
  const feedSlot = element('div', 'problem-view__spotlight');
  const showFeed = () => {
    const item = cards.find(({ key }) => key === state.selected);
    if (!split) return feedSlot.replaceChildren(...(item ? [spotlightPanel(item, state, context, { columns, base, onReviews })] : []));
    feedSlot.replaceChildren(...(item ? [spotlightSide(item, { columns, base, onReviews }, context)] : []));
  };
  const buttonOf = (key) => [...body.querySelectorAll('.problem-table__name')].find((node) => node.dataset.problemKey === key);
  /*
    Выбор переставляет отметку на тех же строках, а не пересобирает таблицу: в WebKit (окно приложения, Safari) замена
    строк на миг раскладывала таблицу пустой — страница становилась короче, прокрутка прижималась к её низу и не возвращалась
  */
  const mark = (key) => {
    for (const button of body.querySelectorAll('.problem-table__name')) {
      const selected = button.dataset.problemKey === key;
      button.setAttribute('aria-pressed', String(selected));
      button.closest('.problem-table__row')?.classList.toggle('is-selected', selected);
    }
  };
  const select = (item) => {
    if (state.selected === item.key) return;
    state.selected = item.key;
    state.feedShown = FEED_PAGE;
    /* Карточка меняет высоту — строка остаётся под указателем, страница не прыгает */
    keepPagePosition(body, () => {
      showFeed();
      mark(item.key);
    });
    /* Карточка ушла под шапку страницы (выбрана строка внизу таблицы) — доезжаем до неё: иначе выбор меняет то, чего не видно */
    const panel = feedSlot.firstElementChild;
    const view = panel?.ownerDocument?.defaultView;
    const reveal = () => {
      if (panel.isConnected && panel.getBoundingClientRect().bottom < headerHeight(view) + panel.offsetHeight / 2) panel.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    };
    /* После кадра keepPagePosition: его выравнивание иначе оборвало бы плавную прокрутку */
    if (panel?.getBoundingClientRect && view?.requestAnimationFrame) view.requestAnimationFrame(reveal);
    /* Клик по ячейке строки — фокус на её названии; строка и так под указателем, прокручивать к ней нечего */
    buttonOf(item.key)?.focus({ preventScroll: true });
  };
  const refilter = () => {
    state.shown = PROBLEM_PAGE;
    keepSelection();
    showFeed();
    paint();
  };
  const rowOf = (item) => problemRow(item, { columns, base, selected: item.key === state.selected, onSelect: () => select(item), groupPick: state.groupPick, onGroup });
  const paint = () => {
    body.replaceChildren(...visible().map(rowOf));
    if (!visible().length) body.append(emptyProblemRow(table));
    paintButtons();
  };
  const paintButtons = () => {
    const { unit } = grouping();
    buttons.replaceChildren(...pagingButtons({
      shown: state.shown, total: items().length, page: PROBLEM_PAGE,
      moreClass: 'verbatim-problems__more', collapseClass: 'verbatim-problems__collapse',
      moreLabel: `Показать ещё ${unit}`, collapseLabel: `Скрыть дополнительные ${unit}`,
      /* Новая порция дописывается к тем же строкам: пересборка в WebKit на миг укорачивала страницу, как и выбор */
      onMore: () => {
        const firstNew = state.shown;
        state.shown += PROBLEM_PAGE;
        body.append(...items().slice(firstNew, state.shown).map(rowOf));
        paintButtons();
        return buttonOf(items()[firstNew]?.key);
      },
      /* «Скрыть» убирает строки над кнопкой: кнопка остаётся под указателем, страница не прыгает */
      onCollapse: () => {
        keepPagePosition(buttons, refilter);
        return buttons.querySelector('.verbatim-problems__more');
      },
    }));
  };
  showFeed();
  paint();
  return { scroll, buttons, feedSlot, refilter };
}

const SEARCH = {
  domainProblem: { label: 'Поиск по проблематике и функ. области', placeholder: 'Поиск по проблематике…' },
  domainType: { label: 'Поиск по типу проблемы и функ. области', placeholder: 'Поиск по типу проблемы…' },
  categoryPair: { label: 'Поиск по категории и группе', placeholder: 'Поиск по категории…' },
};
/* J-130: поиск — над таблицей: сужает список значений по названию и группе */
function problemSearch(onChange) {
  return searchField({
    className: 'verbatim-search problem-search', inputClass: 'verbatim-search__input',
    label: SEARCH[selectedCut].label,
    placeholder: SEARCH[selectedCut].placeholder,
    value: problemQuery,
    onInput: (value) => {
      problemQuery = value;
      onChange();
    },
  }).field;
}

/* J-146: перерисовка не сбрасывает горизонтальную прокрутку; после выбора шага первый шаг — в видимой области */
function restoreTableScroll(restoreScroll) {
  const tableScroll = restoreScroll();
  if (!tableScroll || !revealSteps) return;
  revealSteps = false;
  /* Первый шаг — сразу за липкой колонкой названий; если шаги и так видны, прокрутка не меняется */
  const first = tableScroll.querySelector('.problem-table__step--first');
  const sticky = tableScroll.querySelector('.problem-table__problem')?.offsetWidth ?? 0;
  if (first && first.offsetLeft - tableScroll.scrollLeft > tableScroll.clientWidth - first.offsetWidth * 2) {
    tableScroll.scrollTo?.({ left: Math.max(0, first.offsetLeft - sticky), behavior: 'smooth' });
  }
}

/* J-521: «Скачать» — как у «Динамики VOC» и ключевых срезов; книга повторяет таблицу, шаги — выбранной динамики */
/* J-142: у ДКО в «Для аналитика» проблематика сортируется по урону — так и называется кнопка и параметр книги */
const valueSortBasis = (analyst) => (selectedCut === 'categoryPair' && analyst ? 'по урону' : 'по частотности');
const SORT_COLUMNS = { value: (analyst) => `${grouping().nameHead} ${valueSortBasis(analyst)}`, group: () => grouping().groupHead, heat: () => 'Накал' };
const SORT_DIRECTIONS = { asc: 'по возрастанию', desc: 'по убыванию' };
const driverParameter = (context, driver) => (driver
  ? [['Выбор в ключевых срезах', driver.cut === 'app_version' ? driver.key : context.label(driver.cut, driver.key)]] : []);

export function problemExport(context, { rows, columns, base, groupPick = null, tilePick = null, driver = null }) {
  const { nameHead, groupHead } = grouping();
  const { metric, analyst } = columns;
  const compares = Boolean(columns.previousPeriod);
  const stepCell = (item, bucket, index) => {
    const value = stepValue(bucket, item.positive, columns.bucketGaps[index], metric);
    if (value === null) return null;
    if (metric === 'count') return value;
    return metric === 'share' ? roundShare(value * 100) : -roundImpact(value) || 0;
  };
  const header = [nameHead, groupHead, 'Жалоб', ...(compares ? ['Было'] : []), 'Доля, %', ...(compares ? ['Изменение доли, п. п.'] : []),
    ...(analyst ? ['Урон', 'Накал, %'] : []), ...columns.buckets.map((bucket) => `${DYNAMICS[metric].of}: ${formatInterval(bucket)}`)];
  const body = rows.map((item) => {
    const damage = damageOf(item.negativeShare, base);
    return [
      nameOf(item), item.group ?? null, item.count,
      ...(compares ? [Number.isFinite(item.previousCount) ? item.previousCount : null] : []),
      item.currentShare === null ? null : roundShare(item.currentShare),
      ...(compares ? [item.shareDelta === null ? null : roundShare(item.shareDelta)] : []),
      ...(analyst ? [damage === null ? null : -roundImpact(damage) || 0, Number.isFinite(item.heat?.share) ? roundShare(item.heat.share) : null] : []),
      ...item.buckets.map((bucket, index) => stepCell(item, bucket, index)),
    ];
  });
  const query = problemQuery.trim();
  const extra = [
    ['Разрез', CUT_OPTIONS.find(({ value }) => value === selectedCut).label],
    ['Шаг', selectedScale === 'month' ? 'Месяцы' : 'Недели'],
    ['Динамика', DYNAMICS[metric].label],
    ['Сортировка', `${SORT_COLUMNS[problemSort.key](analyst)} — ${SORT_DIRECTIONS[problemSort.direction]}`],
    ...(compares ? [['Было — за', formatInterval(columns.previousPeriod)]] : []),
    ...(groupPick === null ? [] : [[groupHead, groupPick]]),
    ...(query ? [['Поиск', query]] : []),
    ...(tilePick ? [['Только жалобы', pickName(tilePick)]] : []),
    ...driverParameter(context, driver),
  ];
  return { header, rows: body, extra };
}

export function renderVerbatimCards(block, context) {
  /* Разрез только «Для аналитика» на главной не живёт: там его таба нет */
  if (!cutOptions(context).some(({ value }) => value === selectedCut)) {
    selectedCut = 'domainProblem';
    selectedDynamics = DYNAMICS_DEFAULT[selectedCut];
  }
  /* «Накала» на главной нет — и сортировки по нему */
  if (!context.analyst && problemSort.key === 'heat') problemSort = DEFAULT_SORT;
  const restoreScroll = rememberScroll(block.element, '.problem-table-scroll');
  const state = viewState(block, context);
  /* Выбор группы начинает список и цитаты заново: прежние порция и выбор строки относились к другому набору */
  const pickGroup = (group) => {
    state.groupPick = state.groupPick === group ? null : group;
    state.shown = PROBLEM_PAGE;
    state.selected = null;
    state.feedShown = FEED_PAGE;
    rerenderInPlace(block, context);
    if (state.view === 'reviews') return focusViewTab(block);
    const kept = [...block.element.querySelectorAll('.problem-table__group-button')].find((node) => node.dataset.group === group);
    (kept ?? block.element.querySelector('.problem-table__name'))?.focus?.({ preventScroll: true });
  };
  block.setHead();
  takeGroupStep(context.step, context.stepIsAuto);
  /*
    J-?: ячейка антидрайвера несёт интервал периода графика, а у «Топ проблем» период свой — интервал обрезается по нему.
    Без пересечения таблица пишет об этом, а не «нет оценок»: оценки в ячейке были
  */
  const picked = normalizeDriver(context.state.driver);
  const driver = picked?.from ? { ...picked, from: maxDate(picked.from, context.period.from), to: minDate(picked.to, context.period.to) } : picked;
  const outside = Boolean(driver?.from && driver.from > driver.to);
  /* J-49: выбранный на графике день блок не сужает — только период группы. J-128: выбор антидрайвера — сужает */
  const current = driverRows(context.slice, driver, context.reference);
  /* У ячейки свой интервал: прошлого периода для сравнения доли у неё нет */
  /*
    «Было» и изменение доли — за равное число дней прошлого периода от его начала: неполный месяц не сравнивается
    с полным (equalDaysPeriod). Окно раньше начала выгрузки — сравнения нет
  */
  const dataFrom = context.periodControl?.manifestPeriod?.from ?? (earliestDate(context.rows ?? []) || null);
  const compared = driver?.from ? null : equalDaysPeriod(context.period, context.previousPeriod, dataFrom);
  const previous = compared ? driverRows(context.previousSlice, driver, context.reference)
    .filter(({ appeal_date: date }) => date >= compared.from && date <= compared.to) : [];
  const metricTabs = () => (context.analyst ? dynamicsTabs(block, context) : null);
  /* Чип группы — только когда фильтр проверен по текущему срезу (ниже): до этого выбор мог остаться от другого среза */
  let shownGroup = null;
  const groupFilterChip = () => (shownGroup === null ? null : groupChip(shownGroup, () => pickGroup(shownGroup)));
  /* Выбор чипа снят — фокус на переключатель вида: чипа больше нет */
  const clearing = (change) => () => {
    Object.assign(state, change);
    rerenderInPlace(block, context);
    focusViewTab(block);
  };
  /* Переключатель вида — последним в шапке, перед «Скачать»; чипы одного вида — в строке поиска, иначе длинный сдвинул бы переключатель */
  const controls = () => [driverChip(context), groupFilterChip(), viewTabs(block, context, state)].filter(Boolean);
  /* J-?: свой период «Топ проблем» — в шапке карточки, а не в строке группы */
  const period = context.setStep && context.periodControl ? { ...context.period, picker: context.periodControl } : null;
  const head = (extra = {}) => block.setHead({ ...(period ? { period } : {}), controls: controls(), ...extra });
  /* Поиск, разрез, динамика и шаг — одной строкой под заголовком: всё это настраивает сводку, в виде «Отзывы» строки нет целиком */
  const toolbarWith = (search) => {
    const toolbar = element('div', 'problem-toolbar');
    toolbar.append(...[search, cutTabs(block, context), metricTabs(), stepTabs(context)].filter(Boolean));
    return toolbar;
  };
  if (outside) {
    head();
    block.setContent(unavailable('Выбранная ячейка ключевых срезов — вне периода «Топ проблем»', 'Выберите период карточки, который её включает, или снимите выбор в шапке блока.'));
    return;
  }
  if (current.length === 0) {
    head();
    if (driver) block.setContent(unavailable('Нет оценок с выбранной строкой ключевых срезов', 'Снимите выбор в шапке блока или выберите другую строку.'));
    else block.setState(EMPTY);
    return;
  }
  if (waitingForTexts(block, context, head)) return;

  const buckets = buildTimeSeries([], driver?.from ? { from: driver.from, to: driver.to } : context.period, selectedScale)
    .map(({ from, to }) => ({ from, to }));
  /*
    J-348: полоса зон — по тем же строкам, что таблица: оценки с жалобой (значение разреза, не «Позитив»), каждая один
    раз; число зоны совпадает с тем, что она открывает. Выбор зоны — у экземпляра блока; зона, которой нет, снимается
  */
  const build = (only) => buildProblemCards(previous, current, context.period, context.verbatim.data, 'frequent',
    { cut: selectedCut, limit: Infinity, reference: context.reference, buckets, ...(only ? { only } : {}) });
  const allCards = build();
  const complaintRows = [...new Set(allCards.filter((card) => !card.positive).flatMap((card) => card.rows))];
  const cardRows = [...new Set(allCards.flatMap((card) => card.rows))];
  /* Выбор плитки (накал или тон), которого нет в новом срезе, снимается */
  const tilePick = state.tilePick;
  if (!context.analyst || (tilePick && !cardRows.some(pickMatch(tilePick)))) state.tilePick = null;
  const strip = context.analyst && state.view === 'summary' ? summaryTiles(block, context, state, { complaintRows, cardRows, current }) : null;
  /* Выбор сужает жалобы строк и цитаты; базы доли, урона и накала — от всего среза (only в buildProblemCards) */
  const chosen = state.tilePick;
  const cards = chosen === null ? allCards : build(pickMatch(chosen));
  /* Группа, которой нет в новом срезе или выборе плитки, снимается: иначе таблица осталась бы пустой без видимой причины */
  if (state.groupPick !== null && !cards.some((card) => card.group === state.groupPick)) state.groupPick = null;
  shownGroup = state.groupPick;
  if (state.view === 'reviews') {
    const reviewed = cards.find(({ key }) => key === state.problem);
    if (!reviewed) state.problem = null;
    const chips = [
      ...(state.tilePick ? [pickChip(state.tilePick, clearing({ tilePick: null }))] : []),
      ...(reviewed ? [problemChip(reviewed, clearing({ problem: null }))] : []),
    ];
    const { content, actions } = reviewsView(context, state, { cards, current, driver, chips });
    head({ actions });
    block.setContent(content);
    return;
  }
  /* Табы остаются и у пустого разреза: иначе из него не вернуться; полоса зон — тоже, иначе выбор зоны не снять */
  if (!cards.length) {
    head();
    const marked = CUT_OPTIONS.find(({ value }) => value === selectedCut).empty;
    const empty = state.tilePick === null
      ? unavailable('Нет размеченной прямой речи', `Для выбранного среза нет комментариев ${marked}.`)
      : unavailable('В выбранном накале или тоне нет размеченных жалоб', 'Нажмите выбранное ещё раз, чтобы снять выбор.');
    const wrap = element('div', 'verbatim-problems__list');
    wrap.append(toolbarWith(null), ...(strip ? [strip] : []), empty);
    block.setContent(wrap);
    return;
  }

  const { base, complaintCards, ordered: allOrdered } = problemOrder(cards, Boolean(context.analyst));
  const ordered = () => filterByGroup(allOrdered(), state.groupPick);
  const columns = problemColumns(context, { cards, complaintCards, buckets, previous, compared, base });
  columns.tilePick = chosen;
  /* Перерисовка теряет фокус кнопки шапки — он возвращается на неё же */
  columns.onSort = (key) => {
    problemSort = nextProblemSort(problemSort, key);
    rerenderInPlace(block, context);
    block.element.querySelector('.problem-table [aria-sort] .sort-button')?.focus({ preventScroll: true });
  };
  const split = isSideBySide(context);
  const { scroll, buttons, feedSlot, refilter } = problemTable(context, state, { cards, ordered, columns, base, onGroup: pickGroup, split,
    onReviews: (item) => openProblemReviews(block, context, state, item) });
  /* J-136: карточка выбранной проблемы с цитатами — над таблицей, под плитками: выбор строки меняет только её; сортировка — в шапке таблицы */
  const toolbar = toolbarWith(problemSearch(refilter));
  const column = element('div', 'verbatim-problems__list');
  const tableParts = [scroll, ...(columns.os ? [versionLegend()] : []), buttons];
  /* На страницах ролей и «Для продакта» — таблица слева, справа сводка с динамикой и цитаты под ней; у аналитика — карточка над таблицей */
  if (split) column.append(toolbar, splitLayout(tableParts, feedSlot));
  else column.append(toolbar, ...(strip ? [strip] : []), feedSlot, ...tableParts);
  const content = element('div', 'problem-view');
  content.append(column);
  /* J-147: метки «Сделано с AI» у «Топ проблем» пока нет — по просьбе заказчика */
  /* Поиск меняется без перерисовки шапки — строки книги собираются в момент нажатия */
  const download = downloadAction(() => exportFileName('Топ проблем', context), () => problemSheets(context, problemExport(context, {
    rows: ordered().filter((item) => matchesProblemQuery(item, problemQuery)), columns, base,
    groupPick: state.groupPick, tilePick: chosen, driver,
  })));
  head({ actions: [download] });
  block.setContent(content);
  restoreTableScroll(state.restoreTable ?? restoreScroll);
  state.restoreTable = null;
}
