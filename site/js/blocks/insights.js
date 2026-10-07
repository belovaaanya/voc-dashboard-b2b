import { ABOVE, BELOW, VOC_METRIC, anomalyCoverage, detectAnomalies, earliestDate, latestDate } from '../anomalies.js';
import { EMPTY } from '../block.js';
import { element } from '../dom.js';
import { formatDate, formatDelta, formatRatings, formatSigned, formatVoc, plural } from '../format.js';
import {
  COMPLAINT_SUBJECT,
  CRITICAL,
  MINOR,
  SHARP,
  UNMEASURED,
  VANISHED,
  VOC_SUBJECT,
  VOLUME_SUBJECT,
  describeAnomaly,
  sortInsights,
} from '../insights.js';
import { ABOVE_PLAN, BELOW_PLAN, IN_PLAN } from '../plan.js';
import { roundDelta, roundFrequency, roundVoc } from '../round.js';

const VISIBLE_INSIGHTS = 10;

/* Формулировки заказчика: «незначительное снижение», «критическое снижение ниже плана» (`D-48`) */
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
const insightsByRows = new WeakMap();

const hasFilters = (filters) => Object.values(filters ?? {}).some((values) => values?.length);

/* В день без единой оценки среза каждый разрез «теряет» оценки — это одна аномалия, а не десятки */
const echoesOutage = ({ metric, dimension, ratings }) => metric !== VOC_METRIC && dimension !== 'channel' && ratings === 0;

/* Продукт из одного триггера и категория из одной проблемы повторяют более узкий разрез */
const NARROWER = { product: 'trigger', problem_type: 'problem' };
const signature = (dimension, { date, metric, value, mean, std, ratings }) =>
  JSON.stringify([dimension, date, metric, value, mean, std, ratings]);

function withoutEchoes(anomalies) {
  const narrow = new Set(anomalies.map((anomaly) => signature(anomaly.dimension, anomaly)));
  return anomalies.filter((anomaly) => !(NARROWER[anomaly.dimension] && narrow.has(signature(NARROWER[anomaly.dimension], anomaly))));
}

/** Строка инсайта словами; числа — по правилам дашборда (`D-20`, `D-21`). */
export function insightText(insight, { label, state }) {
  const isVoc = insight.metric === VOC_METRIC;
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
    detail: [slice, ...notes].join(' · '),
    value,
    delta,
    sentence: `${formatDate(insight.date)}. ${title}. ${[slice, ...notes].join(', ')}. ${value}, ${delta} к среднему за ${windowDays}`,
  };
}

/* Окно первых дней периода лежит до его начала, поэтому срез берётся по всей истории (`D-47`) */
function historyOf(context) {
  return context.select({ from: earliestDate(context.rows), to: context.period.to }).rows;
}

export function insightsOf(context) {
  const { rows, state, period, reference } = context;
  const key = JSON.stringify([state.channel, state.filters ?? {}, period.from, period.to]);
  const cached = insightsByRows.get(rows);
  if (cached?.key === key) return cached.insights;

  const insights = withoutEchoes(detectAnomalies({
    rows: historyOf(context),
    reference,
    period,
    channel: state.channel,
    filters: state.filters,
    dataEnd: latestDate(rows),
  }))
    .filter((anomaly) => !anomaly.mirrorsSlice && !echoesOutage(anomaly))
    .map(describeAnomaly);
  insightsByRows.set(rows, { key, insights });
  return insights;
}

function sortControls(block, context) {
  const group = element('div', 'insight-sort');
  group.setAttribute('role', 'tablist');
  group.setAttribute('aria-label', 'Сортировка инсайтов');
  for (const option of [
    { value: 'influence', label: 'Влияние' },
    { value: 'chronology', label: 'Хронология' },
  ]) {
    const button = element('button', 'insight-sort__tab', option.label);
    button.type = 'button';
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(option.value === selectedInsightSort));
    button.addEventListener('click', () => {
      selectedInsightSort = option.value;
      renderInsights(block, context);
    });
    group.append(button);
  }
  return group;
}

function insightRow(block, context, insight, index) {
  const text = insightText(insight, context);
  const selected = context.state.focus === insight.date;
  const row = element('button', `insight-row insight-row--${insight.tone}`);
  row.type = 'button';
  row.title = text.sentence;
  row.setAttribute('data-focus-date', insight.date);
  row.setAttribute('data-insight-index', String(index));
  row.setAttribute('aria-pressed', String(selected));
  row.setAttribute('aria-label', text.sentence);

  const headline = element('span', 'insight-row__headline');
  headline.append(
    element('span', 'insight-row__dot'),
    element('span', 'insight-row__date', formatDate(insight.date)),
    element('span', 'insight-row__comment', text.title),
    element('span', 'insight-row__delta', text.delta),
  );
  const detail = element('span', 'insight-row__detail');
  detail.append(element('span', 'insight-row__slice', text.detail), element('span', 'insight-row__value', text.value));
  row.append(headline, detail);
  row.addEventListener('click', () => {
    context.setState({ ...context.state, focus: selected ? null : insight.date });
    block.element.querySelector(`[data-focus-date="${insight.date}"][data-insight-index="${index}"]`)?.focus();
  });
  return row;
}

/** Пустой список объясняется по-разному: выходные, нехватка истории или действительно ровный период. */
export function noAnomaliesText(context) {
  const coverage = anomalyCoverage({ rows: historyOf(context), period: context.period, dataEnd: latestDate(context.rows) });
  if (coverage.workingDays === 0) return ['Нет рабочих дней', 'Аномалии ищутся только по рабочим дням, выходные не оцениваются.'];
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

export function renderInsights(block, context) {
  block.setTitle('Инсайты');
  /* Комментарии считает правило, а не агент: AI-пометка им не положена (`D-33`) */
  block.setNote(null);
  if (context.slice.length === 0) {
    block.setState(EMPTY);
    return;
  }

  const insights = sortInsights(insightsOf(context), selectedInsightSort);
  const content = element('div', 'insights');
  content.append(sortControls(block, context));
  if (insights.length === 0) {
    content.append(noAnomalies(context));
  } else {
    const list = element('div', 'insight-list');
    insights.slice(0, VISIBLE_INSIGHTS).forEach((insight, index) => list.append(insightRow(block, context, insight, index)));
    content.append(list);
  }
  block.setContent(content);
}
