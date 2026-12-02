/*
  Страница «Подбор инцидентов» — docs/blocks-incident-rules.md. Карточка правила пересчитывает себя на каждом шаге
  ползунка, в URL порог уходит на отпускании: ссылка несёт подобранные пороги, история не копит кадры перетаскивания
*/

import { EMPTY } from '../shell/block.js';
import { hScroll } from '../components/h-scroll.js';
import { segmented } from '../components/segmented.js';
import { slider } from '../components/slider.js';
import { statusPanel } from '../components/status-panel.js';
import {
  CHANNEL_CUT, DECLINE_RULE, DROP_RULE, NO_PLAN, PLAN_RULE, RULE_PARAMS, SEGMENTS_WITHOUT_PLAN, SEGMENT_CUT, SERIES_RULE, SHORT_HISTORY,
  TRIGGER_CUT, evaluateRule, normalizeRules, ruleHistory, rulesToText,
} from '../core/incident-rules.js';
import { bindShortWords, formatBucket, formatCount, formatDate, formatDateRange, formatDayRange, formatNumber, formatShare, formatVoc, plural } from '../core/format.js';
import { element } from '../ui/dom.js';

const LIST_LIMIT = 20;
/* Столько подписей оси помещается в карточку половинной ширины */
const AXIS_LABELS = 12;

const CUT_OPTIONS = [
  { value: CHANNEL_CUT, label: 'Канал' },
  { value: SEGMENT_CUT, label: 'Сегменты' },
  { value: TRIGGER_CUT, label: 'Триггеры', title: 'Топ-15 триггеров канала по числу оценок' },
];
const STEP_OPTIONS = [
  { value: 'week', label: 'Недели' },
  { value: 'month', label: 'Месяцы' },
  { value: 'quarter', label: 'Кварталы' },
];

const INCIDENTS = ['инцидент', 'инцидента', 'инцидентов'];
const WEEKS = ['неделя', 'недели', 'недель'];
const SLICE_FORMS = { [SEGMENT_CUT]: ['сегменте', 'сегментах', 'сегментах'], [TRIGGER_CUT]: ['триггере', 'триггерах', 'триггерах'] };
const counted = (count, forms) => `${formatCount(count)} ${plural(count, forms)}`;

const points = { format: formatVoc };
const ratings = { format: formatCount, title: 'День с меньшим числом оценок в расчёт не идёт' };
const workdays = { format: (value) => `${formatCount(value)}\u00a0дн`, title: 'Рабочие дни: выходные и праздники не считаются и серию не прерывают' };

const RULES = {
  [PLAN_RULE]: {
    title: 'Ниже плана',
    hint: 'VOC дня ниже нижней границы плана канала. Дни подряд — один инцидент.',
    params: {
      planGap: { label: 'Ниже границы плана на', ...points },
      planRatings: { label: 'Оценок за день, от', ...ratings },
    },
  },
  [SERIES_RULE]: {
    title: 'Ниже плана несколько дней подряд',
    hint: 'Пороги по умолчанию — как у «Инцидента» в календаре событий.',
    params: {
      seriesGap: { label: 'Ниже границы плана на', ...points },
      seriesDays: { label: 'Дней подряд, от', ...workdays },
      seriesRatings: { label: 'Оценок за день, от', ...ratings },
    },
  },
  [DROP_RULE]: {
    title: 'Снижение к своему уровню',
    hint: 'VOC дня против 10 предыдущих рабочих дней. Случайные колебания отсеиваются, как у «Критического снижения».',
    params: {
      dropShare: { label: 'Снижение от своего среднего на', format: formatShare },
      dropDays: { label: 'Дней подряд, от', ...workdays },
    },
  },
  [DECLINE_RULE]: {
    title: 'Затяжное снижение',
    hint: 'Линия тренда по неделям опускается за всё окно. Одна плохая неделя тренда не делает.',
    params: {
      declineGap: { label: 'Снижение за окно на', ...points },
      declineWeeks: { label: 'Окно', format: (value) => counted(value, WEEKS), title: '13 недель — квартал, 26 — полгода, 52 — год' },
    },
  },
};

