/*
  Страница «Подбор инцидентов» — docs/blocks-incident-rules.md. Карточка правила пересчитывает себя на каждом шаге
  ползунка, в URL порог уходит на отпускании: ссылка несёт подобранные пороги, история не копит кадры перетаскивания
*/

import { EMPTY } from '../shell/block.js';
import { pagingButtons } from '../components/paging.js';
import { checkChips } from '../components/check-chips.js';
import { segmented } from '../components/segmented.js';
import { slider } from '../components/slider.js';
import { statusPanel } from '../components/status-panel.js';
import {
  CHANNEL_CUT, DECLINE_RULE, DROP_RULE, NO_PLAN, OS_CUT, PLAN_RULE, RULE_PARAMS, SEGMENT_CUT, SERIES_RULE, SHORT_HISTORY, SPARSE_SLICES,
  TRIGGER_CUT, VERSION_CUT, countIncidents, cutText, cutsFor, cutsOf, evaluateRule, incidentMembers, normalizeRules, paramRange, profileValues, ruleHistory, rulesToText,
} from '../core/incident-rules.js';
import { bindShortWords, formatBucket, formatCount, formatDate, formatDateRange, formatDayRange, formatMonth, formatNumber, formatRatings, formatShare, formatVoc, plural } from '../core/format.js';
import { spansYears } from '../core/timeseries.js';
import { element } from '../ui/dom.js';

const LIST_PAGE = 5;
const SHOWN_MEMBERS = 3;
const PROFILE_POINTS = 40;
/* Профиль уступает странице между точками, когда прошло столько миллисекунд */
const PROFILE_SLICE_MS = 12;
/* Столько подписей оси помещается в карточку половинной ширины */
const AXIS_LABELS = 12;

const CUT_OPTIONS = [
  { value: CHANNEL_CUT, label: 'По каналу' },
  { value: SEGMENT_CUT, label: 'По сегментам' },
  { value: TRIGGER_CUT, label: 'По триггерам', title: 'Топ-15 триггеров канала по числу оценок' },
  { value: OS_CUT, label: 'По ОС', title: 'Операционные системы устройств: Android и iOS' },
  { value: VERSION_CUT, label: 'По версиям', title: 'Версии приложения на Android и iOS, от 100 оценок за выгрузку' },
];
/* Что проверяют правила при выбранном варианте «Искать снижение» */
const CUT_SCOPES = {
  [CHANNEL_CUT]: 'Проверяется VOC канала целиком, по всем оценкам вместе.',
  [SEGMENT_CUT]: 'Каждый сегмент проверяется отдельно.',
  [TRIGGER_CUT]: 'Каждый из топ-15 триггеров проверяется отдельно.',
  [OS_CUT]: 'Android и iOS проверяются отдельно.',
  [VERSION_CUT]: 'Каждая версия приложения проверяется отдельно.',
};
const SEVERAL_CUTS_SCOPE = 'Одно снижение может посчитаться в каждом включённом варианте.';
const STEP_OPTIONS = [
  { value: 'week', label: 'Недели' },
  { value: 'month', label: 'Месяцы' },
  { value: 'quarter', label: 'Кварталы' },
];

const INCIDENTS = ['инцидент', 'инцидента', 'инцидентов'];
const WEEKS = ['неделя', 'недели', 'недель'];
const SLICE_FORMS = { [SEGMENT_CUT]: ['сегменте', 'сегментах', 'сегментах'], [TRIGGER_CUT]: ['триггере', 'триггерах', 'триггерах'], [OS_CUT]: ['ОС', 'ОС', 'ОС'], [VERSION_CUT]: ['версии', 'версиях', 'версиях'] };
const CUT_NAMES = { [CHANNEL_CUT]: 'канал', [SEGMENT_CUT]: 'сегменты', [TRIGGER_CUT]: 'триггеры', [OS_CUT]: 'ОС', [VERSION_CUT]: 'версии' };
const MEMBER_CAPTIONS = { [SEGMENT_CUT]: 'Сегменты', [TRIGGER_CUT]: 'Триггеры', [OS_CUT]: 'ОС', [VERSION_CUT]: 'Версии' };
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
  [SPARSE_SLICES]: (history, rules, rule) => ({
    title: 'Мало оценок',
    detail: rule === DECLINE_RULE
      ? `Нет окна в ${counted(rules.declineWeeks, WEEKS)} с достаточным числом оценок. Уменьшите окно или ищите снижение по каналу.`
      : 'Ни в один день правило не с чем сравнить. Ищите снижение по каналу или загрузите данные за больший срок.',
  }),
  [SHORT_HISTORY]: (history, rules) => ({
    title: 'Мало истории',
    detail: `Полных недель в выгрузке: ${formatCount(history.weeks.length)}, а окно — ${counted(rules.declineWeeks, WEEKS)}. Уменьшите окно или загрузите данные за больший срок.`,
  }),
};

