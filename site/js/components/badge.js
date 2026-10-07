/* Бейдж (C-04, Figma 3204:2734): pill с рамкой и свечением цвета тона; состояние названо текстом, а не цветом (D-26) */

import { element } from '../dom.js';

export function badge(text, tone) {
  return element('span', `badge tone--${tone}`, text);
}
