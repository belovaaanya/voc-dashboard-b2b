/* Бейдж (C-04, Figma 3204:2734): pill с рамкой и свечением цвета тона */

import { element } from '../ui/dom.js';

/** `strength` (0–1) — сила свечения, как у плитки тепловой карты (`--badge-strength` по той же формуле): бейдж плана по силе отклонения. */
export function badge(text, tone, { strength = null } = {}) {
  const node = element('span', `badge tone-pill tone--${tone}${strength === null ? '' : ' badge--heat'}`, text);
  if (strength !== null) node.style.setProperty('--badge-strength', `${Math.round(strength * 100)}%`);
  return node;
}