/* Разрезы ссылки, которых у канала нет, не считаются; не осталось ни одного — канал целиком */
const shownRules = ({ channelRows, state }) => {
  const rules = normalizeRules(state.rules);
  const available = cutsFor(channelRows, state.channel);
  return { ...rules, cut: cutText(cutsOf(rules.cut).filter((cut) => available.includes(cut))) };
};
const historyOf = ({ channelRows, reference, state }, cut) => ruleHistory({ channelRows, reference, channel: state.channel, cut });

export function renderIncidentRules(block, context) {
  const { state, label, setState, channelRows } = context;
  const rules = shownRules(context);
  const cuts = cutsFor(channelRows, state.channel);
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
      segmented({ label: 'Период столбиков', caption: 'На графиках', options: STEP_OPTIONS, selected: rules.step, onSelect: (step) => choose({ step }) }),
    ],
    actions: rulesToText({ ...rules, cut: undefined, step: undefined })
      ? [{ id: 'rules-reset', label: 'Вернуть пороги по умолчанию', icon: 'reset', onClick: () => setState({ ...context.state, rules: { cut: normalizeRules(context.state.rules).cut, step: rules.step } }) }]
      : [],
  });
  const about = element('div', 'incident-rules__about');
  const scope = element('div', 'incident-rules__cut');
  scope.append(
    checkChips({
      label: 'Искать снижение', caption: 'Искать снижение', allLabel: 'Везде', options: CUT_OPTIONS.filter(({ value }) => cuts.includes(value)), selected: cutsOf(rules.cut),
      /* Разрезы, которых у этого канала нет, остаются в ссылке: на другом канале они вернутся */
      onChange: (chosen) => choose({ cut: cutText([...chosen, ...cutsOf(normalizeRules(state.rules).cut).filter((cut) => !cuts.includes(cut))]) }),
    }),
    element('p', 'incident-rules__scope', bindShortWords(CUT_SCOPES[rules.cut] ?? SEVERAL_CUTS_SCOPE)),
  );
  about.append(scope, element('p', 'incident-rules__caption', bindShortWords(
    `Вся выгрузка: ${formatDateRange(history.from, history.to)}. План — общий план канала. Столбики над ползунком — сколько инцидентов даст каждый порог. Календарь событий эти пороги не меняют.`,
  )));
  block.setContent(about);
}

function bucketName({ from, to }, step) {
  return step === 'week' ? formatDayRange(from, to) : formatBucket(from, step);
}

const axisName = ({ from }, step, withYear) => {
  if (step === 'month') return formatMonth(from, withYear);
  return step === 'week' ? formatDate(from).slice(0, 5) : formatBucket(from, step);
};

function barsNode(buckets, step) {
  const top = Math.max(1, ...buckets.map(({ count }) => count));
  const every = Math.ceil(buckets.length / AXIS_LABELS);
  const list = element('ol', `incident-bars${every > 1 ? ' incident-bars--dense' : ''}`);
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', 'Инциденты по периодам');
  buckets.forEach((bucket, index) => {
    const value = bucket.checked ? counted(bucket.count, INCIDENTS) : 'правило не с чем сравнить';
    const item = element('li', `incident-bars__item${bucket.count ? '' : ' incident-bars__item--zero'}`);
    item.title = `${bucketName(bucket, step)}: ${value}`;
    const count = element('span', 'incident-bars__count', bucket.checked ? formatCount(bucket.count) : '–');
    const bar = element('span', 'incident-bars__bar');
    bar.style.setProperty('--bar', String(bucket.count / top));
    const name = element('span', 'incident-bars__name', index % every === 0 ? axisName(bucket, step, spansYears(buckets)) : '');
    for (const node of [count, bar, name]) node.setAttribute('aria-hidden', 'true');
    item.append(count, bar, name, element('span', 'visually-hidden', item.title));
    list.append(item);
  });
  return list;
}

const daysCaption = (rule, event) => (rule === DECLINE_RULE ? counted(event.length, WEEKS) : `${formatCount(event.length)}\u00a0дн`);

