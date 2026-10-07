/* Тег (C-04, Figma 3204:3055, 3030:3283): короткая метка на заливке цвета тона */

import { element } from '../dom.js';

export function tag(text, tone) {
  return element('span', `tag tone--${tone}`, text);
}
