/*
  Страница «Фичи АБМ» — docs/blocks-feature-rollouts.md: диаграмма Ганта раскаток фич по версиям АБМ. Полоска — фича,
  ступени — охват 10 тыс. → 100 тыс. → все клиенты. Данные — `reference.features` (лист `rollouts_data`), расчёт — core/feature-rollouts.js
*/

import { EMPTY } from '../shell/block.js';
import { hScroll } from '../components/h-scroll.js';
import { hoverTooltip } from '../components/hover-tooltip.js';
import { legendItem, legendList } from '../components/legend.js';
import { searchField } from '../components/search-field.js';
import { statusPanel } from '../components/status-panel.js';
import { isoDate } from '../core/dates.js';
import { NO_VERSION, STAGES, groupByVersion, matchFeatures, position, timeDomain } from '../core/feature-rollouts.js';
import { MONTHS, formatCount, formatDate, plural } from '../core/format.js';
import { icon } from '../ui/icons.js';
import { element } from '../ui/dom.js';

const FEATURES = ['фича', 'фичи', 'фич'];
/* «в N версиях» — предложный падеж */
const IN_VERSIONS = ['версии', 'версиях', 'версиях'];
const NO_VERSION_LABEL = 'Без версии';

/* Раскрытые версии; `null` — ещё не трогали: раскрыта самая новая */
let expandedVersions = null;
let featureQuery = '';

const versionLabel = (version) => (version === NO_VERSION ? NO_VERSION_LABEL : `Версия ${version}`);
const counted = (count, forms) => `${formatCount(count)} ${plural(count, forms)}`;
const share = (value) => String(Math.round(value * 10000) / 10000);

function placeAt(node, domain, from, to = from) {
  node.style.setProperty('--gantt-from', share(position(domain, from)));
  node.style.setProperty('--gantt-to', share(position(domain, to)));
  return node;
}

/* Подсказка и текст для screen reader — одни и те же строки: даты вех, план, команда, описание */
function featureLines({ feature, timeline }) {
  const lines = [feature.name];
  for (const stage of STAGES) {
    const date = feature[stage.key];
    if (date) lines.push(`${stage.reach} — ${formatDate(date)}`);
  }
  if (!timeline.done) {
    if (feature.not_planned_all) lines.push('На всех клиентов не планируется');
    else if (timeline.plannedDate) lines.push(`План на всех клиентов — ${formatDate(timeline.plannedDate)}`);
  }
  if (feature.status) lines.push(`Статус: ${feature.status}`);
  if (feature.team) lines.push(`Команда: ${feature.team}`);
  if (feature.description) lines.push(feature.description);
  return lines;
}

function featureBar({ feature, timeline }, domain) {
  const track = element('div', 'feature-gantt__track');
  track.setAttribute('aria-hidden', 'true');
  for (const segment of timeline.segments) {
    const part = placeAt(element('span', `feature-gantt__segment feature-gantt__segment--${segment.stage.id}`), domain, segment.from, segment.to);
    if (segment.open) part.classList.add('feature-gantt__segment--open');
    part.append(element('span', 'feature-gantt__label', segment.stage.label));
    track.append(part);
  }
  if (timeline.planned) {
    track.append(placeAt(element('span', 'feature-gantt__planned'), domain, timeline.planned.from, timeline.planned.to));
  }
  if (timeline.done) {
    const done = placeAt(element('span', 'feature-gantt__done'), domain, timeline.done);
    done.append(element('span', 'feature-gantt__done-mark'), element('span', 'feature-gantt__done-label', STAGES.at(-1).label));
    track.append(done);
  }
  const row = element('li', 'feature-gantt__row');
  const name = element('span', 'feature-gantt__name', feature.name);
  name.tabIndex = 0;
  hoverTooltip(name, featureLines({ feature, timeline }));
  row.append(name, track);
  return row;
}

function groupSummary(group) {
  const parts = [counted(group.items.length, FEATURES)];
  if (group.done) parts.push(`на всех — ${formatCount(group.done)}`);
  return parts.join(' · ');
}