const UNAVAILABLE = {
  [NO_PLAN]: () => ({ title: 'План канала не загружен', detail: 'Правило сравнивает VOC с планом. Загрузите лист plan.' }),
  [SEGMENTS_WITHOUT_PLAN]: () => ({ title: 'План сегментов не ведётся', detail: 'Выберите разрез «Канал» или «Триггеры».' }),
  [SHORT_HISTORY]: (history, rules) => ({
    title: 'Мало истории',
    detail: `Полных недель в выгрузке: ${formatCount(history.weeks.length)}, а окно — ${counted(rules.declineWeeks, WEEKS)}. Уменьшите окно или загрузите данные за больший срок.`,
  }),
};

const historyOf = ({ channelRows, reference, state }, cut) => ruleHistory({ channelRows, reference, channel: state.channel, cut });

export function renderIncidentRules(block, context) {
  const { state, label, setState } = context;
  const rules = normalizeRules(state.rules);
  block.setTitle(`Подбор инцидентов · ${label('channel', state.channel)}`);
  const history = historyOf(context, rules.cut);
  if (!history) {
    block.setHead();
    block.setState(EMPTY);
    return;
  }
  const choose = (change) => setState({ ...context.state, rules: { ...normalizeRules(context.state.rules), ...change } });
  block.setHead({
    controls: [
      segmented({ label: 'Разрез', options: CUT_OPTIONS, selected: rules.cut, onSelect: (cut) => choose({ cut }) }),
      segmented({ label: 'Шаг', options: STEP_OPTIONS, selected: rules.step, onSelect: (step) => choose({ step }) }),
    ],
    actions: rulesToText({ ...rules, cut: undefined, step: undefined })
      ? [{ id: 'rules-reset', label: 'Вернуть пороги по умолчанию', icon: 'reset', onClick: () => setState({ ...context.state, rules: { cut: rules.cut, step: rules.step } }) }]
      : [],
  });
  block.setContent(element('p', 'incident-rules__caption', bindShortWords(
    `Вся выгрузка: ${formatDateRange(history.from, history.to)}. Инцидент стоит в периоде, в котором правило сработало. Календарь событий эти пороги не меняют.`,
  )));
}

function bucketName({ from, to }, step) {
  return step === 'week' ? formatDayRange(from, to) : formatBucket(from, step);
}

const axisName = ({ from }, step) => (step === 'week' ? formatDate(from).slice(0, 5) : formatBucket(from, step));

function barsNode(buckets, step) {
  const top = Math.max(1, ...buckets.map(({ count }) => count));
  const every = Math.ceil(buckets.length / AXIS_LABELS);
  const list = element('ol', `incident-bars${every > 1 ? ' incident-bars--dense' : ''}`);
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', 'Инциденты по периодам');
  buckets.forEach((bucket, index) => {
    const value = bucket.checked ? counted(bucket.count, INCIDENTS) : 'истории ещё не хватает';
    const item = element('li', `incident-bars__item${bucket.count ? '' : ' incident-bars__item--zero'}`);
    item.title = `${bucketName(bucket, step)}: ${value}`;
    const count = element('span', 'incident-bars__count', bucket.checked ? formatCount(bucket.count) : '–');
    const bar = element('span', 'incident-bars__bar');
    bar.style.setProperty('--bar', String(bucket.count / top));
    const name = element('span', 'incident-bars__name', index % every === 0 ? axisName(bucket, step) : '');
    for (const node of [count, bar, name]) node.setAttribute('aria-hidden', 'true');
    item.append(count, bar, name, element('span', 'visually-hidden', item.title));
    list.append(item);
  });
  return list;
}

function cellsOf(event, rule, { cut, name }) {
  const gap = rule === DECLINE_RULE ? `с ${formatVoc(event.startVoc)} до ${formatVoc(event.voc)}` : formatVoc(event.voc);
  return [
    formatDate(event.firedAt), ...(cut === CHANNEL_CUT ? [] : [name(event.key)]), formatDayRange(event.from, event.to),
    formatCount(event.ratings), gap, formatNumber(event.gap, 2),
  ];
}

