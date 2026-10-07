/*
  Карточка блока и её три служебных состояния: загрузка, нет данных за период,
  ошибка загрузки (D-34).

  Состояния различаются текстом, а не только цветом, поэтому читаются
  в grayscale (D-26).
*/

import { element } from './dom.js';
import { formatDateRange } from './format.js';
import { icon } from './icons.js';

export const LOADING = 'loading';
export const EMPTY = 'empty';
export const ERROR = 'error';
export const READY = 'ready';

const TEXTS = {
  [LOADING]: { title: 'Загружаем данные…', detail: '' },
  [EMPTY]: {
    title: 'Нет данных за выбранный период',
    detail: 'Измените период или снимите часть фильтров.',
  },
  [ERROR]: {
    title: 'Данные не загрузились',
    detail: '',
  },
};

function renderState(state, detail) {
  const wrap = element('div', `state state--${state}`);
  wrap.setAttribute('role', 'status');

  if (state === LOADING) {
    wrap.append(element('div', 'state__skeleton'), element('div', 'state__skeleton'));
    wrap.append(element('span', 'visually-hidden', TEXTS[LOADING].title));
    return wrap;
  }

  const texts = TEXTS[state];
  wrap.append(element('p', 'state__title', texts.title));
  const detailText = detail || texts.detail;
  if (detailText) wrap.append(element('p', 'state__detail', detailText));
  return wrap;
}

/* Генерированное содержимое помечается, посчитанное — нет (D-33) */
const AI_LABEL = 'Сделано с AI';

const listOf = (value) => (value === null || value === undefined ? [] : [value].flat());

function periodNode({ from, to, title }) {
  const node = element('span', 'card__period');
  node.setAttribute('aria-label', `Период: ${formatDateRange(from, to)}`);
  if (title) node.title = title;
  node.append(icon('calendar', 'card__icon'), element('span', null, formatDateRange(from, to)));
  return node;
}

function actionNode({ id, label, icon: name, pressed, onClick }) {
  const button = element('button', 'card__action');
  button.type = 'button';
  button.dataset.action = id;
  button.setAttribute('aria-label', label);
  if (pressed !== undefined) button.setAttribute('aria-pressed', String(pressed));
  button.append(icon(name, 'card__icon'));
  button.addEventListener('click', onClick);
  return button;
}

function aiNode() {
  const node = element('span', 'card__ai');
  const badge = element('span', 'card__ai-badge');
  badge.append(icon('sparkle', 'card__icon'));
  node.append(element('span', null, AI_LABEL), badge);
  return node;
}

export function createBlock({ title, modifier }) {
  const card = element('section', modifier ? `card ${modifier}` : 'card');

  const head = element('div', 'card__head');
  const heading = element('h2', 'card__title', title);
  const tools = element('div', 'card__tools');
  head.append(heading, tools);

  const body = element('div', 'card__body');
  card.append(head, body);

  return {
    element: card,
    setTitle(text) {
      heading.textContent = text;
    },
    /*
      Шапка собирается целиком при каждой отрисовке: вызов без аргументов гасит прошлую.
      Порядок слотов один на все карточки — как в шапке макета (Figma 3204:2866)
    */
    setHead({ note, period, controls, actions, ai } = {}) {
      const focusedAction = tools.contains(document.activeElement) ? document.activeElement.dataset.action : undefined;
      tools.replaceChildren(
        ...listOf(note).map((content) => (content instanceof Node ? content : element('span', 'card__note', content))),
        ...(period ? [periodNode(period)] : []),
        ...listOf(controls),
        ...listOf(actions).map(actionNode),
        ...(ai ? [aiNode()] : []),
      );
      if (focusedAction) tools.querySelector(`[data-action="${focusedAction}"]`)?.focus();
    },
    setState(state, detail) {
      body.replaceChildren(
        state === READY ? element('p', 'placeholder', detail) : renderState(state, detail),
      );
    },
    setContent(node) {
      body.replaceChildren(node);
    },
  };
}
