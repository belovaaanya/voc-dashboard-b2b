/* Связки «последнее действие → триггер» среза — docs/blocks-rating-path.md */

import { compareKeys, voc } from './metrics.js';

/** Связка слабее порога не показывается — тот же минимум, что у кандидата главного вывода. */
export const MIN_LINK_RATINGS = 30;
export const MAX_LINKS = 60;
/** При избытке связок столько сильнейших в каждую сторону остаётся обязательно. */
export const TOP_LINKS = 10;
/** Отклонение от среднего VOC, с которого связка «ниже» или «выше» среднего, и то, при котором тон полный. */
const TONE_FROM = 0.05;
const TONE_FULL = 0.5;

export const BELOW = 'below';
export const ABOVE = 'above';
export const NEAR = 'near';

export const sideOf = (value, average) => (value <= average - TONE_FROM ? BELOW : value >= average + TONE_FROM ? ABOVE : NEAR);
/** Сила тона 0…1; около среднего — 0. */
export const strengthOf = (value, average) => (sideOf(value, average) === NEAR ? 0 : Math.min(1, Math.abs(value - average) / TONE_FULL));

const byShift = (left, right) => left.shift - right.shift || compareKeys(left.key, right.key);
const byCount = (left, right) => right.count - left.count || compareKeys(left.key, right.key);

/* Шкала — связки с наибольшим сдвигом в обе стороны обязательно, остальное место — самым частым */
function shownLinks(links) {
  const sorted = [...links].sort(byShift);
  const must = new Set([...sorted.slice(0, TOP_LINKS), ...sorted.slice(-TOP_LINKS)]);
  for (const link of [...links].sort(byCount)) {
    if (must.size >= MAX_LINKS) break;
    must.add(link);
  }
  return links.filter((link) => must.has(link)).sort(byCount);
}

/**
 * `shift` — на сколько VOC среза был бы выше или ниже, если бы связка оценивалась как срез в среднем.
 * У оценки с несколькими триггерами — по связке на каждый, поэтому сумма сдвигов с изменением VOC не сходится.
 */
export function ratingPath(rows) {
  const average = voc(rows);
  const known = rows.filter((row) => row.last_action);
  const groups = new Map();
  for (const row of known) {
    for (const trigger of new Set(row.operations ?? [])) {
      const key = JSON.stringify([row.last_action, trigger]);
      const group = groups.get(key) ?? { key, action: row.last_action, trigger, count: 0, sum: 0 };
      group.count += 1;
      group.sum += row.mark;
      groups.set(key, group);
    }
  }
  const strong = [...groups.values()].filter(({ count }) => count >= MIN_LINK_RATINGS)
    .map(({ sum, ...link }) => ({ ...link, voc: sum / link.count, shift: (sum - link.count * average) / rows.length }));
  const links = shownLinks(strong);
  return { average, known: known.length, links, strong: strong.length, weak: groups.size - strong.length, nodes: pathNodes(known, links) };
}

export const actionKey = (action) => `action:${action}`;
export const triggerKey = (trigger) => `trigger:${trigger}`;

/* VOC точки — по всем её оценкам с известным действием, а не только по показанным связкам */
function pathNodes(known, links) {
  const nodes = new Map();
  for (const { action, trigger } of links) {
    nodes.set(actionKey(action), { key: actionKey(action), kind: 'action', code: action, count: 0, sum: 0 });
    nodes.set(triggerKey(trigger), { key: triggerKey(trigger), kind: 'trigger', code: trigger, count: 0, sum: 0 });
  }
  for (const row of known) {
    for (const key of [actionKey(row.last_action), ...new Set((row.operations ?? []).map(triggerKey))]) {
      const node = nodes.get(key);
      if (!node) continue;
      node.count += 1;
      node.sum += row.mark;
    }
  }
  return [...nodes.values()].map(({ sum, ...node }) => ({ ...node, voc: sum / node.count }));
}

/** Связки списка — те же, что подсвечены на сфере: у точки — её связки от низкого VOC, у стороны — от сильнейшей, иначе все по сдвигу. */
export function listedLinks(links, { average, node = null, side = null } = {}) {
  if (node) return links.filter((link) => touches(link, node)).sort((left, right) => left.voc - right.voc || byCount(left, right));
  const sorted = links.filter((link) => !side || sideOf(link.voc, average) === side).sort(byShift);
  return side === ABOVE ? sorted.reverse() : sorted;
}

export const touches = (link, key) => actionKey(link.action) === key || triggerKey(link.trigger) === key;
