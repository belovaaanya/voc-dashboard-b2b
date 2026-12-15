/*
  Страница «Фичи АБМ» — docs/blocks-feature-rollouts.md: диаграмма Ганта раскаток фич по версиям АБМ. Полоска — раскатка
  фичи на одной платформе, ступени — охват 10 тыс. → 100 тыс. → все клиенты. Данные — `reference.features`, расчёт — core/feature-rollouts.js
*/

import { EMPTY } from '../shell/block.js';
import { chartTimeline } from '../components/chart-timeline.js';
import { hScroll } from '../components/h-scroll.js';
import { hoverTooltip } from '../components/hover-tooltip.js';
import { legendItem, legendList } from '../components/legend.js';
import { searchField } from '../components/search-field.js';
import { observeStage } from '../components/stage-observer.js';
import { segmented } from '../components/segmented.js';
import { statusPanel } from '../components/status-panel.js';
import { daysBetween, isoDate, shiftDay } from '../core/dates.js';
import { ALL_STAGE, NO_VERSION, OS_ORDER, STAGES, fullName, groupByVersion, matchFeatures, ofPlatform, position, rangeDomain, rolloutLoad, rowNames, timeDomain, withinRange } from '../core/feature-rollouts.js';
import { MONTHS, formatCount, formatDate, plural } from '../core/format.js';
import { icon } from '../ui/icons.js';
import { element } from '../ui/dom.js';

const FEATURES = ['фича', 'фичи', 'фич'];
/* «в N версиях» — предложный падеж */
const IN_VERSIONS = ['версии', 'версиях', 'версиях'];
const DAYS = ['день', 'дня', 'дней'];
const NO_VERSION_LABEL = 'Без версии';
/* Просвет между датами соседних вех, px */
const DATE_GAP = 6;

/* Раскрытые версии; `null` — ещё не трогали: раскрыты все */
let expandedVersions = null;
let featureQuery = '';
/* Версии АБМ у iOS и Android нумеруются отдельно — диаграмма строится по одной платформе; `null` — первая из данных */
let selectedOs = null;
/* Период шкалы с таймлайна; `null` — вся история */
let featureRange = null;

const versionLabel = (version) => (version === NO_VERSION ? NO_VERSION_LABEL : `Версия ${version}`);
const counted = (count, forms) => `${formatCount(count)} ${plural(count, forms)}`;
const share = (value) => String(Math.round(value * 10000) / 10000);

function placeAt(node, domain, from, to = from) {
  node.style.setProperty('--gantt-from', share(position(domain, from)));
  node.style.setProperty('--gantt-to', share(position(domain, to)));
  return node;
}

/* Подсказка и текст для screen reader — одни и те же строки: полное название, имя из выгрузки, даты вех, план, команда, описание */
function laneLines({ feature, timeline }) {
  const name = fullName(feature);
  const codeName = feature.title ?? feature.name;
  const named = name !== codeName;
  const lines = [[name, feature.os].filter(Boolean).join(' · ')];
  if (named) lines.push(codeName);
  for (const stage of STAGES) {
    const date = feature[stage.key];
    if (date) lines.push(`${stage.reach} — ${formatDate(date)}`);
  }
  if (timeline.done && timeline.segments.length) lines.push(`До всех клиентов — ${counted(daysBetween(timeline.start, timeline.done), DAYS)}`);
  if (!timeline.done && feature.not_planned_all) lines.push('На всех клиентов не планируется');
  else if (!timeline.done && timeline.plannedDate) lines.push(`План на всех клиентов — ${formatDate(timeline.plannedDate)}`);
  if (timeline.plannedDate && timeline.plannedWas.length) lines.push(`План переносили, прежде — ${timeline.plannedWas.map(formatDate).join(', ')}`);
  if (feature.team) lines.push(`Команда: ${feature.team}`);
  if (feature.description && !named) lines.push(feature.description);
  return lines;
}

/* Год виден на шкале: у вех — день и месяц */
const dayMonth = (iso) => formatDate(iso).slice(0, 5);

/* Подпись плана — над концом пунктира: сдвинутый план называет и прежнюю дату */
function planText(timeline) {
  const last = timeline.planned.parts.at(-1);
  return last.moved ? `перенесли с ${dayMonth(timeline.plannedWas[0])} на ${dayMonth(last.to)}` : `план ${dayMonth(last.to)}`;
}

