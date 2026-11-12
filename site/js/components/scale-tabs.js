/*
  Табы масштаба графика (D-52, J-13): дни, недели, месяцы на `segmented` (C-03). Одни на «Динамику VOC»,
  карту антидрайверов и шаг частотности «Топ проблем»
*/

import { SCALE_OPTIONS } from '../core/timeseries.js';
import { segmented } from './segmented.js';

export function scaleTabs({ label, options = SCALE_OPTIONS, selected, onSelect }) {
  return segmented({ label, options, selected, onSelect });
}

/**
  J-181: ручной масштаб помнится для периода, в котором его выбрали; новый период снова получает автоматический.
  Память — у каждого блока своя.
*/
export function periodScaleMemory() {
  let chosen = null;
  return {
    scaleFor: (period, automatic) => (chosen?.from === period.from && chosen?.to === period.to ? chosen.scale : automatic),
    choose: (scale, period) => { chosen = { scale, from: period.from, to: period.to }; },
  };
}
