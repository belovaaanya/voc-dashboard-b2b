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
import { segmented } from '../components/segmented.js';
import { statusPanel } from '../components/status-panel.js';
import { daysBetween, isoDate, shiftDay } from '../core/dates.js';
import { NO_VERSION, OS_ORDER, STAGES, groupByVersion, matchFeatures, ofPlatform, position, rangeDomain, rolloutLoad, timeDomain, withinRange } from '../core/feature-rollouts.js';
import { MONTHS, formatCount, formatDate, plural } from '../core/format.js';
import { icon } from '../ui/icons.js';
import { element } from '../ui/dom.js';

const FEATURES = ['фича', 'фичи', 'фич'];
/* «в N версиях» — предложный падеж */
const IN_VERSIONS = ['версии', 'версиях', 'версиях'];
const DAYS = ['день', 'дня', 'дней'];
const NO_VERSION_LABEL = 'Без версии';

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

/* Подсказка и текст для screen reader — одни и те же строки: даты вех, план, команда, описание */
function laneLines({ feature, timeline }) {
  const lines = [[feature.title ?? feature.name, feature.os].filter(Boolean).join(' · ')];
  for (const stage of STAGES) {
    const date = feature[stage.key];
    if (date) lines.push(`${stage.reach} — ${formatDate(date)}`);
  }
  if (timeline.done && timeline.segments.length) lines.push(`До всех клиентов — ${counted(daysBetween(timeline.start, timeline.done), DAYS)}`);
  if (!timeline.done && feature.not_planned_all) lines.push('На всех клиентов не планируется');
  else if (!timeline.done && timeline.plannedDate) lines.push(`План на всех клиентов — ${formatDate(timeline.plannedDate)}`);
  if (timeline.plannedDate && timeline.plannedWas.length) lines.push(`План переносили, прежде — ${timeline.plannedWas.map(formatDate).join(', ')}`);
  if (feature.team) lines.push(`Команда: ${feature.team}`);
  if (feature.description) lines.push(feature.description);
  return lines;
}

/* Год виден на шкале: в лейблах — день и месяц */
const dayMonth = (iso) => formatDate(iso).slice(0, 5);

/* Лейбл ступени — с какого дня она: «10 тыс. · 12.03» */
const stageText = (segment) => `${segment.stage.label} · ${dayMonth(segment.from)}`;
const doneText = (timeline) => `${timeline.segments.length ? 'на всех' : 'сразу на всех'} · ${dayMonth(timeline.done)}`;

/* Подпись плана — на последней части пунктира: сдвинутый план называет и прежнюю дату */
function planText(timeline) {
  const last = timeline.planned.parts.at(-1);
  return last.moved ? `перенесли с ${dayMonth(timeline.plannedWas[0])} на ${dayMonth(last.to)}` : `план ${dayMonth(last.to)}`;
}

/* Ступени внутри полоски — доли от её начала: каждая начинает свой градиент, граница ступени видна без зазора */
function fills(timeline) {
  const span = daysBetween(timeline.start, timeline.end) || 1;
  const layer = element('span', 'feature-gantt__fills');
  layer.setAttribute('aria-hidden', 'true');
  for (const segment of timeline.segments) {
    const fill = element('span', `feature-gantt__fill${segment.open ? ' feature-gantt__fill--open' : ''}`);
    fill.style.setProperty('--fill-from', share(daysBetween(timeline.start, segment.from) / span));
    fill.style.setProperty('--fill-to', share(daysBetween(timeline.start, segment.to) / span));
    layer.append(fill);
  }
  return layer;
}

/* Полоска раскатки: внутри название и лейблы ступеней с датами, «на всех» — зелёным; план — подписанным пунктиром следом */
function lane({ feature, timeline }, domain, named) {
  const track = element('div', `feature-gantt__lane feature-gantt__lane--${timeline.done ? 'done' : 'open'}`);
  const bar = placeAt(element('div', 'feature-gantt__bar'), domain, timeline.start, timeline.end);
  if (timeline.segments.length === 0) bar.classList.add('feature-gantt__bar--point');
  bar.append(fills(timeline));
  const content = element('span', 'feature-gantt__content');
  if (named) content.append(element('span', 'feature-gantt__name', feature.title ?? feature.name));
  const labels = element('span', 'feature-gantt__labels');
  labels.append(...timeline.segments.map((segment) => element('span', 'feature-gantt__reach', stageText(segment))));
  if (timeline.done) labels.append(element('span', 'feature-gantt__all', doneText(timeline)));
  content.append(labels);
  bar.append(content);
  track.append(bar);
  const parts = timeline.planned?.parts ?? [];
  parts.forEach((part, index) => {
    track.append(placeAt(element('span', part.moved ? 'feature-gantt__planned feature-gantt__planned--moved' : 'feature-gantt__planned',
      index === parts.length - 1 ? planText(timeline) : null), domain, part.from, part.to));
  });
  track.tabIndex = 0;
  hoverTooltip(track, laneLines({ feature, timeline }));
  return track;
}

function featureRow(item, domain) {
  const row = element('li', 'feature-gantt__feature');
  row.append(...item.lanes.map((one, index) => lane(one, domain, index === 0)));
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
    list.append(...group.items.map((item) => featureRow(item, domain)));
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
    legendItem('идёт раскатка, лейбл — сколько клиентов и с какого дня', 'faint', 'band'),
    legendItem('на всех клиентах', 'positive', 'band'),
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