/* Чем инцидент объясняется: у каждого разреза — до трёх значений, тянувших VOC вниз сильнее прочих */
function memberRow({ cut, members }, label) {
  if (!members.length) return null;
  const row = element('div', 'incident-item__members');
  const values = element('dd', 'incident-item__values');
  for (const { key, voc, ratings: count } of members.slice(0, SHOWN_MEMBERS)) {
    const value = element('span', 'incident-item__member', label(cut, key));
    value.title = formatRatings(count);
    value.append(element('span', 'incident-item__voc', ` ${formatVoc(voc)}`), element('span', 'visually-hidden', `, ${formatRatings(count)}`));
    values.append(value);
  }
  const rest = members.slice(SHOWN_MEMBERS);
  if (rest.length) {
    const more = element('span', 'incident-item__rest', `и ещё ${formatCount(rest.length)}`);
    const names = rest.map(({ key, voc }) => `${label(cut, key)} ${formatVoc(voc)}`);
    more.title = names.join('\n');
    more.append(element('span', 'visually-hidden', `: ${names.join(', ')}`));
    values.append(more);
  }
  row.append(element('dt', 'incident-item__caption', MEMBER_CAPTIONS[cut]), values);
  return row;
}

function incidentNode(event, rule, { history, label }) {
  const item = element('li', 'incident-item');
  item.tabIndex = -1;
  const head = element('p', 'incident-item__head');
  head.append(element('span', 'incident-item__dates', `${formatDayRange(event.from, event.to)} · ${daysCaption(rule, event)}`));
  if (history.cut !== CHANNEL_CUT) head.append(element('span', 'incident-item__slice', event.cut === CHANNEL_CUT ? 'Канал целиком' : label(event.cut, event.key)));
  const level = { [DROP_RULE]: 'ниже своего среднего', [DECLINE_RULE]: 'ниже начала спуска' }[rule] ?? 'ниже плана';
  const detail = element('p', 'incident-item__detail', `VOC ${formatVoc(event.voc)}, на ${formatVoc(event.gap)} ${level} · ${formatRatings(event.ratings)} · сработало ${formatDate(event.firedAt)}`);
  const members = element('dl', 'incident-item__list');
  members.append(...incidentMembers(event, history).map((group) => memberRow(group, label)).filter(Boolean));
  item.append(head, detail, ...(members.childNodes.length ? [members] : []));
  return item;
}

function fillTotal(total, { events, slices, byCut, perMonth }, cut) {
  const where = SLICE_FORMS[cut] && events.length ? `в ${counted(slices, SLICE_FORMS[cut])}` : 'за всю выгрузку';
  const split = byCut.length > 1 && events.length ? [element('span', 'incident-rule__split', `Из них: ${byCut.map(({ cut: part, count }) => `${CUT_NAMES[part]} ${count === null ? '– (мало оценок)' : formatCount(count)}`).join(', ')}`)] : [];
  total.replaceChildren(element('span', 'incident-rule__count', formatCount(events.length)), element('span', 'incident-rule__unit', `${plural(events.length, INCIDENTS)} ${where}${events.length && perMonth !== null ? `, в среднем ${formatNumber(perMonth, 1)} в месяц` : ''}`), ...split);
}

