/* Ячейка тепловой карты — pill тона: сила значения — свечением (--heat-strength), ниже порога — только рамка (muted) */

import { element } from '../ui/dom.js';

/** `tile` — плитка с заливкой от центра, как в «Ключевых срезах»; `hot` — её самая насыщенная ступень. `strength` 0–1 или null — без свечения; `clickable` — выбираемая ячейка карты антидрайверов: кнопка с рукой и обводкой. */
export function heatCell({ clickable = false, tone = null, muted = false, strength = null, tile = false, hot = false, className, content = [] } = {}) {
  const cell = element(clickable ? 'button' : 'span', ['heatmap-cell tone-pill', tone && `heatmap-cell--${tone}`, muted && 'heatmap-cell--muted', tile && 'heatmap-cell--tile', hot && 'heatmap-cell--hot', className].filter(Boolean).join(' '));
  if (clickable) cell.type = 'button';
  if (strength !== null) cell.style.setProperty('--heat-strength', `${Math.round(strength * 100)}%`);
  if (tile && strength !== null) cell.style.setProperty('--heat-level', String(Math.round(strength * 100) / 100));
  cell.append(...[content].flat());
  return cell;
}
