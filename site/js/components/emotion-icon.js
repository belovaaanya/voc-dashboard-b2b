/* Залитая цветная иконка эмоции при её подписи (D-63): форма и черты различимы и без цвета, от диктора скрыта */

import { svgNode } from '../ui/dom.js';

const FACE = 'M8 1.2a6.8 6.8 0 1 1 0 13.6a6.8 6.8 0 1 1 0-13.6Z';
const HEART = 'M8 14.2C3.6 11.3 1.4 8.9 1.4 6.1C1.4 3.9 3.1 2.3 5.1 2.3C6.4 2.3 7.4 2.9 8 3.9C8.6 2.9 9.6 2.3 10.9 2.3C12.9 2.3 14.6 3.9 14.6 6.1C14.6 8.9 12.4 11.3 8 14.2Z';
const FLAME = 'M8.3 1C9.9 3.2 13 5.2 13 9.4C13 12.4 10.8 14.8 8 14.8C5.2 14.8 3 12.6 3 9.7C3 7.6 4.1 6.2 5.3 5.2C5.4 6.7 6 7.8 7.1 8.3C6.6 5.6 7.1 3.1 8.3 1Z';
const WISH_FACE = 'M7.2 2.6a6.2 6.2 0 1 1 0 12.4a6.2 6.2 0 1 1 0-12.4Z';
const EYES = [['circle', { cx: 5.7, cy: 6.9, r: 0.95 }], ['circle', { cx: 10.3, cy: 6.9, r: 0.95 }]];

export const EMOTION_ICONS = {
  Злость: { tone: 'anger', shape: FLAME, marks: [['path', { d: 'M8.1 9.2C9.3 10 9.9 10.9 9.9 12C9.9 13.2 9 14.1 8 14.1C7 14.1 6.1 13.2 6.1 12.1C6.1 11.1 6.9 10.3 8.1 9.2Z', class: 'emotion-icon__core' }]] },
  Разочарование: { tone: 'disappointment', shape: FACE, marks: [...EYES, ['path', { d: 'M5.5 11.4Q8 9.4 10.5 11.4', class: 'emotion-icon__line' }]] },
  Тревога: { tone: 'anxiety', shape: FACE, marks: [...EYES, ['path', { d: 'M4.4 4.9L6.6 4.2M11.6 4.9L9.4 4.2', class: 'emotion-icon__line' }], ['path', { d: 'M5.2 11.2q1.4-1.1 2.8 0t2.8 0', class: 'emotion-icon__line' }]] },
  Усталость: { tone: 'fatigue', shape: FACE, marks: [['path', { d: 'M4.7 7.2q1 .9 2 0M9.3 7.2q1 .9 2 0', class: 'emotion-icon__line' }], ['path', { d: 'M6.2 11h3.6', class: 'emotion-icon__line' }]] },
  Растерянность: { tone: 'confusion', shape: FACE, marks: [['circle', { cx: 5.7, cy: 6.9, r: 1.15 }], ['circle', { cx: 10.3, cy: 7.1, r: 0.7 }], ['path', { d: 'M9.2 4.3L11.4 4.8', class: 'emotion-icon__line' }], ['circle', { cx: 8, cy: 11, r: 1.2, class: 'emotion-icon__ring' }]] },
  Недоверие: { tone: 'distrust', shape: FACE, marks: [['path', { d: 'M4.5 4.4L6.8 5.1M9.3 5.3h2.2M4.8 7.1h1.8M9.4 7.1h1.8', class: 'emotion-icon__line' }], ['path', { d: 'M5.6 11.1L10.4 10.2', class: 'emotion-icon__line' }]] },
  Удовлетворение: { tone: 'satisfaction', shape: HEART, marks: [] },
  Пожелание: { tone: 'wish', shape: WISH_FACE, marks: [['circle', { cx: 5.1, cy: 7.8, r: 0.85 }], ['circle', { cx: 9.3, cy: 7.8, r: 0.85 }], ['path', { d: 'M4.9 10.6Q7.2 12.6 9.5 10.6', class: 'emotion-icon__line' }], ['path', { d: 'M13.4 0.9v3.8M11.5 2.8h3.8', class: 'emotion-icon__plus' }]] },
  Нет: { tone: 'none', shape: FACE, marks: [...EYES, ['path', { d: 'M5.7 10.8h4.6', class: 'emotion-icon__line' }]] },
};

let sequence = 0;

/** Иконка эмоции или null для незнакомой. */
export function emotionIcon(emotion) {
  const spec = EMOTION_ICONS[emotion];
  if (!spec) return null;
  sequence += 1;
  const id = `emotion-icon-${sequence}`;
  const svg = svgNode('svg', `emotion-icon emotion-icon--${spec.tone}`, { viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' });
  const defs = svgNode('defs');
  const body = svgNode('radialGradient', null, { id: `${id}-body`, cx: '50%', cy: '110%', r: '95%' });
  body.append(
    svgNode('stop', 'emotion-icon__stop-deep', { offset: '0%' }),
    svgNode('stop', 'emotion-icon__stop-tone', { offset: '55%' }),
    svgNode('stop', 'emotion-icon__stop-edge', { offset: '100%' }),
  );
  const shine = svgNode('radialGradient', null, { id: `${id}-shine`, cx: '50%', cy: '24%', r: '50%', fx: '50%', fy: '18%' });
  shine.append(svgNode('stop', 'emotion-icon__stop-shine', { offset: '0%' }), svgNode('stop', 'emotion-icon__stop-clear', { offset: '100%' }));
  defs.append(body, shine);
  svg.append(
    defs,
    svgNode('path', 'emotion-icon__body', { d: spec.shape, fill: `url(#${id}-body)` }),
    svgNode('path', 'emotion-icon__shine', { d: spec.shape, fill: `url(#${id}-shine)` }),
  );
  for (const [tag, attributes] of spec.marks) {
    const { class: className = 'emotion-icon__fill', ...rest } = attributes;
    svg.append(svgNode(tag, className, rest));
  }
  return svg;
}