function createRuleView(rule) {
  const { hint, params } = RULES[rule];
  const node = element('div', 'incident-rule');
  const controls = element('div', 'incident-rule__controls');
  const result = element('div', 'incident-rule__result');
  const bars = element('div');
  const list = element('div', 'incident-rule__incidents');
  /* Один узел на все пересчёты: новое число при движении ползунка озвучивается */
  const total = element('p', 'incident-rule__total');
  total.setAttribute('role', 'status');
  const view = { node, context: null, shown: LIST_PAGE, scope: null, job: null };

  const drawList = (outcome, history) => {
    list.hidden = outcome.events.length === 0;
    const { label } = view.context;
    const items = element('ol', 'incident-rule__list');
    items.setAttribute('role', 'list');
    items.setAttribute('aria-label', `Инциденты: ${RULES[rule].title}`);
    items.append(...outcome.events.slice(0, view.shown).map((event) => incidentNode(event, rule, { history, label })));
    const count = outcome.events.length;
    const shown = Math.min(view.shown, count);
    const page = (next, focusAt) => {
      view.shown = next;
      drawList(outcome, history);
      return list.querySelectorAll('.incident-item')[focusAt];
    };
    const buttons = pagingButtons({
      shown, total: count, page: LIST_PAGE, moreLabel: `Показать ещё инциденты: ${RULES[rule].title}`, collapseLabel: `Скрыть инциденты: ${RULES[rule].title}`,
      onMore: () => page(shown + LIST_PAGE, shown), onCollapse: () => page(LIST_PAGE, 0),
    });
    const footer = element('div', 'incident-rule__paging');
    footer.append(element('span', 'incident-rules__caption', `Показано ${formatCount(shown)} из ${formatCount(count)}`), ...buttons);
    list.replaceChildren(items, footer);
  };

  const draw = (rules) => {
    const { context } = view;
    const history = historyOf(context, rules.cut);
    const outcome = evaluateRule(rule, rules, history);
    drawList(outcome, history);
    if (outcome.unavailable) {
      result.replaceChildren(statusPanel('incident-rule__none', UNAVAILABLE[outcome.unavailable](history, rules, rule)));
      return;
    }
    fillTotal(total, outcome, rules.cut);
    if (!result.contains(total)) result.replaceChildren(total, bars);
    bars.replaceChildren(barsNode(outcome.buckets, rules.step));
  };

  /* В ссылку — выбранный разрез, даже если на этом канале его нет: на другом канале он вернётся */
  const withParam = (key, value) => ({ ...normalizeRules(view.context.state.rules), [key]: value });
  const shownWith = (key, value) => ({ ...shownRules(view.context), [key]: value });
  const sliders = Object.entries(params).map(([key, options]) => {
    const { min, max, step, initial } = RULE_PARAMS[key];
    const control = slider({
      ...options, min, max, step, value: initial,
      onInput: (value) => draw(shownWith(key, value)),
      onChange: (value) => view.context.setState({ ...view.context.state, rules: withParam(key, value) }),
    });
    controls.append(control.field);
    /* `history` и `basis` — для чего посчитан показанный профиль: другой порог того же ползунка его не меняет */
    return { key, control, history: null, basis: null };
  });
  node.append(element('p', 'incident-rules__caption', bindShortWords(hint)), controls, result, list);

  /* Профили — после карточки и по частям: у «Снижения» один порог считается десятки миллисекунд */
  const drawProfiles = (rules, history, ranges) => {
    const job = {};
    view.job = job;
    const stale = sliders.filter((item) => {
      const others = Object.keys(params).filter((key) => key !== item.key).map((key) => rules[key]);
      const basis = JSON.stringify([ranges.get(item.key), others]);
      if (item.history === history && item.basis === basis) return false;
      item.control.setProfile(null);
      /* Прерванный расчёт не считается показанным */
      item.history = null;
      item.next = { history, basis };
      return true;
    });
    const queue = stale.flatMap(({ key }) => profileValues(key, ranges.get(key), PROFILE_POINTS).map((value) => ({ key, value })));
    const counts = new Map(stale.map(({ key }) => [key, []]));
    const finish = (key) => {
      const points = counts.get(key);
      const top = Math.max(1, ...points.map(({ count }) => count));
      const { format } = params[key];
      const slot = stale.find((item) => item.key === key);
      Object.assign(slot, slot.next);
      slot.control.setProfile(points.map(({ value, count }) => ({
        value, level: count / top, title: `${format(value)}: ${counted(count, INCIDENTS)}`,
      })));
    };
    const work = () => {
      if (view.job !== job) return;
      const started = Date.now();
      do {
        const { key, value } = queue.shift();
        counts.get(key).push({ value, count: countIncidents(rule, { ...rules, [key]: value }, history) });
        if (queue[0]?.key !== key) finish(key);
      } while (queue.length && Date.now() - started < PROFILE_SLICE_MS);
      if (queue.length) setTimeout(work, 0);
    };
    if (queue.length) setTimeout(work, 0);
  };

  view.update = (context) => {
    view.context = context;
    const rules = shownRules(context);
    /* Другой канал или разрез — другой список: раскрытые порции к нему не относятся */
    const scope = `${context.state.channel}|${rules.cut}`;
    if (view.scope !== scope) Object.assign(view, { scope, shown: LIST_PAGE });
    const history = historyOf(context, rules.cut);
    const ranges = new Map(sliders.map(({ key }) => [key, paramRange(key, rules, history)]));
    for (const { key, control } of sliders) {
      control.setRange(ranges.get(key));
      control.setValue(rules[key]);
    }
    draw(rules);
    drawProfiles(rules, history, ranges);
  };
  return view;
}

const views = new WeakMap();

/** Карточка одного правила; узлы ползунков живут между отрисовками — иначе шаг клавиатуры терял бы фокус. */
export const incidentRule = (rule) => (block, context) => {
  block.setTitle(RULES[rule].title);
  block.setHead();
  if (!historyOf(context, shownRules(context).cut)) {
    block.setState(EMPTY);
    return;
  }
  if (!views.has(block)) views.set(block, createRuleView(rule));
  const view = views.get(block);
  view.update(context);
  if (!block.element.contains(view.node)) block.setContent(view.node);
};
