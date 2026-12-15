/*
  Страница «Сравнение выборок» (docs/blocks-rollout.md): список пинов с названием и датой начала, сравнение клиентов раскатки и остальных,
  продукты, триггеры, проблемы и категории негатива обеих групп. Продукт раскатки может быть любым. Период и фильтры — шапки дашборда. Расчёт — core/rollout.js, списки — state/rollouts.js
*/

import { EMPTY, ERROR, LOADING } from '../shell/block.js';
import { compareChart, compareLegend } from '../components/compare-lines.js';
import { legendItem, legendList } from '../components/legend.js';
import { delta } from '../components/delta.js';
import { emptyValue } from '../components/empty-value.js';
import { pagingButtons } from '../components/paging.js';
import { periodScaleMemory, scaleTabs } from '../components/scale-tabs.js';
import { segmented } from '../components/segmented.js';
import { emptyTableRow, statusPanel } from '../components/status-panel.js';
import { valueDelta } from '../components/value-delta.js';
import { bindShortWords, formatCount, formatDate, formatDelta, formatInterval, formatRatings, formatShare, formatVoc, plural } from '../core/format.js';
import { OS_ANDROID, OS_IOS } from '../core/dimensions.js';
import { offersVersions, versionOsChoices } from '../core/antidrivers.js';
import { isIsoDate } from '../core/dates.js';
import { trendOf } from '../core/metrics.js';
import { SCALE_OPTIONS, buildTimeSeries } from '../core/timeseries.js';
import { parsePinText } from '../core/pin-list.js';
import { recentCache } from '../core/recent.js';
import { MINIMUM_CLIENTS, PIN_KINDS, compareCategories, compareGroups, compareMarks, compareProblems, compareVersions, compareVoc, gapScale, matchPins, periodBefore, rolloutMark, rolloutScale, rolloutSeries, splitByPins } from '../core/rollout.js';
import { appState, postJson } from '../io/desktop.js';
import { PIN_FILE_TYPES, readPinFile } from '../io/pin-file.js';
import { NAME_MAX, currentRollout, listRollouts, removeRollout, saveRollout } from '../state/rollouts.js';
import { element } from '../ui/dom.js';
import { DELTA_SHAPES, GROWTH, valueNode } from './metric-card.js';
import { GROUPS, gapNode, marksChart } from './rollout-charts.js';

const PINS = ['пин', 'пина', 'пинов'];
const CONFIRM_MS = 4000;
const PAGE_ROWS = 10;
const CLIENTS = ['клиент', 'клиента', 'клиентов'];
const CUTS = [{ value: 'products', label: 'Продукты' }, { value: 'triggers', label: 'Триггеры' }, { value: 'problems', label: 'Проблемы' },
  { value: 'categories', label: 'Категории негатива' }];
/* Версии — только в канале с версиями приложения (АБМ), как разрез «Версии» ключевых срезов */
const VERSIONS_CUT = { value: 'versions', label: 'Версии' };
/* Платформа версий: по умолчанию обе одним списком, как на страницах ролей; уход с разреза «Версии» сбрасывает выбор */
const OS_BOTH = 'both';
const OS_OPTIONS = [{ value: OS_BOTH, label: 'Обе', title: 'Версии Android и iOS одним списком' }, { value: OS_ANDROID, label: 'Android' }, { value: OS_IOS, label: 'iOS' }];
let selectedOs = OS_BOTH;

/* Открытая форма: `{ id, name, date, text, message, form }`; пришли пины или сменился период — узел формы тот же, ввод и фокус на месте */
let draft = null;
/* Контекст последней отрисовки: форма переживает смену периода и фильтров, а её кнопки не должны вернуть прежние */
let latest = null;
/* Список не записался в хранилище окна: сказать, что он пропадёт после закрытия */
let storedFailed = false;
let selectedCut = 'products';
let shownRows = PAGE_ROWS;

const pinsText = (count) => `${formatCount(count)} ${plural(count, PINS)}`;

function button(text, className, action, onClick) {
  const node = element('button', className, text);
  node.type = 'button';
  node.dataset.action = action;
  node.addEventListener('click', onClick);
  return node;
}

