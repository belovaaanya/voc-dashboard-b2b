import { damageOf } from './antidrivers.js';
import { ABOVE, BELOW } from './anomalies.js';
import { breakdown } from './breakdown.js';
import { compareKeys } from './metrics.js';
import { isVolumeRise, sortInsights } from './insights.js';

/** Damage за весь выбранный срез; аномалии — дневные, из того же расчёта, что календарь, и без роста числа оценок, как в нём (R-51). */
export function buildConclusion(current, project, events = [], limit = 3) {
  const capacity = Math.max(1, Math.min(3, Math.trunc(limit) || 3));
  const ranked = breakdown(current, project)
    .map((group) => ({ ...group, damage: damageOf(group, current.length) }))
    .sort((a, b) => Math.abs(a.damage) - Math.abs(b.damage) || b.mentions - a.mentions || compareKeys(a.key, b.key));
  const minimum = ranked.length ? Math.abs(ranked[0].damage) : null;
  const maximum = ranked.length ? Math.abs(ranked.at(-1).damage) : null;
  const equalDamage = minimum !== null && Math.abs(maximum - minimum) < 1e-12;
  const positive = ranked.filter((item) => Math.abs(Math.abs(item.damage) - minimum) < 1e-12)
    .slice(0, equalDamage && maximum > 0 ? 0 : capacity);
  const negative = ranked.filter((item) => maximum > 0 && Math.abs(Math.abs(item.damage) - maximum) < 1e-12)
    .slice(0, capacity);
  const prioritized = sortInsights(events.filter((event) => !isVolumeRise(event)), 'influence');
  const minimumFactors = positive.filter(({ damage }) => damage < 0)
    .map((factor) => ({ factor, kind: 'minimum' }));
  const maximumFactors = negative.map((factor) => ({ factor, kind: equalDamage ? 'equal' : 'maximum' }));
  const factors = [maximumFactors[0], minimumFactors[0], ...maximumFactors.slice(1), ...minimumFactors.slice(1)]
    .filter(Boolean);
  const groups = [ABOVE, BELOW].map((direction) => {
    const matchingEvents = prioritized.filter((event) => event.direction === direction).map((event) => ({ event }));
    const damageItems = direction === BELOW ? factors.slice(0, capacity - Math.min(1, matchingEvents.length)) : [];
    const items = [...damageItems, ...matchingEvents].slice(0, capacity);
    /* Тон группы задал заказчик (J-04): «Рост» — красный, «Снижение» — зелёный */
    const tone = direction === ABOVE ? 'negative' : 'positive';
    return { direction, tone, items };
  }).filter(({ items }) => items.length);
  const selectedEvents = groups.flatMap(({ items }) => items.flatMap(({ event }) => event ? [event] : []));
  return { positive, negative, equalDamage, groups, events: selectedEvents };
}
