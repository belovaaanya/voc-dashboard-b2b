/*
  Страница «VOC 1.0 и 2.1» (docs/blocks-voc-compare.md): слева VOC 1.0, справа VOC 2.1, между ними — полоска разницы.
  Каналы и роли — всей выгрузки, триггеры и категории негатива — канала шапки и роли, выбранной в карточке. Расчёт — core/voc-compare.js
*/

import { EMPTY } from '../shell/block.js';
import { delta } from '../components/delta.js';
import { emptyValue } from '../components/empty-value.js';
import { FEW_RATINGS_NOTE, fewRatingsMark } from '../components/few-ratings.js';
import { gapNode, gapNote, gapTable, gapValue } from '../components/gap-table.js';
import { legendItem, legendList } from '../components/legend.js';
import { pagingButtons } from '../components/paging.js';
import { segmented } from '../components/segmented.js';
import { statusPanel } from '../components/status-panel.js';
import { channelsOf } from '../core/dimensions.js';
import { bindShortWords, formatCount, formatDate, formatDelta, formatImpact, formatRatings, formatShare, formatVoc, plural } from '../core/format.js';
import { trendOf } from '../core/metrics.js';
import { recentCache } from '../core/recent.js';
import { gapScale } from '../core/rollout.js';
import { roundImpact, roundVoc } from '../core/round.js';
import { MINIMUM_RATINGS } from '../core/sufficiency.js';
import { compareCategoryInfluence, compareRoles, compareTriggers } from '../core/voc-compare.js';
import { ALL_ROLES, FAILED_EXPORT, NO_EXPORT } from '../core/voc-weighted.js';
import { element, withFullLabel } from '../ui/dom.js';

const VERSIONS = { left: 'VOC 1.0', right: 'VOC 2.1' };
const FIRINGS = ['срабатывание', 'срабатывания', 'срабатываний'];
const RATINGS_WITHOUT = ['оценки', 'оценок', 'оценок'];
const NO_ROLE = 'Без роли';
const NO_RATINGS = { title: 'За период нет оценок', detail: 'Выберите другой период.' };
const PAGE_ROWS = 10;
const VOC_LIMITS = { min: 1, max: 5, span: 0.2 };
const INFLUENCE_LIMITS = { min: -4, max: 4, span: 0.1 };

/* Роль общая у триггеров и категорий: выбор в одной карточке перерисовывает обе */
let selectedRole = ALL_ROLES;
const shownRows = { triggers: PAGE_ROWS, categories: PAGE_ROWS };
const drawnParts = new Map();

const computed = recentCache(16);
const cached = (context, key, compute) => computed(context.rows, JSON.stringify([key, context.period.from, context.period.to]), () => (
  { reference: context.reference, rows21: context.rows21, result: compute() }),
(saved) => saved.reference === context.reference && saved.rows21 === context.rows21).result;

const compareRolesCached = (context, channel) => cached(context, ['roles', channel], () => (
  compareRoles({ rows: context.rows, rows21: context.rows21, reference: context.reference, channel, period: context.period })));

const firingsText = (count) => `${formatCount(count)} ${plural(count, FIRINGS)}`;
const missingText = (missing, { failed21 }) => (missing === NO_EXPORT && failed21 ? FAILED_EXPORT : missing);
/* Без последней строки потеря оценок в VOC 2.1 выглядела бы действием весов */
function weightedNote({ ratings21, firings, uncounted }) {
  const notes = [gapNote(formatRatings(ratings21)), gapNote(firingsText(firings))];
  if (uncounted) notes.push(gapNote(`без ${formatCount(uncounted)} ${plural(uncounted, RATINGS_WITHOUT)}`));
  return notes;
}
/* Веса берутся за весь период: без оценок части дней VOC 2.1 сравнивался бы с другим периодом VOC 1.0 */
function partialNote({ period, exportPeriod, exportPeriod21 }) {
  if (!exportPeriod21) return [];
  const from = period.from > exportPeriod.from ? period.from : exportPeriod.from;
  const to = period.to < exportPeriod.to ? period.to : exportPeriod.to;
  if (exportPeriod21.from <= from && exportPeriod21.to >= to) return [];
  return [caption(`Период шире выгрузки VOC 2.1: её оценки — с ${formatDate(exportPeriod21.from)} по ${formatDate(exportPeriod21.to)}, а срабатывания взяты за весь период.`)];
}
const legend = () => legendList([legendItem(VERSIONS.left, 'quiet', 'ring'), legendItem(VERSIONS.right, 'quiet', 'dot')]);
/* Мало оценок — влияние видно, но на нём рано строить вывод (D-25) */
function ratingsNote(ratings, voc) {
  const note = gapNote(ratings ? `${formatRatings(ratings)}, VOC ${formatVoc(voc)}` : 'Нет оценок', { wrap: true });
  if (ratings && ratings < MINIMUM_RATINGS) note.append(fewRatingsMark());
  return note;
}
const caption = (text) => element('p', 'voc-compare__caption', bindShortWords(text));