function versionGroup(group, domain, expanded, onToggle) {
  const section = element('section', 'feature-gantt__group');
  const head = element('div', 'feature-gantt__group-head');
  const toggle = element('button', 'feature-gantt__toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(expanded));
  toggle.append(icon('chevron-down', 'feature-gantt__chevron'), element('span', 'feature-gantt__version', versionLabel(group.version)),
    element('span', 'feature-gantt__count', groupSummary(group)));
  toggle.addEventListener('click', () => onToggle(group.version));
  const span = element('div', 'feature-gantt__track');
  span.setAttribute('aria-hidden', 'true');
  span.append(placeAt(element('span', 'feature-gantt__span'), domain, group.start, group.end));
  head.append(toggle, span);
  section.append(head);
  if (expanded) {
    const list = element('ul', 'feature-gantt__rows');
    list.setAttribute('aria-label', versionLabel(group.version));
    list.append(...group.items.map((item) => featureBar(item, domain)));
    section.append(list);
  }
  return section;
}

function axis(domain, today) {
  const row = element('div', 'feature-gantt__axis');
  row.setAttribute('aria-hidden', 'true');
  row.append(element('span', 'feature-gantt__axis-name'));
  const scale = element('div', 'feature-gantt__track');
  for (const month of domain.months) {
    const label = MONTHS[Number(month.slice(5, 7)) - 1];
    const year = month.slice(5, 7) === '01' || month === domain.months[0] ? ` ${month.slice(2, 4)}` : '';
    scale.append(placeAt(element('span', 'feature-gantt__month', `${label}${year}`), domain, month));
  }
  if (today >= domain.from && today < domain.to) scale.append(placeAt(element('span', 'feature-gantt__today-tag', 'Сегодня'), domain, today));
  row.append(scale);
  return row;
}

/* Линии месяцев и «Сегодня» — во всю высоту диаграммы, под полосками */
function grid(domain, today) {
  const layer = element('div', 'feature-gantt__grid');
  layer.setAttribute('aria-hidden', 'true');
  const scale = element('div', 'feature-gantt__track');
  for (const month of domain.months.slice(1)) scale.append(placeAt(element('span', 'feature-gantt__gridline'), domain, month));
  if (today >= domain.from && today < domain.to) scale.append(placeAt(element('span', 'feature-gantt__today'), domain, today));
  layer.append(element('span'), scale);
  return layer;
}

function legend() {
  return legendList([
    legendItem('раскатка, подпись — сколько клиентов', 'purple', 'band'),
    legendItem('на всех клиентах', 'purple', 'diamond'),
    legendItem('план на всех', 'purple', 'dash'),
  ], 'feature-gantt__legend');
}

export function renderFeatureRollouts(block, context, { today = isoDate(new Date()) } = {}) {
  const features = context.reference?.features ?? [];
  const allGroups = groupByVersion(features, today);
  if (allGroups.length === 0) {
    block.setHead();
    block.setState(EMPTY, 'Нет раскаток фич. Загрузите файл rollouts_data.csv вместе с остальными данными.');
    return;
  }

  /* При запросе раскрыты все найденные версии; что свернули во время поиска — только до смены запроса */
  let searchOpen = null;
  const paint = () => {
    const groups = groupByVersion(matchFeatures(features, featureQuery), today);
    const shown = groups.reduce((sum, group) => sum + group.items.length, 0);
    const versions = groups.filter((group) => group.version !== NO_VERSION).length;
    const summary = element('p', 'feature-gantt__summary', versions ? `${counted(shown, FEATURES)} в ${counted(versions, IN_VERSIONS)}` : counted(shown, FEATURES));
    if (groups.length === 0) {
      block.setContent(statusPanel('feature-gantt__empty', { title: 'Ничего не нашлось', detail: 'Ищем по названию, команде и описанию фичи.' }));
      return;
    }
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
    chart.append(grid(domain, today), axis(domain, today), ...groups.map((group) => {
      const section = versionGroup(group, domain, open.has(group.version), onToggle);
      section.querySelector('.feature-gantt__toggle').dataset.version = group.version ?? '';
      return section;
    }));
    const body = element('div', 'feature-gantt');
    const top = element('div', 'feature-gantt__top');
    top.append(summary, legend());
    body.append(top, hScroll(chart, { className: 'feature-gantt__scroll', label: 'Диаграмма раскаток фич', fade: 'end' }));
    block.setContent(body);
  };

  /* Шапка с полем поиска строится один раз: ввод перерисовывает только тело, курсор и фокус остаются в поле */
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
  block.setHead({ controls: [search.field] });
  paint();
}
