/* Ячейка тепловой карты — pill тона: сила значения — свечением (--heat-strength), ниже порога — только рамка (muted) */

import { element } from '../ui/dom.js';

/** `strength` 0–1 или null — без свечения; `tag: 'button'` — выбираемая ячейка карты антидрайверов. */
export function heatCell({ tag = 'span', tone = null, muted = false, strength = null, className, content = [] } = {}) {
  const cell = element(tag, ['heatmap-cell tone-pill', tone && `heatmap-cell--${tone}`, muted && 'heatmap-cell--muted', className].filter(Boolean).join(' '));
  if (tag === 'button') cell.type = 'button';
  if (strength !== null) cell.style.setProperty('--heat-strength', `${Math.round(strength * 100)}%`);
  cell.append(...[content].flat());
  return cell;
}