/* Второе нажатие подтверждает: удалённый список вернёт только повторная загрузка */
function removeButton(onRemove) {
  let timer = null;
  const node = button('Удалить', 'rollout__button', 'rollout-remove', () => {
    if (node.dataset.confirm === 'true') {
      clearTimeout(timer);
      onRemove();
      return;
    }
    node.dataset.confirm = 'true';
    node.textContent = 'Точно удалить';
    timer = setTimeout(() => {
      delete node.dataset.confirm;
      node.textContent = 'Удалить';
    }, CONFIRM_MS);
  });
  return node;
}

function field(caption, control, hint) {
  const label = element('label', 'rollout-form__field');
  label.append(element('span', 'rollout-form__label', caption), control);
  if (hint) label.append(element('span', 'rollout-form__hint', bindShortWords(hint)));
  return label;
}

function parsedText({ pins, rejected, duplicates }) {
  if (!pins.length && !rejected) return '';
  return [
    `В списке ${pinsText(pins.length)}`,
    duplicates ? `повторов: ${formatCount(duplicates)}` : null,
    rejected ? `не похоже на пин: ${formatCount(rejected)}` : null,
  ].filter(Boolean).join(' · ');
}

/* Пины файла дописываются в поле: видно, что загружено, и список можно поправить до сохранения */
function fileControl(area, save, isOpen, onRead, onError) {
  const input = element('input', 'visually-hidden');
  input.type = 'file';
  input.accept = PIN_FILE_TYPES;
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  const pick = button('Загрузить пины из файла', 'rollout__button', 'rollout-file', () => input.click());
  input.addEventListener('change', async () => {
    const [file] = input.files;
    input.value = '';
    if (!file) return;
    pick.disabled = true;
    save.disabled = true;
    try {
      const { pins, rejected } = await readPinFile(file);
      /* Форму отменили, пока файл читался: его пины не должны попасть в другой список */
      if (!isOpen()) return;
      area.value = [area.value.trim(), pins.join('\n')].filter(Boolean).join('\n');
      onRead(rejected);
    } catch (error) {
      if (isOpen()) onError(error.message);
    } finally {
      pick.disabled = false;
      save.disabled = false;
    }
  });
  return [pick, input];
}

const focusAction = (block, ...actions) => actions.map((action) => block.element.querySelector(`[data-action="${action}"]`)).find(Boolean)?.focus();

function formNode(block) {
  const own = draft;
  const form = element('form', 'rollout-form');
  form.noValidate = true;
  const name = element('input', 'rollout-form__input');
  name.type = 'text';
  name.maxLength = NAME_MAX;
  name.placeholder = 'Например, новая форма платежа, 10 %';
  name.value = own.name;
  const date = element('input', 'rollout-form__input rollout-form__date');
  date.type = 'date';
  date.value = own.date;
  date.addEventListener('input', () => { own.date = date.value; });
  const area = element('textarea', 'rollout-form__input rollout-form__pins scroll-area');
  area.rows = 6;
  area.spellcheck = false;
  area.value = own.text;
  const status = element('p', 'rollout-form__status');
  status.setAttribute('role', 'status');
  const show = (message) => {
    own.message = message;
    status.textContent = message;
  };
  status.textContent = own.message;
  name.addEventListener('input', () => { own.name = name.value; });
  area.addEventListener('input', () => {
    own.text = area.value;
    show(parsedText(parsePinText(area.value)));
  });
  const save = element('button', 'rollout__button rollout__button--main', 'Сохранить');
  save.type = 'submit';
  save.dataset.action = 'rollout-save';
  const file = fileControl(area, save, () => draft === own, (rejected) => {
    own.text = area.value;
    const text = parsedText(parsePinText(area.value));
    show(rejected ? `${text} · пропущено в файле: ${formatCount(rejected)}` : text);
  }, show);
  const actions = element('div', 'rollout-form__actions');
  actions.append(...file, save);
  if (listRollouts().length) {
    actions.append(button('Отменить', 'rollout__button', 'rollout-cancel', () => {
      draft = null;
      renderRollout(block, latest);
      focusAction(block, 'rollout-edit', 'rollout-new');
    }));
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (save.disabled) return;
    const { pins } = parsePinText(area.value);
    if (!name.value.trim()) {
      show('Назовите раскатку');
      name.focus();
      return;
    }
    if (!isIsoDate(date.value)) {
      show('Укажите дату раскатки');
      date.focus();
      return;
    }
    if (!pins.length) {
      show('Вставьте пины или загрузите файл');
      area.focus();
      return;
    }
    const { id, stored } = saveRollout({ name: name.value, date: date.value, pins }, own.id);
    storedFailed = !stored;
    draft = null;
    latest.setState({ ...latest.state, rollout: id });
    focusAction(block, 'rollout-edit');
  });
  form.append(
    field('Название раскатки', name),
    field('Дата раскатки', date, 'С этого дня клиенты списка — в раскатке. До него все клиенты — вне раскатки.'),
    field('Пины клиентов', area, 'Клиенты, на которых раскатили: U-pin или X-pin. Загрузите файл CSV или Excel либо вставьте списком. Не все из них могли поставить оценку — это нормально. Список хранится только на этом компьютере и не попадает в ссылку.'),
    status,
    actions,
  );
  return form;
}

