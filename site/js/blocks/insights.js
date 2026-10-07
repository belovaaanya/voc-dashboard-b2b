import { ABOVE, BELOW, VOC_METRIC, anomalyCoverage, detectAnomalies, distinctAnomalies, earliestDate, latestDate } from '../anomalies.js';
import { EMPTY } from '../block.js';
import { delta } from '../components/delta.js';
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

export const VISIBLE_INSIGHTS = 10;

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
};

const PLAN_CAPTION = { [BELOW_PLAN]: 'ниже плана', [IN_PLAN]: 'в плане', [ABOVE_PLAN]: 'выше плана' };

let selectedInsightSort = 'influence';
const analysisByRows = new WeakMap();

const hasFilters = (filters) => Object.values(filters ?? {}).some((values) => values?.length);

/** Строка инсайта словами: тип — по правилу `D-49`, комментарий агента — отдельно (`D-51`); числа — по правилам дашборда (`D-20`, `D-21`). */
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
  if (isVoc) notes.push(formatRatings(insight.ratings));

  const value = isVoc ? `VOC ${formatVoc(roundVoc(insight.value))}` : formatRatings(insight.value);
  const delta = isVoc ? formatDelta(roundDelta(insight.delta)) : formatSigned(roundFrequency(insight.delta), 1);
  const windowDays = `${insight.windowValues} ${plural(insight.windowValues, ['рабочий день', 'рабочих дня', 'рабочих дней'])}`;

  return {
    title,
    comment,
    detail: [slice, ...notes].join(' · '),
    value,
    delta,
    sentence: `${formatDate(insight.date)}. ${title}.${comment ? ` Комментарий AI: ${sentenceEnd(comment)}` : ''} ${[slice, ...notes].join(', ')}. ` +
      `${value}, ${delta} к среднему за ${windowDays}`,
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
  const key = JSON.stringify([state.channel, state.filters ?? {}, period.from, period.to]);
  const cached = analysisByRows.get(rows);
  if (cached?.key === key) return cached;

  const history = historyOf(context);
  const dataEnd = latestDate(rows);
  const anomalies = detectAnomalies({ rows: history, reference, period, channel: state.channel, filters: state.filters, dataEnd });
  const insights = distinctAnomalies(anomalies).map(describeAnomaly);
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
    label: 'Сортировка инсайтов',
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

  /* Тег — тип строки в одну строку, как в макете; длинный тип уходит под дату целиком, а не рвётся */
  const headline = element('span', 'insight-row__headline');
  const type = element('span', 'insight-row__type');
  type.append(tag(text.title, insight.tone));
  headline.append(element('span', 'insight-row__date', formatDate(insight.date)), type);
  const detail = element('span', 'insight-row__detail');
  detail.append(element('span', 'insight-row__slice', text.detail), element('span', 'insight-row__value', text.value));
  const marker = element('span', 'insight-row__marker');
  marker.append(statusDot(insight.tone, 'row'));
  row.append(
    marker,
    headline,
    delta({ text: text.delta, tone: insight.tone, arrow: false, className: 'insight-row__delta' }),
  );
  if (text.comment) {
    const comment = element('span', 'insight-row__comment');
    comment.append(icon('sparkle', 'insight-row__ai'), text.comment);
    row.append(comment);
  }
  row.append(detail);
  row.addEventListener('click', () => {
    context.setState({ ...context.state, focus: selected ? null : insight.date });
    block.element.querySelector(`[data-focus-date="${insight.date}"][data-insight-index="${index}"]`)?.focus({ preventScroll: true });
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

export function renderInsights(block, context) {
  block.setTitle('Инсайты');
  if (context.slice.length === 0) {
    block.setHead();
    block.setState(EMPTY);
    return;
  }

  const visible = sortInsights(insightsOf(context), selectedInsightSort).slice(0, VISIBLE_INSIGHTS);
  block.setHead({ ai: madeByAi(visible) });
  const content = element('div', 'insights');
  content.append(sortControls(block, context));
  if (visible.length === 0) {
    content.append(noAnomalies(context));
  } else {
    const list = element('div', 'insight-list scroll-area');
    visible.forEach((insight, index) => list.append(insightRow(block, context, insight, index)));
    content.append(list);
  }
  /* Список прокручивается внутри карточки (D-55): перерисовка сохраняет прокрутку; выросший список браузер может поджать к концу */
  const scrolled = block.element.querySelector('.insight-list')?.scrollTop ?? 0;
  block.setContent(content);
  const list = block.element.querySelector('.insight-list');
  if (list) list.scrollTop = scrolled;
}