/* Разница — из показанных чисел, чтобы строка сходилась; цвета нет: версия не бывает лучше или хуже */
function differenceNode(left, right, { round, change }) {
  if (left === null || right === null) return emptyValue('не с чем сравнить');
  const value = round(round(right) - round(left));
  return delta({ text: change(value), direction: trendOf(value), tone: 'neutral', caption: `${VERSIONS.right} по сравнению с ${VERSIONS.left}` });
}

/* Влияние — тремя знаками, как урон: у большинства триггеров оно меньше сотой */
const VOC_VIEW = { round: roundVoc, format: formatVoc, change: formatDelta, zero: false };
const INFLUENCE_VIEW = { round: roundImpact, format: formatImpact, change: formatImpact, zero: true };

function versionCells({ left, right, leftNote, rightNote, scale }, view) {
  const shown = (value) => (value === null ? emptyValue() : view.format(view.round(value)));
  return [gapValue(shown(left), leftNote), gapNode({ outside: { value: left }, inside: { value: right } }, scale, null, { zero: view.zero }),
    gapValue(shown(right), rightNote), differenceNode(left, right, view)];
}

const scaleOf = (pairs, limits) => {
  const points = pairs.map(([left, right]) => ({ outside: { value: left }, inside: { value: right } }));
  return points.some(({ inside, outside }) => inside.value !== null || outside.value !== null) ? gapScale(points, limits) : null;
};

function versionRow(item, name, nested, scale, context) {
  return { name, nested, cells: versionCells({ left: item.voc10, right: item.voc21, leftNote: formatRatings(item.ratings),
    rightNote: item.missing ? gapNote(missingText(item.missing, context), { wrap: true }) : weightedNote(item), scale }, VOC_VIEW) };
}

export function renderCompareRoles(block, context) {
  const { rows, rows21, label } = context;
  block.setTitle('Каналы и роли');
  const channels = cached(context, 'channels', () => channelsOf(rows.concat(rows21 ?? []))).map((channel) => compareRolesCached(context, channel))
    .filter(({ total }) => total.ratings || total.ratings21);
  if (!channels.length) {
    block.setHead();
    block.setState(EMPTY, NO_RATINGS);
    return;
  }
  block.setHead({ controls: [legend()] });
  const scale = scaleOf(channels.flatMap(({ total, roles }) => [total, ...roles]).map(({ voc10, voc21 }) => [voc10, voc21]), VOC_LIMITS);
  const body = element('div', 'voc-compare');
  body.append(
    caption('VOC 1.0 — средняя всех оценок. VOC 2.1 — средняя по сценариям: чем чаще сценарий срабатывает, тем больше его вес. Оценки у версий разные: у VOC 2.1 своя выгрузка. Обе версии — с кэшбеком. Оценки без сценария и со сценарием, который ни разу не сработал, в VOC 2.1 не входят: их число — под VOC 2.1.'),
    ...partialNote(context),
    gapTable({
      caption: 'VOC 1.0 и VOC 2.1 каналов и ролей',
      head: ['Канал и роль', VERSIONS.left, null, VERSIONS.right, 'Разница'],
      scale: { scale, format: formatVoc },
      rows: channels.flatMap(({ channel, total, roles }) => [
        versionRow(total, withFullLabel(element('span', 'voc-compare__channel', channel), label('channel', channel)), false, scale, context),
        ...roles.map((item) => versionRow(item, item.role ?? NO_ROLE, true, scale, context)),
      ]),
    }),
    caption('VOC 2.1 канала — расчёт для сверки: утверждённая формула есть только для роли.'),
  );
  block.setContent(body);
}

const PARTS = {
  triggers: {
    title: 'Триггеры', dimension: 'trigger', first: 'Триггер', compute: compareTriggers,
    note: 'Влияние — на сколько триггер поднимает или опускает VOC. В VOC 1.0 оно зависит от доли оценок, в VOC 2.1 — от доли срабатываний, вошедших в расчёт. Первыми — триггеры, где версии расходятся сильнее.',
    leftNote: ({ share10 }) => (share10 === null ? null : `${formatShare(share10 * 100)} оценок`),
    /* Триггер без сценария или со сценарием без оценок: срабатывания есть, а веса в VOC 2.1 нет */
    rightNote: ({ share21, firings }) => {
      if (share21 === null) return null;
      return firings && !share21 ? gapNote('Не вошёл в расчёт', { wrap: true }) : `${formatShare(share21 * 100)} срабатываний`;
    },
  },
  categories: {
    title: 'Категории негатива', dimension: 'category', first: 'Категория негатива', compute: compareCategoryInfluence,
    note: 'Влияние — на сколько жалобы категории опускают VOC. Под числом — доля жалоб категории: в VOC 1.0 от всех оценок, в VOC 2.1 с учётом веса сценариев. Первыми — категории, где версии расходятся сильнее.',
    leftNote: ({ share10 }) => (share10 === null ? null : formatShare(share10 * 100)),
    rightNote: ({ share21 }) => (share21 === null ? null : formatShare(share21 * 100)),
  },
};

