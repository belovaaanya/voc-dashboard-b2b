/*
  J-69: тема страницы — тёмная по умолчанию или светлая. Тема — атрибут `data-theme`
  на <html>: стили берут цвета из того же набора токенов, светлый режим лишь меняет их
  значения (tokens.css). Выбор зрителя хранится в localStorage как удобство: без
  хранилища тема тёмная. Ранний скрипт в index.html ставит атрибут до первой отрисовки,
  чтобы светлая тема не мигала тёмной.
*/

import { element } from './dom.js';
import { icon } from './icons.js';

export const THEME_KEY = 'voc.theme';
export const LIGHT = 'light';
export const DARK = 'dark';

const root = () => globalThis.document?.documentElement ?? null;

export function currentTheme() {
  return root()?.dataset?.theme === LIGHT ? LIGHT : DARK;
}

export function applyTheme(theme) {
  const html = root();
  if (html?.dataset) {
    if (theme === LIGHT) html.dataset.theme = LIGHT;
    else delete html.dataset.theme;
  }
  try {
    if (theme === LIGHT) globalThis.localStorage?.setItem(THEME_KEY, LIGHT);
    else globalThis.localStorage?.removeItem(THEME_KEY);
  } catch {
    /* Хранилище недоступно — тема живёт до перезагрузки */
  }
}

/* Кнопка называет действие, а нажатое состояние — включённую светлую тему */
function describe(button) {
  const light = currentTheme() === LIGHT;
  button.setAttribute('aria-pressed', String(light));
  button.title = light ? 'Включить тёмную тему' : 'Включить светлую тему';
  button.replaceChildren(icon(light ? 'moon' : 'sun', 'theme-toggle__icon'));
}

export function themeToggle() {
  const button = element('button', 'theme-toggle');
  button.type = 'button';
  button.dataset.action = 'theme';
  button.setAttribute('aria-label', 'Светлая тема');
  describe(button);
  button.addEventListener('click', () => {
    applyTheme(currentTheme() === LIGHT ? DARK : LIGHT);
    describe(button);
  });
  return button;
}