const openForm = (rollout = null) => {
  draft = { id: rollout?.id ?? null, name: rollout?.name ?? '', date: rollout?.date ?? '', text: rollout?.pins.join('\n') ?? '', message: '' };
};

/* Несколько раскаток — табами под заголовком: в шапке длинные названия переносили заголовок и кнопки */
function rolloutTabs(context, list, current) {
  return segmented({
    label: 'Раскатка',
    options: list.map(({ id, name }) => ({ value: id, label: name })),
    selected: current?.id,
    onSelect: (rollout) => context.setState({ ...context.state, rollout }),
    className: 'rollout__tabs',
  });
}

function headControls(block, context, current) {
  const open = (rollout) => {
    openForm(rollout);
    renderRollout(block, context);
    block.element.querySelector('.rollout-form__input')?.focus();
  };
  return [
    ...(current ? [
      button('Изменить', 'rollout__button', 'rollout-edit', () => open(current)),
      removeButton(() => {
        storedFailed = !removeRollout(current.id);
        context.setState({ ...context.state, rollout: undefined });
      }),
    ] : []),
    button('Новая раскатка', 'rollout__button', 'rollout-new', () => open(null)),
  ];
}

function matchCaption(current, pins) {
  const { kind, matched, total } = matchPins(current.pins, pins.data);
  if (!matched) {
    return statusPanel('rollout__none', {
      title: 'Клиенты раскатки ещё не ставили оценок',
      detail: `В списке ${pinsText(total)}, ни один не встретился в оценках. Если раскатка идёт давно, проверьте, что в файле U-pin или X-pin.`,
    });
  }
  const started = current.date ? `Раскатка с ${formatDate(current.date)} · ` : '';
  return element('p', 'rollout__caption', `${started}в списке ${pinsText(total)} · ставили оценки за всё время — ${formatCount(matched)} · сверяем по ${PIN_KINDS[kind]}`);
}

const API_PINS = 'api/data/pins';

/*
  Пины есть в каждой выгрузке НИБ и АБМ, но данные прежней версии приложения собраны без них: приложение достаёт их из
  загруженных файлов само, пока продакт заполняет форму. Узел один на страницу: смена фильтра не сбрасывает сообщение
*/
let preparing = null;
function preparingNode() {
  if (preparing) return preparing;
  preparing = element('div', 'rollout__notice');
  const show = (title, detail, action = null) => preparing.replaceChildren(statusPanel('rollout__none', { title, detail, action }));
  const prepare = async () => {
    show('Готовим данные для сравнения…', 'Достаём пины из загруженных оценок. Это нужно один раз и займёт несколько минут.');
    const result = await postJson(API_PINS).catch(() => null);
    const retry = { text: 'Повторить', className: 'rollout__button', onClick: prepare };
    if (!result) {
      show('Не удалось связаться с приложением', 'Перезапустите его и повторите.', retry);
      return;
    }
    show('Не удалось достать пины из оценок', result.failed ? result.errors.map(({ hint }) => hint).join(' ') : 'Повторите ещё раз.', retry);
    if (!result.failed) latest.requestPins({ fresh: true });
  };
  show('В данных нет пинов клиентов', 'Загрузите выгрузку НИБ или АБМ с колонками legalclientid (U-pin) или legclientauthorizedpersonid (X-pin).');
  appState().then((app) => app && prepare());
  return preparing;
}

