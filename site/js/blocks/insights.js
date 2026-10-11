import { ABOVE, BELOW, VOC_METRIC, anomalyCoverage, detectAnomalies, distinctAnomalies, earliestDate, isWorkingDay, latestDate, MIN_EVENT_RATINGS, measureEvents } from '../anomalies.js';
import { EMPTY } from '../block.js';
import { delta, signTone } from '../components/delta.js';
import { focusChip } from '../components/focus-chip.js';
import { statusDot } from '../components/status-dot.js';
import { tag } from '../components/tag.js';
import { element } from '../dom.js';
import { formatDate, formatDelta, formatRatings, formatSigned, formatVoc, plural } from '../format.js';
import { icon } from '../icons.js';
import {
  COMPLAINT_SUBJECT,
  CRITICAL,
  MINOR,
  SHARP,
  UNMEASURED,
  VANISHED,
  VOC_SUBJECT,
  VOLUME_SUBJECT,
  attachAgentAnswers,
  describeAnomaly,
  sortInsights,
} from '../insights.js';
import { ABOVE_PLAN, BELOW_PLAN, IN_PLAN } from '../plan.js';
import { roundDelta, roundFrequency, roundVoc } from '../round.js';
import { segmented } from '../components/segmented.js';

/* Формулировки заказчика: «незначительное снижение», «критическое снижение ниже плана» (`D-49`) */
const TITLES = {
  [VOC_SUBJECT]: {
    [BELOW]: { [CRITICAL]: 'Критическое снижение ниже плана', [SHARP]: 'Резкое снижение', [MINOR]: 'Незначительное снижение', [UNMEASURED]: 'Снижение' },
    [ABOVE]: { [SHARP]: 'Резкий рост', [MINOR]: 'Незначительный рост', [UNMEASURED]: 'Рост' },
  },
  [VOLUME_SUBJECT]: {
    [BELOW]: { [VANISHED]: 'Оценки пропали', [SHARP]: 'Резкий спад числа оценок', [MINOR]: 'Незначительный спад числа оценок', [UNMEASURED]: 'Спад числа оценок' },
    [ABOVE]: { [SHARP]: 'Резкий рост числа оценок', [MINOR]: 'Незначительный рост числа оценок', [UNMEASURED]: 'Рост числа оценок' },
  },
  [COMPLAINT_SUBJECT]: {
    [BELOW]: { [VANISHED]: 'Упоминания пропали', [SHARP]: 'Резкий спад упоминаний', [MINOR]: 'Незначительный спад упоминаний', [UNMEASURED]: 'Спад упоминаний' },
    [ABOVE]: { [SHARP]: 'Резкий рост негатива', [MINOR]: 'Незначительный рост негатива', [UNMEASURED]: 'Рост негатива' },
  },
};

/* «Триггер», а не «операция»: так измерение называется в шапке (`D-14`) */
const DIMENSION_CAPTION = {
  segment: 'Сегмент',
  trigger: 'Триггер',
  product: 'Продукт',
  problem_type: 'Категория негатива',
  problem: 'Проблема',
  os: 'ОС',
  category: 'Основной негатив',
};

const PLAN_CAPTION = { [BELOW_PLAN]: 'ниже плана', [IN_PLAN]: 'в плане', [ABOVE_PLAN]: 'выше плана' };

let selectedInsightSort = 'influence';
let searchQuery = '';
const analysisByRows = new WeakMap();

const hasFilters = (filters) => Object.values(filters ?? {}).some((values) => values?.length);

/**
 * Строка события словами: тип — по правилу `D-49`, комментарий агента — отдельно (`D-51`); числа — по правилам дашборда (`D-20`, `D-21`).
 * Значение — VOC разреза в день события и дельта к его предыдущему рабочему дню (R-27); отклонение от окна — в подсказке.
 */