function eventsTable(events, rule, view) {
  const table = element('table', 'incident-list');
  const row = (tag, cells) => {
    const node = element('tr');
    node.append(...cells.map((text) => {
      const cell = element(tag, null, text);
      if (tag === 'th') cell.scope = 'col';
      return cell;
    }));
    return node;
  };
  const head = element('thead');
  const gapName = { [DROP_RULE]: 'Ниже среднего на', [DECLINE_RULE]: 'Снижение' }[rule] ?? 'Ниже плана на';
  const sliceName = view.cut === SEGMENT_CUT ? 'Сегмент' : 'Триггер';
  head.append(row('th', ['Сработало', ...(view.cut === CHANNEL_CUT ? [] : [sliceName]), 'Период', 'Оценок', rule === DECLINE_RULE ? 'VOC по тренду' : 'VOC', gapName]));
  const body = element('tbody');
  body.append(...events.slice(0, LIST_LIMIT).map((event) => row('td', cellsOf(event, rule, view))));
  table.append(head, body);
  return table;
}

function totalNode({ events, slices }, cut) {
  const total = element('p', 'incident-rule__total');
  const where = SLICE_FORMS[cut] && events.length ? `в ${counted(slices, SLICE_FORMS[cut])}` : 'за всю выгрузку';
  total.append(element('span', 'incident-rule__count', formatCount(events.length)), element('span', 'incident-rule__unit', `${plural(events.length, INCIDENTS)} ${where}`));
  return total;
}

function createRuleView(rule) {
  const { hint, params } = RULES[rule];
  const node = element('div', 'incident-rule');
  const controls = element('div', 'incident-rule__controls');
  const result = element('div', 'incident-rule__result');
  const details = element('details', 'incident-rule__details');
  const list = element('div');
  details.append(element('summary', 'incident-rule__summary', 'Список инцидентов'), list);
  const view = { node, context: null };

  const draw = (rules) => {
    const { context } = view;
    const history = historyOf(context, rules.cut);
    const outcome = evaluateRule(rule, rules, history);
    details.hidden = outcome.events.length === 0;
    if (outcome.unavailable) {
      result.replaceChildren(statusPanel('incident-rule__none', UNAVAILABLE[outcome.unavailable](history, rules)));
      return;
    }
    result.replaceChildren(totalNode(outcome, rules.cut), barsNode(outcome.buckets, rules.step));
    const name = (key) => context.label(rules.cut, key);
    const rest = outcome.events.length > LIST_LIMIT
      ? [element('p', 'incident-rules__caption', `Показаны последние ${formatCount(LIST_LIMIT)} из ${formatCount(outcome.events.length)}`)] : [];
    list.replaceChildren(hScroll(eventsTable(outcome.events, rule, { cut: rules.cut, name }), { label: `Список инцидентов: ${RULES[rule].title}` }), ...rest);
  };

  const withParam = (key, value) => ({ ...normalizeRules(view.context.state.rules), [key]: value });
  const sliders = Object.entries(params).map(([key, options]) => {
    const { min, max, step, initial } = RULE_PARAMS[key];
    const control = slider({
      ...options, min, max, step, value: initial,
      onInput: (value) => draw(withParam(key, value)),
      onChange: (value) => view.context.setState({ ...view.context.state, rules: withParam(key, value) }),
    });
    controls.append(control.field);
    return { key, control };
  });
  node.append(element('p', 'incident-rules__caption', bindShortWords(hint)), controls, result, details);

  view.update = (context) => {
    view.context = context;
    const rules = normalizeRules(context.state.rules);
    for (const { key, control } of sliders) control.setValue(rules[key]);
    draw(rules);
  };
  return view;
}

const views = new WeakMap();

/** Карточка одного правила; узлы ползунков живут между отрисовками — иначе шаг клавиатуры терял бы фокус. */
export const incidentRule = (rule) => (block, context) => {
  block.setTitle(RULES[rule].title);
  block.setHead();
  if (!historyOf(context, normalizeRules(context.state.rules).cut)) {
    block.setState(EMPTY);
    return;
  }
  if (!views.has(block)) views.set(block, createRuleView(rule));
  const view = views.get(block);
  view.update(context);
  if (!block.element.contains(view.node)) block.setContent(view.node);
};