export function renderRollout(block, context) {
  latest = context;
  const { pins, state } = context;
  if (pins.status === 'idle') context.requestPins();
  const list = listRollouts();
  const current = currentRollout(state.rollout);
  const foreign = Boolean(state.rollout) && !current;
  if (!list.length && !draft) openForm();
  const tabs = !draft && list.length > 1;
  /* Название раскатки — в теле: заголовок карточки уходит в отзыв приложения, а в названии может быть клиент */
  block.setTitle('Сравнение выборок');
  block.setHead({ controls: draft ? [] : headControls(block, context, current) });
  /* Список загружается и без пинов в данных: форма от них не зависит */
  if (pins.status === 'error' && !draft) {
    block.setState(ERROR, pins.error);
    return;
  }
  /* Подготовка начинается, пока продакт заполняет форму */
  const notice = pins.status === 'ready' && !pins.data ? preparingNode() : null;
  if (draft?.form?.isConnected) return;
  const body = element('div', 'rollout');
  if (tabs) body.append(rolloutTabs(context, list, current));
  else if (current && !draft) body.append(element('p', 'rollout__name', current.name));
  if (foreign) body.append(element('p', 'rollout__caption', 'Списка из этой ссылки на этом компьютере нет: попросите его у автора ссылки и загрузите здесь.'));
  if (storedFailed) body.append(element('p', 'rollout__caption', 'Последнее изменение не записалось на компьютер и пропадёт, когда вы закроете дашборд.'));
  if (draft) {
    draft.form ??= formNode(block);
    body.append(draft.form);
  } else if (notice) body.append(notice);
  else if (current && pins.status === 'ready') body.append(matchCaption(current, pins));
  block.setContent(body);
}

/* Разбиение и строки — для последних срезов: «Показать ещё» и смена разреза не считают статистику заново */
const splits = recentCache(4);
const cutRows = recentCache(CUTS.length + OS_OPTIONS.length);

/* Группы текущей раскатки; `null` — сравнивать нечего, и карточка скрыта: причину говорит первая карточка страницы */
function comparisonOf(context) {
  const { period, pins, slice, state } = context;
  const current = currentRollout(state.rollout);
  if (!current || pins.status !== 'ready' || !pins.data) return null;
  const { kind, matched } = matchPins(current.pins, pins.data);
  if (!matched) return null;
  return splits(slice, `${current.id} ${period.from} ${period.to}`, () => {
    const date = current.date ?? null;
    const earlier = date && periodBefore(date, period);
    return {
      data: pins.data,
      date,
      split: splitByPins(slice, current.pins, pins.data, kind, date),
      /* Те же клиенты списка и остальные, но до раскатки: отличались ли они и без неё */
      earlier: earlier && { period: earlier, ...compareGroups(splitByPins(context.select(earlier).rows, current.pins, pins.data, kind)) },
    };
  }, ({ data }) => data === pins.data);
}

const VERDICT_WORDS = { differs: 'вряд ли случайна', same: 'может быть случайной', few: 'мало данных' };

/** Разница групп: тон — только когда она вряд ли случайна, иначе цвет обещал бы вывод, которого нет; надёжность названа и словом. */
function differenceNode(value, verdict, { shape = DELTA_SHAPES.voc, growth = GROWTH.good, large = false } = {}) {
  const shown = shape.round(value);
  const direction = trendOf(shown);
  if (!direction) return emptyValue('не с чем сравнить');
  return delta({ text: shape.format(shown), direction, tone: verdict === 'differs' ? growth[direction] : 'neutral', large, className: large ? 'delta--strong' : undefined, caption: `в раскатке по сравнению с остальными, разница ${VERDICT_WORDS[verdict]}` });
}

function verdictText({ verdict, delta: { voc } }) {
  if (verdict === 'few') return `Судить о разнице рано: в каждой группе нужно хотя бы ${formatCount(MINIMUM_CLIENTS)} ${plural(MINIMUM_CLIENTS, CLIENTS)} с оценками`;
  const rounded = DELTA_SHAPES.voc.round(voc);
  if (rounded === 0) return 'VOC в раскатке такой же, как вне её';
  const lead = `VOC в раскатке ${rounded > 0 ? 'выше' : 'ниже'}, чем вне её`;
  return verdict === 'differs' ? `${lead}, и разница вряд ли случайна` : `${lead}, но разница может быть случайной`;
}