export function insightText(insight, { label, state }) {
  const isVoc = insight.metric === VOC_METRIC;
  const comment = insight.comment ?? null;
  const title = TITLES[insight.subject][insight.direction][insight.severity];
  const slice = insight.dimension === 'channel'
    ? (hasFilters(state.filters) ? 'Весь срез' : 'Канал целиком')
    : `${DIMENSION_CAPTION[insight.dimension]}: ${label(insight.dimension, insight.key)}`;

  const notes = [];
  if (insight.streak > 1) notes.push(`${insight.streak} ${plural(insight.streak, ['рабочий день', 'рабочих дня', 'рабочих дней'])} подряд`);
  if (insight.planStatus && insight.severity !== CRITICAL) notes.push(PLAN_CAPTION[insight.planStatus]);
  notes.push(formatRatings(isVoc ? insight.ratings : insight.value));

  const anomalyDelta = isVoc ? formatDelta(roundDelta(insight.delta)) : formatSigned(roundFrequency(insight.delta), 1);
  const windowDays = `${insight.windowValues} ${plural(insight.windowValues, ['рабочий день', 'рабочих дня', 'рабочих дней'])}`;
  const dayVoc = insight.dayVoc ?? (isVoc ? insight.value : null);
  const value = dayVoc === null ? 'VOC —' : `VOC ${formatVoc(roundVoc(dayVoc))}`;
  const vocDelta = insight.vocDelta ?? null;
  const delta = vocDelta === null ? null : formatDelta(roundDelta(vocDelta));
  const compared = delta === null
    ? 'предыдущего рабочего дня с оценками нет'
    : `${delta} к ${formatDate(insight.previousDay)}`;
  const window = `${isVoc ? 'VOC' : 'число'} ${anomalyDelta} к среднему за ${windowDays}`;

  return {
    title,
    comment,
    detail: [slice, ...notes].join(' · '),
    value,
    delta,
    /* У события частотности тон строки — про упоминания, а не про VOC: дельта VOC без цвета, иначе строка спорит сама с собой */
    deltaTone: isVoc ? signTone(vocDelta) : 'neutral',
    window,
    sentence: `${formatDate(insight.date)}. ${title}.${comment ? ` Комментарий AI: ${sentenceEnd(comment)}` : ''} ${[slice, ...notes].join(', ')}. ` +
      `${value}, ${compared}; ${window}`,
  };
}

/* Ответ агента может уже кончаться точкой — вторая дала бы «платежи..» */
function sentenceEnd(text) {
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}

/* Окно первых дней периода лежит до его начала, поэтому срез берётся по всей истории (`D-47`) */
function historyOf(context) {
  return context.select({ from: earliestDate(context.rows), to: context.period.to }).rows;
}

function analysisOf(context) {
  const { rows, state, period, reference } = context;
  /* Порог малого разреза приходит в контексте только из тестов: фикстуры там меньше ста оценок */
  const minimumRatings = context.minimumEventRatings ?? MIN_EVENT_RATINGS;
  const key = JSON.stringify([state.channel, state.filters ?? {}, period.from, period.to, minimumRatings]);
  const cached = analysisByRows.get(rows);
  if (cached?.key === key) return cached;

  const history = historyOf(context);
  const dataEnd = latestDate(rows);
  const anomalies = detectAnomalies({ rows: history, reference, period, channel: state.channel, filters: state.filters, dataEnd });
  /* События малых разрезов не показываются, у остальных — VOC дня и дельта к прошлому рабочему дню (R-25, R-27) */
  const insights = measureEvents({ anomalies: distinctAnomalies(anomalies), rows: history, period, reference, minimumRatings }).map(describeAnomaly);
  const analysis = {
    key,
    /* Агент отвечал на таблицу без фильтров: под фильтром те же ключи несут другие числа (`D-51`) */
    insights: hasFilters(state.filters) ? insights : attachAgentAnswers(insights, reference?.insights, context.label),
    coverage: anomalyCoverage({ rows: history, period, dataEnd }),
  };
  analysisByRows.set(rows, analysis);
  return analysis;
}

export function insightsOf(context) {
  return analysisOf(context).insights;
}

function sortControls(block, context) {
  return segmented({
    label: 'Сортировка событий',
    options: [
      { value: 'influence', label: 'Влияние' },
      { value: 'chronology', label: 'Хронология' },
    ],
    selected: selectedInsightSort,
    onSelect: (value) => {
      selectedInsightSort = value;
      /* Другой порядок — другой список: читать его с начала */
      block.element.querySelector('.insight-list')?.scrollTo?.(0, 0);
      renderInsights(block, context);
    },
  });
}

