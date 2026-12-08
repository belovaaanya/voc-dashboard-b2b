/*
  Страница «Фичи АБМ» — docs/blocks-feature-rollouts.md: диаграмма Ганта раскаток фич по версиям АБМ. Полоска — раскатка
  фичи на одной платформе, ступени — охват 10 тыс. → 100 тыс. → все клиенты. Данные — `reference.features`, расчёт — core/feature-rollouts.js
*/

import { EMPTY } from '../shell/block.js';
import { hScroll } from '../components/h-scroll.js';
import { hoverTooltip } from '../components/hover-tooltip.js';
import { legendItem, legendList } from '../components/legend.js';
import { searchField } from '../components/search-field.js';
import { segmented } from '../components/segmented.js';
import { statusPanel } from '../components/status-panel.js';
import { daysBetween, isoDate } from '../core/dates.js';
import { NO_VERSION, OS_ORDER, STAGES, groupByVersion, matchFeatures, ofPlatform, position, timeDomain } from '../core/feature-rollouts.js';
import { MONTHS, formatCount, formatDate, plural } from '../core/format.js';
import { icon } from '../ui/icons.js';
import { element } from '../ui/dom.js';

const FEATURES = ['фича', 'фичи', 'фич'];
/* «в N версиях» — предложный падеж */
const IN_VERSIONS = ['версии', 'версиях', 'версиях'];
const DAYS = ['день', 'дня', 'дней'];
const NO_VERSION_LABEL = 'Без версии';

/* Раскрытые версии; `null` — ещё не трогали: раскрыта самая новая */
let expandedVersions = null;
let featureQuery = '';
/* Версии АБМ у iOS и Android нумеруются отдельно — диаграмма строится по одной платформе; `null` — первая из данных */
let selectedOs = null;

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

/* Чип в конце полоски: сколько клиентов охвачено сейчас; у раскатанной на всех — за сколько дней */
function reachText(timeline) {
  if (!timeline.done) return timeline.reached.label;
  return timeline.segments.length ? `все · ${formatCount(daysBetween(timeline.start, timeline.done))} дн` : 'сразу все';
}

function lane({ feature, timeline }, domain, named) {
  const track = element('div', 'feature-gantt__track');
  const bar = placeAt(element('div', 'feature-gantt__bar'), domain, timeline.start, timeline.end);
  bar.classList.add(timeline.done ? 'feature-gantt__bar--done' : 'feature-gantt__bar--open');
  if (timeline.segments.length === 0) bar.classList.add('feature-gantt__bar--point');
  const span = daysBetween(timeline.start, timeline.end) || 1;
  /* Ступени внутри полоски — доли от её начала; слой обрезан по форме полоски, подпись короткой выходит за неё */
  const fills = element('span', 'feature-gantt__fills');
  fills.setAttribute('aria-hidden', 'true');
  for (const segment of timeline.segments) {
    const fill = element('span', ['feature-gantt__fill', `feature-gantt__fill--${segment.stage.id}`, segment.open && 'feature-gantt__fill--open']
      .filter(Boolean).join(' '));
    fill.style.setProperty('--fill-from', share(daysBetween(timeline.start, segment.from) / span));
    fill.style.setProperty('--fill-to', share(daysBetween(timeline.start, segment.to) / span));
    fills.append(fill);
  }
  bar.append(fills);
  const content = element('span', 'feature-gantt__content');
  if (named) content.append(element('span', 'feature-gantt__name', feature.title ?? feature.name));
  content.append(element('span', 'feature-gantt__reach', reachText(timeline)));
  bar.append(content);
  bar.tabIndex = 0;
  hoverTooltip(bar, laneLines({ feature, timeline }));
  track.append(bar);
  for (const part of timeline.planned?.parts ?? []) {
    const strip = element('span', part.moved ? 'feature-gantt__planned feature-gantt__planned--moved' : 'feature-gantt__planned');
    track.append(placeAt(strip, domain, part.from, part.to));
  }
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
  } else {
    const track = element('div', 'feature-gantt__track feature-gantt__track--span');
    track.setAttribute('aria-hidden', 'true');
    track.append(placeAt(element('span', 'feature-gantt__span'), domain, group.start, group.end));
    section.append(track);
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
    legendItem('идёт раскатка, чип — сколько клиентов', 'purple', 'band'),
    legendItem('на всех клиентах', 'faint', 'band'),
    legendItem('план на всех', 'purple', 'dash'),
    moved && legendItem('сдвиг плана', 'orange', 'dash'),
  ].filter(Boolean), 'feature-gantt__legend');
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
    const groups = groupByVersion(matchFeatures(ofPlatform(features, selectedOs), featureQuery), today);
    if (groups.length === 0) {
      block.setContent(statusPanel('feature-gantt__empty', { title: 'Ничего не нашлось', detail: 'Ищем по названию, команде и описанию фичи.' }));
      return;
    }
    const shown = groups.reduce((sum, group) => sum + group.items.length, 0);
    const versions = groups.filter((group) => group.version !== NO_VERSION).length;
    const summary = element('p', 'feature-gantt__summary', versions ? `${counted(shown, FEATURES)} в ${counted(versions, IN_VERSIONS)}` : counted(shown, FEATURES));
    const searching = Boolean(featureQuery.trim());
    if (searching && !searchOpen) searchOpen = new Set(groups.map(({ version }) => version));
    const open = searching ? searchOpen : (expandedVersions ?? new Set([groups[0].version]));
    const onToggle = (version) => {
      const next = new Set(open);
      if (next.has(version)) next.delete(version);
      else next.add(version);
      if (searching) searchOpen = next;
      else expandedVersions = next;
      paint();
      block.element?.querySelector(`.feature-gantt__toggle[data-version="${version ?? ''}"]`)?.focus();
    };
    const domain = timeDomain(groups, today);
    const chart = element('div', 'feature-gantt__chart');
    chart.append(grid(domain, today), axis(domain, today), ...groups.map((group) => versionGroup(group, domain, open.has(group.version), onToggle)));
    const top = element('div', 'feature-gantt__top');
    top.append(summary, legend(groups, open));
    const body = element('div', 'feature-gantt');
    body.append(top, hScroll(chart, { className: 'feature-gantt__scroll', label: 'Диаграмма раскаток фич' }));
    block.setContent(body);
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