/* Ступени внутри полоски — доли от её начала: каждая начинает свой градиент */
function fills(timeline) {
  const span = daysBetween(timeline.start, timeline.end) || 1;
  const layer = element('span', 'feature-gantt__fills');
  layer.setAttribute('aria-hidden', 'true');
  for (const segment of timeline.segments) {
    const fill = element('span', `feature-gantt__fill glass-bar__fill${segment.open ? ' glass-bar__fill--open' : ''}`);
    fill.style.setProperty('--fill-from', share(daysBetween(timeline.start, segment.from) / span));
    fill.style.setProperty('--fill-to', share(daysBetween(timeline.start, segment.to) / span));
    layer.append(fill);
  }
  return layer;
}

const MILESTONE_POINT = { '10k': 'glass-bar-point--ring tone--quiet', '100k': 'tone--quiet', [ALL_STAGE]: 'glass-bar-point--halo tone--positive' };

/* Вехи по датам: форма точки — ступень (ключ в легенде), над точкой — только её день */
const milestones = (timeline) => [
  ...timeline.segments.map((segment) => ({ stage: segment.stage.id, date: segment.from })),
  ...(timeline.done ? [{ stage: ALL_STAGE, date: timeline.done }] : []),
];

function dateTag(text, modifiers, domain, date) {
  const tag = placeAt(element('span', ['feature-gantt__date', ...modifiers.map((modifier) => `feature-gantt__date--${modifier}`)].join(' '), text), domain, date);
  tag.setAttribute('aria-hidden', 'true');
  return tag;
}

/*
  Дорожка: полоска строго от первой вехи до «на всех» или сегодня, точки вех на датах, план — пунктиром следом.
  Подписи геометрию не задают: даты — над точками, название — перед полоской или после её конца (placeLabels)
*/
function lane({ feature, timeline }, domain, name) {
  const track = element('div', `feature-gantt__lane feature-gantt__lane--${timeline.done ? 'done' : 'open'}`);
  const finish = timeline.planned?.to ?? timeline.end;
  track.style.setProperty('--gantt-after', share(position(domain, finish)));
  if (name) track.append(placeAt(element('span', 'feature-gantt__name', name), domain, timeline.start));
  if (timeline.segments.length) {
    const bar = placeAt(element('div', 'feature-gantt__bar glass-bar'), domain, timeline.start, timeline.end);
    bar.append(fills(timeline));
    track.append(bar);
  }
  for (const part of timeline.planned?.parts ?? []) {
    track.append(placeAt(element('span', part.moved ? 'feature-gantt__planned feature-gantt__planned--moved' : 'feature-gantt__planned'), domain, part.from, part.to));
  }
  for (const { stage, date } of milestones(timeline)) {
    const dot = placeAt(element('span', `feature-gantt__milestone feature-gantt__milestone--${stage} glass-bar-point ${MILESTONE_POINT[stage]}`), domain, date);
    dot.setAttribute('aria-hidden', 'true');
    track.append(dot, dateTag(dayMonth(date), stage === ALL_STAGE ? ['all'] : [], domain, date));
  }
  if (timeline.planned) {
    const moved = timeline.planned.parts.at(-1).moved;
    track.append(dateTag(planText(timeline), moved ? ['plan', 'moved'] : ['plan'], domain, timeline.planned.to));
  }
  /* Имя дорожки — название и платформа: у второй дорожки фичи видимого названия нет, даты скрыты от screen reader */
  const lines = laneLines({ feature, timeline });
  track.setAttribute('role', 'group');
  track.setAttribute('aria-label', lines[0]);
  track.tabIndex = 0;
  hoverTooltip(track, lines, { follow: true, anchor: () => track.querySelector('.feature-gantt__milestone') });
  return track;
}

/*
  Подписи по месту: название — перед полоской; слева тесно — после конца полоски или плана; тесно и там — над полоской
  следом за датами вех. Близкие даты раздвигаются вправо. Сначала все чтения, потом записи — одна перекладка
*/
function nameSpot(track, name, datesEnd) {
  const left = name.offsetLeft;
  if (!(left < 0)) return null;
  const width = track.clientWidth;
  const gap = Number(name.style.getPropertyValue('--gantt-from')) * width - (left + name.offsetWidth);
  if (Number(track.style.getPropertyValue('--gantt-after')) * width + gap + name.offsetWidth <= width) return { after: true };
  return { above: datesEnd + gap, room: width - datesEnd - gap };
}