/* Роли канала за период — те же, что в «Каналах и ролях»: у прочих разница версий бывает больше, чем у главных */
const rolesOf = (context) => [ALL_ROLES, ...compareRolesCached(context, context.state.channel)
  .roles.map(({ role }) => role).filter(Boolean)];

/* Подпись стороны — по её выгрузке; у стороны без оценок причина стоит над таблицей */
function sideNotes(total, ratings, voc, share) {
  if (!total) return null;
  return [ratingsNote(ratings, voc), ...(share === null ? [] : [typeof share === 'string' ? gapNote(share) : share])];
}

function drawPart(id, block, context) {
  const part = PARTS[id];
  const { rows, rows21, reference, period, label, state: { channel } } = context;
  drawnParts.set(id, { block, context });
  const redraw = () => drawPart(id, block, context);
  const roles = rolesOf(context);
  const role = roles.includes(selectedRole) ? selectedRole : ALL_ROLES;
  const data = cached(context, [id, channel, role], () => part.compute({ rows, rows21, reference, channel, role, period }));
  block.setTitle(`${part.title} · ${channel}`);
  block.setHead({ controls: [legend()] });
  const body = element('div', 'voc-compare');
  body.append(segmented({
    label: `Роль: ${part.title}`,
    options: roles.map((value) => ({ value, label: value === ALL_ROLES ? 'Все роли' : value })),
    selected: role,
    className: 'voc-compare__roles',
    onSelect: (next) => {
      selectedRole = next;
      for (const key of Object.keys(shownRows)) shownRows[key] = PAGE_ROWS;
      for (const [key, drawn] of drawnParts) if (drawn.block.element.isConnected) drawPart(key, drawn.block, drawn.context);
    },
  }));
  const rated = data.ratings || data.ratings21;
  const reasons = [
    ...(rated && !data.ratings ? [caption('За период нет оценок для VOC 1.0.')] : []),
    ...(rated && data.missing ? [caption(`Нет данных для VOC 2.1. ${missingText(data.missing, context)}.`)] : []),
    ...(rated ? partialNote(context) : []),
  ];
  if (!rated || !data.items.length) {
    body.append(statusPanel('voc-compare__empty', rated ? { title: 'За период нет жалоб с категорией негатива', look: 'quiet' } : { ...NO_RATINGS, look: 'quiet' }), ...reasons);
    block.setContent(body);
    return;
  }
  const shown = data.items.slice(0, shownRows[id]);
  /* Ноль — всегда на шкале: по нему видно, поднимает элемент VOC или опускает */
  const scale = scaleOf([[0, 0], ...data.items.map(({ influence10, influence21 }) => [influence10, influence21])], INFLUENCE_LIMITS);
  const page = (count) => {
    shownRows[id] = count;
    redraw();
    return block.element.querySelector('.voc-compare__more') ?? block.element.querySelector('.voc-compare__collapse');
  };
  const paging = element('div', 'voc-compare__paging');
  paging.append(...pagingButtons({
    shown: shownRows[id], total: data.items.length, page: PAGE_ROWS, moreClass: 'voc-compare__more', collapseClass: 'voc-compare__collapse',
    onMore: () => page(shownRows[id] + PAGE_ROWS), onCollapse: () => page(PAGE_ROWS),
  }));
  body.append(caption(part.note), ...reasons);
  body.append(gapTable({
    caption: `${part.title}: влияние на VOC 1.0 и VOC 2.1`,
    head: [part.first, VERSIONS.left, null, VERSIONS.right, 'Разница'],
    scale: { scale, format: formatImpact },
    rows: shown.map((item) => ({
      name: label(part.dimension, item.key),
      cells: versionCells({ left: item.influence10, right: item.influence21,
        leftNote: sideNotes(data.ratings, item.ratings, item.voc, part.leftNote(item)),
        rightNote: sideNotes(data.ratings21, item.ratings21, item.level21, part.rightNote(item)), scale }, INFLUENCE_VIEW),
    })),
  }));
  if (shown.some(({ ratings, ratings21 }) => [ratings, ratings21].some((count) => count && count < MINIMUM_RATINGS))) body.append(caption(`* ${FEW_RATINGS_NOTE}`));
  body.append(paging);
  block.setContent(body);
}

export const renderCompareTriggers = (block, context) => drawPart('triggers', block, context);
export const renderCompareCategories = (block, context) => drawPart('categories', block, context);
