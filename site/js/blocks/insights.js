import { ABOVE, BELOW, VOC_METRIC, anomalyCoverage, detectAnomalies, earliestDate, latestDate } from '../anomalies.js';
import { EMPTY } from '../block.js';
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
import { segmented } from '../segmented.js';

const VISIBLE_INSIGHTS = 10;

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

/* День без единой оценки среза — одна строка «Оценки пропали», если она есть, а не по строке на разрез */
function withoutOutageEchoes(anomalies) {
  const outages = new Set(
    anomalies.filter(({ metric, dimension, value }) => metric !== VOC_METRIC && dimension === 'channel' && value === 0).map(({ date }) => date),
  );
  return anomalies.filter(({ metric, dimension, ratings, date }) => !(metric !== VOC_METRIC && dimension !== 'channel' && ratings === 0 && outages.has(date)));
}

/** Строка инсайта словами; числа — по правилам дашборда (`D-20`, `D-21`). */
export function insightText(insight, { label, state }) {
  const isVoc = insight.metric === VOC_METRIC;
  const ai = Boolean(insight.comment);
  const title = insight.comment ?? TITLES[insight.subject][insight.direction][insight.severity];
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
    ai,
    detail: [slice, ...notes].join(' · '),
    value,
    delta,
    sentence: `${formatDate(insight.date)}. ${title}${ai ? ' — комментарий AI' : ''}. ${[slice, ...notes].join(', ')}. ` +
      `${value}, ${delta} к среднему за ${windowDays}`,
  };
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
  const insights = withoutOutageEchoes(anomalies.filter(({ duplicateOf }) => !duplicateOf)).map(describeAnomaly);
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
      renderInsights(block, context);
    },
  });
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
  const comment = element('span', 'insight-row__comment', text.title);
  if (text.ai) comment.prepend(icon('sparkle', 'insight-row__ai'));
  headline.append(
    element('span', 'insight-row__dot'),
    element('span', 'insight-row__date', formatDate(insight.date)),
    comment,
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
    const list = element('div', 'insight-list');
    visible.forEach((insight, index) => list.append(insightRow(block, context, insight, index)));
    content.append(list);
  }
  block.setContent(content);
}