function placeLabels(chart) {
  const lanes = [...chart.querySelectorAll('.feature-gantt__lane')];
  for (const name of chart.querySelectorAll('.feature-gantt__name')) {
    name.classList.remove('feature-gantt__name--after', 'feature-gantt__name--above');
    name.style.removeProperty('--name-left');
    name.style.removeProperty('--name-room');
  }
  const moves = lanes.map((track) => {
    let right = 0;
    const shifts = [...track.querySelectorAll('.feature-gantt__date')].map((tag) => {
      const width = tag.offsetWidth ?? 0;
      const natural = tag.offsetLeft - (tag.classList.contains('feature-gantt__date--plan') ? width : width / 2);
      const left = Math.max(natural, right);
      right = left + width + DATE_GAP;
      return [tag, left - natural];
    });
    const name = track.querySelector('.feature-gantt__name');
    return { name, spot: name && nameSpot(track, name, right - DATE_GAP), shifts };
  });
  for (const { name, spot, shifts } of moves) {
    if (spot?.after) name.classList.add('feature-gantt__name--after');
    if (spot?.above !== undefined) {
      name.classList.add('feature-gantt__name--above');
      name.style.setProperty('--name-left', `${Math.round(spot.above)}px`);
      name.style.setProperty('--name-room', `${Math.max(0, Math.floor(spot.room))}px`);
    }
    for (const [tag, shift] of shifts) tag.style.setProperty('--date-shift', `${Math.round(shift)}px`);
  }
}

function featureRow(item, domain, name) {
  const row = element('li', 'feature-gantt__feature');
  row.append(...item.lanes.map((one, index) => lane(one, domain, index === 0 ? name : null)));
  return row;
}

function groupSummary(group) {
  const parts = [counted(group.items.length, FEATURES)];
  if (group.done) parts.push(`на всех — ${formatCount(group.done)}`);
  return parts.join(' · ');
}

function versionGroup(group, domain, expanded, onToggle) {
  const section = element('section', 'feature-gantt__group');
  const toggle = element('button', 'feature-gantt__toggle');
  toggle.type = 'button';
  toggle.dataset.version = group.version ?? '';
  toggle.setAttribute('aria-expanded', String(expanded));
  toggle.append(icon('chevron-down', 'feature-gantt__chevron'), element('span', 'feature-gantt__version', versionLabel(group.version)),
    element('span', 'feature-gantt__count', groupSummary(group)));
  toggle.addEventListener('click', () => onToggle(group.version));
  section.append(toggle);
  if (expanded) {
    const list = element('ul', 'feature-gantt__features');
    list.setAttribute('aria-label', versionLabel(group.version));
    const names = rowNames(group.items);
    list.append(...group.items.map((item, index) => featureRow(item, domain, names[index])));
    section.append(list);
  }
  return section;
}

const showsToday = (domain, today) => today >= domain.from && today < domain.to;

function axis(domain, today) {
  const row = element('div', 'feature-gantt__axis');
  row.setAttribute('aria-hidden', 'true');
  for (const month of domain.months) {
    const label = MONTHS[Number(month.slice(5, 7)) - 1];
    const year = month.slice(5, 7) === '01' || month === domain.months[0] ? ` ${month.slice(0, 4)}` : '';
    row.append(placeAt(element('span', 'feature-gantt__month', `${label}${year}`), domain, month));
  }
  if (showsToday(domain, today)) row.append(placeAt(element('span', 'feature-gantt__today-tag', 'Сегодня'), domain, today));
  return row;
}

/* Линии месяцев и «Сегодня» — во всю высоту диаграммы, под полосками */
function grid(domain, today) {
  const layer = element('div', 'feature-gantt__grid');
  layer.setAttribute('aria-hidden', 'true');
  for (const month of domain.months.slice(1)) layer.append(placeAt(element('span', 'feature-gantt__gridline'), domain, month));
  if (showsToday(domain, today)) layer.append(placeAt(element('span', 'feature-gantt__today'), domain, today));
  return layer;
}

/* Ключ сдвига плана — только когда сдвинутый план виден в раскрытой версии */
function legend(groups, open) {
  const moved = groups.some((group) => open.has(group.version) && group.items.some((item) => item.lanes.some(({ timeline }) => timeline.planned?.parts.some((part) => part.moved))));
  return legendList([
    legendItem('10 тыс. клиентов', 'quiet', 'ring'),
    legendItem('100 тыс.', 'quiet', 'dot'),
    legendItem('на всех', 'positive', 'dot'),
    legendItem('план на всех', 'quiet', 'dash'),
    moved && legendItem('сдвиг плана', 'orange', 'dash'),
  ].filter(Boolean), 'feature-gantt__legend');
}