/* Клиенты списка могли отличаться и без раскатки: вывод о ней без этой проверки обманул бы */
function earlierText({ period, verdict, delta: { voc } }) {
  const days = formatInterval(period);
  if (verdict === 'few') return `Отличались ли клиенты списка до раскатки (${days}), не проверить: мало клиентов с оценками.`;
  if (verdict === 'same' || !DELTA_SHAPES.voc.round(voc)) return `До раскатки (${days}) клиенты списка заметно не отличались от остальных.`;
  return `Клиенты списка отличались от остальных и до раскатки (${days}): ${formatDelta(voc)} к VOC. Часть разницы может быть не из-за неё.`;
}

const groupsText = (date) => `В раскатке — оценки клиентов списка с ${formatDate(date)}. Вне раскатки — все клиенты до этой даты, а с неё — клиенты не из списка.`;

/* Группа крупно, как карточка метрик главной: число, под ним выборка */
function groupNode(key, stats, change = null) {
  const node = element('div', `metric rollout-group rollout-group--${key}`);
  const count = element('span', 'metric__meta', `${formatRatings(stats.count)} · ${formatCount(stats.clients)} ${plural(stats.clients, CLIENTS)}`);
  const low = element('span', 'metric__meta', `Оценки 1–3 — ${formatShare(stats.shareLow)}`);
  node.append(element('span', 'rollout-group__name', GROUPS[key]),
    valueDelta(valueNode(stats.voc === null ? null : formatVoc(stats.voc), 'rollout-group__value'), change, { className: 'metric__pair' }), count, low);
  return node;
}

export function renderRolloutCompare(block, context) {
  const loading = context.pins.status === 'loading' || context.pins.status === 'idle';
  const comparison = comparisonOf(context);
  block.element.hidden = !comparison && !(loading && currentRollout(context.state.rollout));
  block.setHead();
  if (!comparison) {
    if (loading) block.setState(LOADING);
    return;
  }
  const { date, earlier, split } = comparison;
  if (date > context.period.to) {
    block.setState(EMPTY, { title: `Раскатка началась ${formatDate(date)} — позже выбранного периода`, detail: 'Выберите период, в который входят дни после раскатки.' });
    return;
  }
  if (!split.inside.rows.length) {
    block.setState(EMPTY, { title: 'За период нет оценок клиентов раскатки', detail: 'Выберите период после раскатки или снимите часть фильтров.' });
    return;
  }
  const result = compareGroups(split);
  const body = element('div', 'rollout-compare');
  const groups = element('div', 'rollout-compare__groups');
  groups.append(groupNode('inside', result.inside, differenceNode(result.delta.voc, result.verdict, { large: true })), marksChart(compareMarks(split)), groupNode('outside', result.outside));
  const notes = date ? [groupsText(date), earlierText(earlier)]
    : ['Группы могли отличаться и до раскатки: укажите её дату в «Изменить», чтобы это увидеть.'];
  if (split.unknown) notes.push(`Без пина — ${formatRatings(split.unknown)}: не вошли ни в одну группу.`);
  body.append(element('p', 'rollout-compare__verdict', bindShortWords(verdictText(result))), groups, element('p', 'rollout__caption', bindShortWords(notes.join(' '))));
  block.setContent(body);
}

const DYNAMICS_STEPS = SCALE_OPTIONS.filter(({ value }) => value !== 'quarter');
const dynamicsStep = periodScaleMemory();
/* Шаг, при котором в периоде одна точка, не предлагается: график с одной точкой не динамика */
const stepsFor = (period) => DYNAMICS_STEPS.filter(({ value }) => buildTimeSeries([], period, value).length > 1);