function insightRow(block, context, insight, index) {
  const text = insightText(insight, context);
  const selected = context.state.focus === insight.date;
  const row = element('button', `insight-row insight-row--${insight.tone}`);
  row.type = 'button';
  row.setAttribute('data-focus-date', insight.date);
  row.setAttribute('data-insight-index', String(index));
  row.setAttribute('aria-pressed', String(selected));
  row.setAttribute('aria-label', text.sentence);
  row.title = text.window;

  /* Тег — тип строки в одну строку, как в макете; длинный тип уходит под дату целиком, а не рвётся */
  const headline = element('span', 'insight-row__headline');
  const type = element('span', 'insight-row__type');
  type.append(tag(text.title, insight.tone));
  headline.append(element('span', 'insight-row__date', formatDate(insight.date)), type);
  const detail = element('span', 'insight-row__detail');
  const value = element('span', 'insight-row__value', text.value);
  value.title = text.value === 'VOC —'
    ? 'За день события в этом разрезе нет оценок — VOC не рассчитывается.'
    : 'VOC разреза за день события.';
  detail.append(element('span', 'insight-row__slice', text.detail), value);
  const marker = element('span', 'insight-row__marker');
  marker.append(statusDot(insight.tone, 'row'));
  row.append(
    marker,
    headline,
    text.delta === null
      ? element('span', 'insight-row__delta insight-row__delta--none', '—')
      : delta({ text: text.delta, tone: text.deltaTone, arrow: false, className: 'insight-row__delta' }),
  );
  if (text.comment) {
    const comment = element('span', 'insight-row__comment');
    comment.append(icon('sparkle', 'insight-row__ai'), text.comment);
    row.append(comment);
  }
  row.append(detail);
  row.addEventListener('click', () => {
    context.setState({ ...context.state, focus: selected ? null : insight.date });
    /* Индекс — в полном списке: выбор даты сужает список, а строка остаётся той же */
    const again = block.element.querySelector(`[data-focus-date="${insight.date}"][data-insight-index="${index}"]`);
    again?.focus({ preventScroll: true });
    again?.scrollIntoView?.({ block: 'nearest' });
  });
  return row;
}

/** Пустой список объясняется по-разному: выходные, нехватка истории или действительно ровный период. */
export function noAnomaliesText(context) {
  const { coverage } = analysisOf(context);
  if (coverage.workingDays === 0) return ['Нет рабочих дней в выгрузке', 'Аномалии ищутся только по рабочим дням, а в этом периоде выгрузка их не содержит.'];
  if (coverage.evaluatedDays === 0) return ['Мало истории', 'Коридор строится по предыдущим рабочим дням, а перед этим периодом их в выгрузке почти нет.'];
  return ['Аномалий нет', 'Ни один разрез не вышел из коридора своих предыдущих рабочих дней.'];
}

/** Выбранный день без событий (R-41): почему пусто — выходной, день вне периода или ровный день. */
export function noDayEventsText(context) {
  const { focus } = context.state;
  const title = `Нет событий за ${formatDate(focus)}`;
  if (focus < context.period.from || focus > context.period.to) return [title, 'События ищутся в периоде дашборда, а выбранный день лежит вне его.'];
  if (!isWorkingDay(focus)) return [title, 'Аномалии ищутся только по рабочим дням, а выбранный день — выходной.'];
  return [title, 'В этот день ни один разрез не вышел из коридора своих предыдущих рабочих дней.'];
}

function noDayEvents(context) {
  const [title, detail] = noDayEventsText(context);
  const state = element('div', 'insight-unavailable');
  state.setAttribute('role', 'status');
  const reset = element('button', 'insight-search__reset', 'Сбросить дату');
  reset.type = 'button';
  reset.addEventListener('click', () => context.setState({ ...context.state, focus: null }));
  state.append(element('p', 'state__title', title), element('p', 'state__detail', detail), reset);
  return state;
}

/** При выбранной дате календарь показывает только её события (R-41); индекс строки — в полном списке. */
export function eventsOfFocus(insights, focus) {
  const indexed = insights.map((insight, index) => ({ insight, index }));
  return focus ? indexed.filter(({ insight }) => insight.date === focus) : indexed;
}