/* Таймлайн дашборда над диаграммой: окно выбирает период шкалы, полоса — сколько фич в работе по неделям */
function periodTimeline(block, bounds, values, range, onChange) {
  const context = {
    period: range ?? bounds,
    periodControl: { local: Boolean(range), onReset: () => onChange(null) },
  };
  return chartTimeline(context, { owner: block, series: { bounds, values }, onRange: (next) => onChange(next) });
}

const presentPlatforms = (features) => OS_ORDER.filter((os) => features.some((feature) => feature.os === os));

export function renderFeatureRollouts(block, context, { today = isoDate(new Date()) } = {}) {
  const features = context.reference?.features ?? [];
  if (groupByVersion(features, today).length === 0) {
    block.setHead();
    block.setState(EMPTY, 'Нет раскаток фич. Загрузите файл rollouts_data.csv вместе с остальными данными.');
    return;
  }
  const platforms = presentPlatforms(features);
  if (!platforms.includes(selectedOs)) selectedOs = platforms[0] ?? null;

  /* При запросе раскрыты все найденные версии; что свернули во время поиска — только до смены запроса */
  let searchOpen = null;
  const paint = () => {
    const found = groupByVersion(matchFeatures(ofPlatform(features, selectedOs), featureQuery), today);
    if (found.length === 0) {
      block.setContent(statusPanel('feature-gantt__empty', { title: 'Ничего не нашлось', detail: 'Ищем по названию, команде и описанию фичи.' }));
      return;
    }
    const history = timeDomain(found, today);
    const bounds = { from: history.from, to: shiftDay(history.to, -1) };
    const range = featureRange && featureRange.from <= bounds.to && featureRange.to >= bounds.from ? featureRange : null;
    const timeline = periodTimeline(block, bounds, rolloutLoad(found, history), range, (next) => {
      featureRange = next && (next.from > bounds.from || next.to < bounds.to) ? next : null;
      paint();
    });
    const groups = range ? withinRange(found, range) : found;
    if (groups.length === 0) {
      const body = element('div', 'feature-gantt');
      body.append(timeline.node, statusPanel('feature-gantt__empty', { title: 'Нет раскаток в выбранном периоде', detail: 'Расширьте период на шкале.' }));
      block.setContent(body);
      timeline.draw();
      return;
    }
    const shown = groups.reduce((sum, group) => sum + group.items.length, 0);
    const versions = groups.filter((group) => group.version !== NO_VERSION).length;
    const summary = element('p', 'feature-gantt__summary', versions ? `${counted(shown, FEATURES)} в ${counted(versions, IN_VERSIONS)}` : counted(shown, FEATURES));
    const searching = Boolean(featureQuery.trim());
    if (searching && !searchOpen) searchOpen = new Set(groups.map(({ version }) => version));
    const open = searching ? searchOpen : (expandedVersions ?? new Set(groups.map(({ version }) => version)));
    const onToggle = (version) => {
      const next = new Set(open);
      if (next.has(version)) next.delete(version);
      else next.add(version);
      if (searching) searchOpen = next;
      else expandedVersions = next;
      paint();
      block.element?.querySelector(`.feature-gantt__toggle[data-version="${version ?? ''}"]`)?.focus();
    };
    const domain = range ? rangeDomain(range) : timeDomain(groups, today);
    const chart = element('div', 'feature-gantt__chart');
    chart.append(grid(domain, today), axis(domain, today), ...groups.map((group) => versionGroup(group, domain, open.has(group.version), onToggle)));
    const top = element('div', 'feature-gantt__top');
    top.append(summary, legend(groups, open));
    const body = element('div', 'feature-gantt');
    body.append(top, timeline.node, hScroll(chart, { className: 'feature-gantt__scroll', label: 'Диаграмма раскаток фич', fade: 'end' }));
    block.setContent(body);
    timeline.draw();
    observeStage(chart, () => placeLabels(chart));
  };

  /* Шапка строится один раз: ввод в поиск перерисовывает только тело, курсор и фокус остаются в поле */
  const search = searchField({
    className: 'feature-gantt__search',
    label: 'Поиск фичи',
    placeholder: 'Название, команда, описание',
    value: featureQuery,
    onInput: (value) => {
      featureQuery = value;
      searchOpen = null;
      paint();
    },
  });
  const controls = [search.field];
  if (platforms.length > 1) {
    controls.unshift(segmented({
      label: 'Платформа',
      options: platforms.map((os) => ({ value: os, label: os })),
      selected: selectedOs,
      onSelect: (value) => {
        selectedOs = value;
        renderFeatureRollouts(block, context, { today });
      },
    }));
  }
  block.setHead({ controls });
  paint();
}