export function renderRolloutDynamics(block, context) {
  const comparison = comparisonOf(context);
  const { split, date } = comparison ?? {};
  const steps = stepsFor(context.period);
  const chosen = dynamicsStep.scaleFor(context.period, rolloutScale(context.period));
  const scale = steps.some(({ value }) => value === chosen) ? chosen : rolloutScale(context.period);
  const series = split?.inside.rows.length ? rolloutSeries(split, context.period, scale) : null;
  /* Одна точка — не динамика: её уже показывает карточка выше */
  block.element.hidden = !series || series.points.length < 2;
  if (block.element.hidden) return;
  block.setTitle('Динамика VOC');
  block.setHead({ controls: [compareLegend(GROUPS, { inside: 'line', outside: 'dash' }), steps.length > 1 && scaleTabs({
    label: 'Шаг динамики VOC',
    options: steps,
    selected: series.scale,
    onSelect: (scale) => {
      dynamicsStep.choose(scale, context.period);
      renderRolloutDynamics(block, context);
    },
  })].filter(Boolean) });
  /* Отдельные шаги не проверяются: цвет — только у просвета в сторону вывода за весь период. */
  const { verdict, delta: { voc } } = compareGroups(split);
  const direction = verdict === 'differs' ? trendOf(DELTA_SHAPES.voc.round(voc)) : null;
  const at = date ? rolloutMark(series.points, date) : null;
  const chart = compareChart({ ...series, names: GROUPS, event: at === null ? null : { at, text: `Раскатка ${formatDate(date)}` }, label: 'VOC в раскатке и вне её', coloured: direction ? GROWTH.good[direction] : null });
  block.setContent(chart.node);
  chart.draw();
}

const VOC_LIMITS = { min: 1, max: 5, span: 0.2 };
const vocView = (key, first) => ({
  rows: (split, reference) => compareVoc(split, reference, key), dimension: key, first, format: formatVoc, shape: DELTA_SHAPES.voc, growth: GROWTH.good, limits: VOC_LIMITS,
});
const complaintsView = (rows, dimension, first, note) => ({
  rows, dimension, first, note, format: formatShare, shape: DELTA_SHAPES.share, growth: GROWTH.bad, limits: { min: 0, max: 100, span: 1 },
});
const CUT_VIEWS = {
  products: { ...vocView('product', 'Продукт'), note: 'VOC каждого продукта в двух группах, под числом — оценки. Чтобы вся страница считалась по одному продукту, выберите его триггеры в шапке.' },
  triggers: { ...vocView('trigger', 'Триггер'), note: 'VOC каждого триггера в двух группах, под числом — оценки.' },
  problems: complaintsView(compareProblems, 'problem', 'Проблема', 'Доля жалоб на проблему от всех оценок группы, под числом — жалобы.'),
  categories: complaintsView(compareCategories, 'category', 'Категория негатива', 'Доля жалоб с категорией негатива от всех оценок группы, под числом — жалобы.'),
  versions: { ...vocView('app_version', 'Версия'), rows: (split, reference, os) => compareVersions(split, os), note: 'VOC каждой версии приложения в двух группах, под числом — оценки.', named: true },
};
const COLOUR_NOTE = 'Цветом и словами — разница, которая вряд ли случайна.';

function withCount({ value, count }, format) {
  const number = element('span', 'rollout-table__value');
  number.append(value === null ? emptyValue() : format(value));
  return [number, element('span', 'rollout-table__count', formatCount(count))];
}

/* Шкала полосок подписана в шапке колонки краями */
function scaleHead(scale, format) {
  const node = element('span', 'rollout-scale');
  node.setAttribute('aria-hidden', 'true');
  node.append(element('span', null, format(scale.min)), element('span', null, format(scale.max)));
  return node;
}

/* Под разницей — вывод словом: цвета мало. Случайную не подписываем: таких большинство, подпись стала бы шумом */
function differenceCell(row, view) {
  const nodes = [differenceNode(row.delta, row.verdict, view)];
  if (row.delta !== null && row.verdict !== 'same') {
    const word = element('span', 'rollout-table__count', VERDICT_WORDS[row.verdict]);
    word.setAttribute('aria-hidden', 'true');
    nodes.push(word);
  }
  return nodes;
}