function noAnomalies(context) {
  const [title, detail] = noAnomaliesText(context);
  const state = element('div', 'insight-unavailable');
  state.setAttribute('role', 'status');
  state.append(element('p', 'state__title', title), element('p', 'state__detail', detail));
  return state;
}

/** Пометка AI — только когда на экране есть комментарий агента; комментарий правила посчитан (`D-33`). */
export function madeByAi(visible) {
  return visible.some(({ comment }) => Boolean(comment));
}

/* «ммб» находит «ММБ», «платежи» — «Платёж висит»: без регистра и различия е/ё */
const normalized = (text) => text.toLocaleLowerCase('ru').replaceAll('ё', 'е');

/** Поиск по событиям (R-26): дата, тип, разрез и комментарий; каждое слово запроса должно найтись. */
export function searchInsights(insights, query, context) {
  const words = normalized(query).split(/\s+/).filter(Boolean);
  if (!words.length) return insights;
  return insights.filter((insight) => {
    const text = insightText(insight, context);
    /* Код разреза — тоже: подпись сегмента полная, а ищут «ммб» (D-53) */
    const haystack = normalized([formatDate(insight.date), text.title, text.detail, insight.key, text.comment ?? ''].join(' '));
    return words.every((word) => haystack.includes(word));
  });
}

function searchField(onInput) {
  const field = element('input', 'insight-search');
  field.type = 'search';
  field.placeholder = 'Поиск: ммб, платежи…';
  field.setAttribute('aria-label', 'Поиск по событиям');
  field.value = searchQuery;
  field.addEventListener('input', () => {
    searchQuery = field.value;
    onInput();
  });
  return field;
}

function nothingFound(onReset) {
  const state = element('div', 'insight-unavailable');
  state.setAttribute('role', 'status');
  const reset = element('button', 'insight-search__reset', 'Сбросить поиск');
  reset.type = 'button';
  reset.addEventListener('click', onReset);
  state.append(element('p', 'state__title', 'Ничего не найдено'), element('p', 'state__detail', `По запросу «${searchQuery.trim()}» событий нет.`), reset);
  return state;
}

export function renderInsights(block, context) {
  block.setTitle('Календарь событий');
  if (context.slice.length === 0) {
    block.setHead();
    block.setState(EMPTY);
    return;
  }

  const all = sortInsights(insightsOf(context), selectedInsightSort);
  const { focus } = context.state;
  const ofDay = eventsOfFocus(all, focus);
  const content = element('div', 'insights');
  const toolbar = element('div', 'insights__toolbar');
  /* Ввод перестраивает только список: поле поиска не теряет фокус и курсор */
  const listHost = element('div', 'insights__results');
  const fill = () => {
    const matched = new Set(searchInsights(ofDay.map(({ insight }) => insight), searchQuery, context));
    const found = ofDay.filter(({ insight }) => matched.has(insight));
    const shown = found.map(({ insight }) => insight);
    block.setHead({ ai: madeByAi(shown), controls: focus ? focusChip(context) : null });
    if (focus && ofDay.length === 0) {
      listHost.replaceChildren(noDayEvents(context));
      return;
    }
    if (all.length === 0) {
      listHost.replaceChildren(noAnomalies(context));
      return;
    }
    if (found.length === 0) {
      listHost.replaceChildren(nothingFound(() => {
        searchQuery = '';
        renderInsights(block, context);
        block.element.querySelector('.insight-search')?.focus();
      }));
      return;
    }
    const list = element('div', 'insight-list scroll-area');
    found.forEach(({ insight, index }) => list.append(insightRow(block, context, insight, index)));
    listHost.replaceChildren(list);
  };
  toolbar.append(sortControls(block, context), searchField(fill));
  content.append(toolbar, listHost);
  /* Список прокручивается внутри карточки (D-55): перерисовка сохраняет прокрутку; выросший список браузер может поджать к концу */
  const scrolled = block.element.querySelector('.insight-list')?.scrollTop ?? 0;
  fill();
  block.setContent(content);
  const list = block.element.querySelector('.insight-list');
  if (list) list.scrollTop = scrolled;
}
