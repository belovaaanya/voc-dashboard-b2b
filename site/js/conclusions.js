import { damageOf } from './antidrivers.js';
import { breakdown } from './breakdown.js';
import { compareKeys } from './metrics.js';
import { sortInsights } from './insights.js';

/** Damage за весь выбранный срез; аномалии — те же, что у календаря событий. */
export function buildConclusion(current, project, events = [], limit = 2) {
  const ranked = breakdown(current, project)
    .map((group) => ({ ...group, damage: damageOf(group, current.length) }))
    .sort((a, b) => Math.abs(a.damage) - Math.abs(b.damage) || b.mentions - a.mentions || compareKeys(a.key, b.key));
  const minimum = ranked.length ? Math.abs(ranked[0].damage) : null;
  const maximum = ranked.length ? Math.abs(ranked.at(-1).damage) : null;
  const equalDamage = minimum !== null && Math.abs(maximum - minimum) < 1e-12;
  const positive = ranked.filter((item) => Math.abs(Math.abs(item.damage) - minimum) < 1e-12)
    .slice(0, equalDamage && maximum > 0 ? 0 : limit);
  const negative = ranked.filter((item) => maximum > 0 && Math.abs(Math.abs(item.damage) - maximum) < 1e-12)
    .slice(0, limit);
  return { positive, negative, equalDamage, events: sortInsights(events, 'influence').slice(0, 1) };
}