function gapTable(rows, view, label) {
  const scale = rows.length ? gapScale(rows, view.limits) : null;
  const table = element('table', 'rollout-table');
  const head = element('tr');
  for (const [text, className] of [[view.first], [null, 'rollout-table__chart'], [GROUPS.inside], [GROUPS.outside], ['Разница']]) {
    const cell = element(text ? 'th' : 'td', className, text);
    if (text) cell.scope = 'col';
    else if (scale) cell.append(scaleHead(scale, view.format));
    head.append(cell);
  }
  const body = element('tbody');
  for (const row of rows) {
    const line = element('tr');
    const name = element('th', null, view.named ? row.name : label(view.dimension, row.name));
    name.scope = 'row';
    const direction = row.verdict === 'differs' ? trendOf(view.shape.round(row.delta)) : null;
    const cells = [gapNode(row, scale, direction ? view.growth[direction] : null), withCount(row.inside, view.format), withCount(row.outside, view.format),
      differenceCell(row, view)];
    line.append(name, ...cells.map((content, index) => {
      const cell = element('td', index === 0 ? 'rollout-table__chart' : null);
      cell.append(...[content].flat());
      return cell;
    }));
    body.append(line);
  }
  if (!rows.length) body.append(emptyTableRow(5, 'Нет данных за период', 'rollout-table__empty'));
  const thead = element('thead');
  thead.append(head);
  table.append(element('caption', 'visually-hidden', `${view.first}: клиенты в раскатке и вне её`), thead, body);
  return table;
}

export function renderRolloutCuts(block, context) {
  const split = comparisonOf(context)?.split;
  block.element.hidden = !split?.inside.rows.length;
  if (block.element.hidden) return;
  const cuts = offersVersions(context.rows, context.state.channel) ? [...CUTS, VERSIONS_CUT] : CUTS;
  if (!cuts.some(({ value }) => value === selectedCut)) {
    selectedCut = CUTS[0].value;
    shownRows = PAGE_ROWS;
  }
  const view = CUT_VIEWS[selectedCut];
  const redraw = () => renderRolloutCuts(block, context);
  /* Платформы — из обеих групп: фильтр ОС в шапке сужает выбор, а при одной платформе выбирать нечего */
  const platforms = selectedCut === VERSIONS_CUT.value ? versionOsChoices([...split.inside.rows, ...split.outside.rows]) : [];
  if (selectedOs !== OS_BOTH && !platforms.includes(selectedOs)) {
    selectedOs = OS_BOTH;
    shownRows = PAGE_ROWS;
  }
  const osTabs = platforms.length > 1 ? segmented({
    label: 'ОС версий',
    options: OS_OPTIONS.filter(({ value }) => value === OS_BOTH || platforms.includes(value)),
    selected: selectedOs,
    onSelect: (value) => {
      selectedOs = value;
      shownRows = PAGE_ROWS;
      redraw();
    },
  }) : null;
  block.setHead({ controls: [legendList([legendItem(GROUPS.inside, 'quiet', 'dot'), legendItem(GROUPS.outside, 'quiet', 'ring')]), segmented({
    label: 'Что сравнить',
    options: cuts,
    selected: selectedCut,
    onSelect: (value) => {
      selectedCut = value;
      shownRows = PAGE_ROWS;
      redraw();
    },
  })] });
  /* Одна ОС в срезе (фильтр шапки) — её версии без метки платформы, как в ключевых срезах, какой бы выбор ни стоял */
  const os = platforms.length === 1 ? platforms[0] : selectedOs === OS_BOTH ? null : selectedOs;
  const rows = cutRows(split, `${selectedCut} ${os}`, () => view.rows(split, context.reference, os));
  const page = (count) => {
    shownRows = count;
    redraw();
    return block.element.querySelector('.rollout-more') ?? block.element.querySelector('.rollout-collapse');
  };
  const body = element('div', 'rollout-compare');
  const paging = element('div', 'rollout__paging');
  paging.append(...pagingButtons({
    shown: shownRows, total: rows.length, page: PAGE_ROWS, moreClass: 'rollout-more', collapseClass: 'rollout-collapse',
    onMore: () => page(shownRows + PAGE_ROWS), onCollapse: () => page(PAGE_ROWS),
  }));
  /* Строка платформы под вкладками есть у всех разрезов: у «Версий» в ней переключатель ОС, у остальных — пустое место той же высоты, и таблица не прыгает */
  const platformRow = element('div', 'rollout-cuts__platforms');
  if (osTabs) platformRow.append(osTabs);
  body.append(platformRow, element('p', 'rollout__caption', bindShortWords(`${view.note} ${COLOUR_NOTE}`)), gapTable(rows.slice(0, shownRows), view, context.label), paging);
  block.setContent(body);
}
