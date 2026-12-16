/*
  Новогодние снежинки поверх страницы — украшение, исключение из D-56. Включены по умолчанию,
  отказ зрителя хранится в localStorage. Убрать совсем — docs/ui-shell.md, «Снежинки».
*/

import { element, svgNode } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { motionAllowed } from '../ui/motion.js';

export const SNOW_KEY = 'voc.snow';
const OFF = 'off';
const FLAKES = 32;
/* Первый день без снега, по часам зрителя: праздники и первая рабочая неделя позади */
const SEASON_END = new Date(2027, 0, 21);
const SHAPES = ['snowflake-branch', 'snowflake-hex', 'snowflake-star', 'snowflake-fern'];

const LARGEST = 18;
const HAT = 'M5 5.2C5.1 2.9 6.5 1.1 8.6 1.1c2 0 3.3 1.3 3.5 3.3-.7-.6-1.3-.8-1.9-.7.5.4.75.9.8 1.5z';
const WIND = 'transform';

let layer = null;
let gustTimer = null;
let enabled = null;

function storedChoice() {
  try {
    return globalThis.localStorage?.getItem(SNOW_KEY) !== OFF;
  } catch {
    return true;
  }
}

export function snowEnabled() {
  enabled ??= storedChoice();
  return enabled;
}

const between = (from, to) => from + Math.random() * (to - from);

function flake(_, index) {
  const node = element('span', 'snow__flake');
  const size = between(8, LARGEST);
  const fall = between(12, 26);
  const spin = between(6, 30);
  const twinkle = between(2, 5);
  const look = {
    /* Запас слева за краем окна: ветер дует только вправо и иначе оголил бы левую часть */
    '--snow-left': `${between(-35, 100)}%`,
    '--snow-size': `${size}px`,
    '--snow-opacity': between(0.25, 0.6),
    '--snow-drift': `${between(-60, 60)}px`,
    '--snow-fall': `${fall}s`,
    /* Отрицательная задержка: снег уже идёт, а не начинается у верхнего края */
    '--snow-delay': `${-between(0, fall)}s`,
    '--snow-spin': `${spin}s`,
    '--snow-spin-delay': `${-between(0, spin)}s`,
    '--snow-spin-direction': Math.random() < 0.5 ? 'normal' : 'reverse',
    '--snow-twinkle': `${twinkle}s`,
    '--snow-twinkle-delay': `${-between(0, 2 * twinkle)}s`,
  };
  for (const [name, value] of Object.entries(look)) node.style.setProperty(name, String(value));
  node.append(icon(SHAPES[index % SHAPES.length], 'snow__shape'));
  return { node, size, blown: 0 };
}

/* Порыв сносит снежинку от места, куда её уже снесло; крупную — дальше, она кажется ближе */
function blow(flakes) {
  const power = between(120, 360);
  for (const item of flakes) {
    item.blown += power * (item.size / LARGEST) * between(0.8, 1.2);
    item.node.style.setProperty('transition', `${WIND} ${between(2.5, 4.5)}s ease-in-out ${between(0, 0.6)}s`);
    item.node.style.setProperty(WIND, `translateX(${item.blown}px)`);
  }
}

/* Новое падение начинается над окном — там снос незаметно обнуляется */
function settle(item) {
  item.blown = 0;
  item.node.style.setProperty('transition', 'none');
  item.node.style.setProperty(WIND, 'none');
}

function scheduleGust(flakes) {
  gustTimer = setTimeout(() => {
    if (!document.hidden) blow(flakes);
    scheduleGust(flakes);
  }, between(5000, 14000));
}

function snowLayer() {
  const node = element('div', 'snow');
  node.setAttribute('aria-hidden', 'true');
  const flakes = Array.from({ length: FLAKES }, flake);
  for (const item of flakes) {
    item.node.addEventListener('animationiteration', (event) => { if (event.animationName === 'snow-fall') settle(item); });
  }
  node.append(...flakes.map((item) => item.node));
  scheduleGust(flakes);
  return node;
}

const snowPossible = () => new Date() < SEASON_END && motionAllowed();

/** Приводит слой снега к выбору зрителя; после сезона и при `prefers-reduced-motion` снега нет. */
export function syncSnow() {
  const shown = snowEnabled() && snowPossible();
  if (shown && !layer) {
    layer = snowLayer();
    document.body.append(layer);
  } else if (!shown && layer) {
    clearTimeout(gustTimer);
    layer.remove();
    layer = null;
  }
}

function setSnow(on) {
  enabled = on;
  try {
    if (on) globalThis.localStorage?.removeItem(SNOW_KEY);
    else globalThis.localStorage?.setItem(SNOW_KEY, OFF);
  } catch {
    /* Хранилище недоступно — выбор живёт до перезагрузки */
  }
  syncSnow();
}

/** Кнопка снежинок; `null`, когда снега быть не может и выключать нечего. */
export function snowToggle() {
  /* Шапка перерисовывается и после смены даты или системной настройки: слой и кнопка меняются вместе */
  syncSnow();
  if (!snowPossible()) return null;
  const button = element('button', 'snow-toggle');
  button.type = 'button';
  button.dataset.action = 'snow';
  button.title = 'Снежинки';
  button.setAttribute('aria-label', 'Снежинки');
  const snowman = icon('snowman', 'snow-toggle__icon');
  snowman.append(svgNode('path', 'snow-toggle__hat', { d: HAT, stroke: 'currentColor', 'stroke-width': 1.25, 'stroke-linejoin': 'round' }));
  button.append(snowman);
  const sync = () => button.setAttribute('aria-pressed', String(snowEnabled()));
  button.addEventListener('click', () => {
    setSnow(!snowEnabled());
    sync();
  });
  sync();
  return button;
}
