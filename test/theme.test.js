/**
 * J-69: светлая тема — второй режим семантических токенов. Переключатель справа в
 * строке шапки; выбор — в localStorage; ранний скрипт ставит тему до отрисовки.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { FakeElement, installFakeDocument } from './fake-dom.js';

installFakeDocument();
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
globalThis.document.documentElement = new FakeElement('html');
const { themeToggle, currentTheme, THEME_KEY, LIGHT } = await import('../site/js/shell/theme.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const TOKENS = read('site/css/tokens.css');
const block = (selector) => TOKENS.slice(TOKENS.indexOf(`${selector} {`), TOKENS.indexOf('\n}', TOKENS.indexOf(`${selector} {`)));
const DARK = block(':root');
const LIGHT_MODE = block(":root[data-theme='light']");
const names = (text) => [...text.matchAll(/^\s*(--[\w-]+):/gm)].map(([, name]) => name);
const value = (text, name) => text.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim();

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (c) => {
  const l = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const percent = (text) => Number(String(text).replace('%', ''));
const mix = (a, b, share) => a.map((v, i) => v * share + b[i] * (1 - share));
const color = (text) => {
  const rgba = text.match(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/);
  return rgba ? { rgb: rgba.slice(1, 4).map(Number), alpha: Number(rgba[4]) } : { rgb: rgb(text), alpha: 1 };
};

test('J-69 светлый режим переопределяет только существующие токены и все цвета текста, поверхностей и тонов', () => {
  const dark = new Set(names(DARK));
  for (const name of names(LIGHT_MODE)) assert.ok(dark.has(name), `${name} есть в тёмной теме — светлая меняет значение, а не вводит токен`);
  for (const name of ['--color-bg', '--color-surface', '--color-text-strong', '--color-text-secondary', '--color-text-tertiary',
    '--color-positive', '--color-negative', '--color-on-accent', '--glass-tint', '--card-fill', '--color-scheme', '--glass-backdrop-brightness']) {
    assert.ok(value(LIGHT_MODE, name), `${name} задан в светлой теме`);
  }
  assert.equal(value(DARK, '--color-scheme'), 'dark');
  assert.equal(value(LIGHT_MODE, '--color-scheme'), 'light');
});

test('J-69 контраст светлой темы (D-28): текст и тона на белой карточке и сером фоне', () => {
  for (const background of [value(LIGHT_MODE, '--color-surface'), value(LIGHT_MODE, '--color-bg')]) {
    const bg = rgb(background);
    const level = (name) => { const c = color(value(LIGHT_MODE, name)); return ratio(mix(c.rgb, bg, c.alpha), bg); };
    assert.ok(level('--color-text-strong') >= 7, 'основной текст');
    assert.ok(level('--color-text-secondary') >= 7, 'обычный текст');
    assert.ok(level('--color-text-tertiary') >= 4.5, 'второстепенный текст светлой темы проходит AA');
    /* J-70: текст тона — ink; чистые тона референса идут в заливки и свечение, текстом не бывают */
    /* --color-negative-ink — исключение, решение пользователя 17.11 (тест ниже); остальной текст тона — AA */
    for (const tone of ['--color-positive-ink', '--color-neutral', '--color-orange', '--color-yellow', '--color-purple']) {
      assert.ok(level(tone) >= 4.5, `${tone} на ${background}`);
    }
  }
  assert.ok(ratio(rgb(value(LIGHT_MODE, '--color-on-accent')), rgb(value(LIGHT_MODE, '--color-text-strong'))) >= 7, 'текст на выбранной тёмной заливке');
  assert.ok(ratio(rgb(value(DARK, '--color-positive')), [255, 255, 255]) < 4.5, 'positive control: тёмный зелёный на белом не прошёл бы');
  assert.ok(ratio(rgb(value(LIGHT_MODE, '--color-positive')), [255, 255, 255]) < 4.5, 'positive control: чистый зелёный референса текстом не проходит — поэтому ink');
});

test('J-69 галочка выбранного checkbox — цвета текста на заливке в обеих темах', () => {
  for (const mode of [DARK, LIGHT_MODE]) {
    const stroke = value(mode, '--icon-check').match(/stroke='%23([0-9A-F]{6})'/i)?.[1];
    assert.equal(`#${stroke}`.toUpperCase(), value(mode, '--color-on-accent').toUpperCase());
  }
});

test('J-69 стекло и нативные контролы следуют теме', () => {
  const shell = read('site/css/shell.css');
  assert.match(shell, /backdrop-filter: var\(--glass-blur\) brightness\(var\(--glass-backdrop-brightness\)\);/);
  assert.match(shell, /html \{[^}]*color-scheme: var\(--color-scheme\);/);
  assert.doesNotMatch(shell, /color-scheme: dark/, 'поле даты не залипает в тёмной схеме');
});

test('J-69 ранний скрипт в <head> ставит тему до стилей тем же ключом', () => {
  const html = read('site/index.html');
  const script = html.indexOf(`localStorage.getItem('${THEME_KEY}') === 'light'`);
  assert.ok(script > 0);
  assert.ok(script < html.indexOf('css/tokens.css'), 'до подключения стилей — без вспышки тёмной темы');
});

test('J-78 переключатель темы: два варианта, помнит выбор, нажат включённый', () => {
  store.clear();
  delete document.documentElement.dataset.theme;
  const group = themeToggle();
  const [sun, moon] = group.children;
  assert.equal(group.getAttribute('role'), 'group');
  assert.equal(sun.getAttribute('aria-label'), 'Светлая тема');
  assert.equal(moon.getAttribute('aria-label'), 'Тёмная тема');
  assert.equal(sun.getAttribute('aria-pressed'), 'false');
  assert.equal(moon.getAttribute('aria-pressed'), 'true', 'тёмная — по умолчанию');
  sun.dispatch('click');
  assert.equal(currentTheme(), LIGHT);
  assert.equal(document.documentElement.dataset.theme, 'light');
  assert.equal(store.get(THEME_KEY), 'light');
  assert.equal(sun.getAttribute('aria-pressed'), 'true');
  assert.equal(moon.getAttribute('aria-pressed'), 'false');
  assert.equal(themeToggle().children[0].getAttribute('aria-pressed'), 'true', 'перерисованная шапка видит включённую тему');
  moon.dispatch('click');
  assert.equal(document.documentElement.dataset.theme, undefined);
  assert.equal(store.has(THEME_KEY), false, 'тёмная — по умолчанию, запись снята');
});

test('J-69 кнопка — справа в строке заголовка над фильтрами, последней', async () => {
  const { renderHeader } = await import('../site/js/shell/header.js');
  const period = { from: '2026-05-01', to: '2026-05-31' };
  const host = new FakeElement('div');
  const context = {
    channels: ['АБМ'], dimensions: [], state: { channel: 'АБМ', filters: {} }, period, label: (_d, k) => k, reference: {},
    manifest: { period, generated_at: '2026-06-01T00:00:00Z' }, onChannelChange() {}, onPeriodChange() {}, onFilterChange() {},
  };
  const order = () => [...host.querySelector('.shell-head__top').children].map((node) => node.attributes.class.split(' ').at(-1));
  /* J-75: перед темой может стоять «Обновить данные» десктопного приложения — тема всё равно последняя */
  renderHeader(host, context);
  assert.equal(order().at(-1), 'theme-toggle', 'тема последняя');
  assert.ok(!order().includes('shell-head__settings'), 'кнопки настроек нет: «С кэшбеком» — в строке фильтров');
  assert.equal(host.querySelector('.shell-head__bar').querySelector('.theme-toggle'), null, 'в строке фильтров темы нет');
  renderHeader(host, context);
  assert.equal(order().at(-1), 'theme-toggle', 'перерисовка сохраняет порядок');
  /* J-168: на странице ролей — тоже тема последняя */
  renderHeader(host, { ...context, slim: true });
  assert.equal(order().at(-1), 'theme-toggle');
  assert.match(read('site/css/shell.css'), /\.theme-toggle \{[^}]*margin-inline-start: auto;/);
});

test('J-70 светлые тона — чистые цвета референса; текст индикаторов — ink, а не тон', () => {
  assert.equal(value(LIGHT_MODE, '--color-negative'), '#FF2468');
  assert.equal(value(LIGHT_MODE, '--color-positive'), '#00CC88');
  assert.equal(value(DARK, '--color-positive-ink'), 'var(--color-positive)', 'в тёмной теме текст тона совпадает с тоном');
  const indicators = read('site/css/components/indicators.css');
  assert.match(indicators, /\[class\*='tone--'\] \{\s*--tone-ink: var\(--tone\);/, 'каждый тон объявляет свой ink — без наследования от родителя');
  assert.match(indicators, /\.tone--negative \{\s*--tone: var\(--color-negative\);\s*--tone-ink: var\(--color-negative-ink\);/);
  /* Дельта VOC плитки роли — общая крупная дельта карточек (`delta--strong`, `--type-delta-strong`, цвета макета) */
  const digest = read('site/css/blocks/digest.css');
  assert.doesNotMatch(digest, /--(positive|negative)-ink:/, 'своих цветов дельты у ролей нет — общие --color-delta-*');
  assert.doesNotMatch(digest, /\.metric__lead \{\s*font:/, 'своего начертания дельты у ролей нет — общая --type-delta-strong');
  assert.match(value(DARK, '--type-delta-strong'), /^var\(--weight-accent\) 14px\//, 'тёмная — акцент темы (правка 17.11)');
  assert.match(value(LIGHT_MODE, '--type-delta-strong'), /^var\(--weight-strong\) 14px\//, 'светлая — 14 px SemiBold: цвета макета ниже AA');
  for (const path of ['site/css/components/indicators.css', 'site/css/blocks/conclusion.css']) {
    assert.doesNotMatch(read(path), /^\s*color: var\(--tone\);/m, `${path}: текст через ink`);
  }
  assert.doesNotMatch(read('site/css/shell.css'), /^\s*color: var\(--color-negative\);/m, 'текст ошибок — ink');
});

test('J-71, J-72 светлая тема без серой мути: линия в коридоре светлая, плитки почти белые, жёлтый тег — тёмный текст на жёлтом', () => {
  assert.equal(value(DARK, '--chart-line-neutral'), 'var(--color-neutral)', 'тёмная тема без изменений');
  assert.equal(value(LIGHT_MODE, '--chart-line-neutral'), '#A9ADB6', 'J-72: светлая линия в коридоре');
  assert.match(value(LIGHT_MODE, '--heat-cell-surface'), /#FFFFFF/);
  const empty = rgb(value(LIGHT_MODE, '--heat-cell-empty'));
  assert.ok(empty.every((channel) => channel >= 245), 'пустая плитка почти белая');
  const indicators = read('site/css/components/indicators.css');
  assert.match(indicators, /\.insights \.tone--yellow \{ --tone: var\(--calendar-yellow\); \}/);
  assert.match(indicators, /:root\[data-theme='light'\] \.insights \.tone--yellow \{ --tone-tint: 32%; --tone-ink: var\(--color-text-strong\); \}/);
  assert.equal(value(LIGHT_MODE, '--calendar-yellow'), '#F2A900');
  const yellowTag = mix(rgb(value(LIGHT_MODE, '--calendar-yellow')), [255, 255, 255], 0.32);
  assert.ok(ratio(rgb(value(LIGHT_MODE, '--color-text-strong')), yellowTag) >= 7, 'текст на жёлтом теге');
});

test('J-72 линия тоном зон — неделя 16–22.11: без свечения (макет пользователя)', () => {
  const dynamics = read('site/js/blocks/dynamics.js');
  assert.doesNotMatch(dynamics, /chart-zones--glow|chart-line--glow/, 'свечения нет');
  assert.match(dynamics, /'chart-line chart-line--zones', stroked\(ids\.zones\)/, 'сама линия — прежним градиентом с серым коридором');
  assert.doesNotMatch(read('site/css/blocks/dynamics.css'), /chart-zones--glow/);
});

test('J-73, J-114 таблица «Топ проблем» без серой подложки: строки на поверхности карточки в обеих темах', () => {
  const css = read('site/css/blocks/verbatim.css');
  const problemRules = [...css.matchAll(/([^{}]*\.problem-table[^{}]*)\{([^}]*)\}/g)];
  assert.ok(problemRules.length > 0, 'positive control: правила таблицы найдены');
  assert.deepEqual(problemRules.filter(([, , body]) => /--color-surface-sunken|--problem-card-surface/.test(body)).map(([, selector]) => selector.trim()), []);
  assert.match(css, /\.problem-table \.problem-table__problem,\s*\.problem-table thead tr:not\(\.problem-table__parts\) th:first-child \{[^}]*background: var\(--color-surface\);/, 'липкая колонка — цветом карточки');
});

test('J-69 ревью: текст тона и второстепенный проходят AA на подложках, где стоят на деле', () => {
  const white = [255, 255, 255];
  const sunken = rgb(value(LIGHT_MODE, '--color-surface-sunken'));
  const tint = percent(value(DARK, '--tone-tint'));
  const glow = percent(value(LIGHT_MODE, '--tone-glow'));
  /* Красный текст — исключение, решение пользователя 17.11 (тест ниже) */
  for (const [tone, ink] of [['--color-positive', '--color-positive-ink'], ['--color-orange', '--color-orange']]) {
    const fill = rgb(value(LIGHT_MODE, tone));
    const text = rgb(value(LIGHT_MODE, ink));
    assert.ok(ratio(text, sunken) >= 4.5, `${ink} на выбранной карточке`);
    assert.ok(ratio(text, mix(fill, white, tint / 100)) >= 4.5, `${ink} на теге`);
    assert.ok(ratio(text, mix(fill, white, glow / 100)) >= 4.5, `${ink} на краю бейджа`);
  }
  const tertiary = color(value(LIGHT_MODE, '--color-text-tertiary'));
  assert.ok(ratio(mix(tertiary.rgb, sunken, tertiary.alpha), sunken) >= 4.5, 'второстепенный текст на выбранной карточке');
  assert.ok(ratio(rgb(value(LIGHT_MODE, '--color-negative-ink')), mix(rgb(value(LIGHT_MODE, '--color-negative')), white, 0.4)) < 4.5,
    'positive control: прежний край бейджа 40 % не прошёл бы');
});

test('J-69 ревью: ореол подписи — цвет поверхности, кольцо фокуса зелёной ячейки — ink', () => {
  assert.equal(value(LIGHT_MODE, '--label-halo-color'), 'var(--color-surface)');
  assert.match(read('site/css/blocks/dynamics.css'), /\.chart-point-label \{[^}]*stroke: var\(--label-halo-color\);/);
  assert.match(read('site/css/components/heat-cell.css'), /\.heatmap-cell--good:focus-visible \{\s*outline-color: var\(--color-positive-ink\);/);
});

/*
  Редизайн 16.11 (решение пользователя): дельта VOC карточек метрик и бейдж отклонения светлой темы — цвета макета, светлее
  ink, поэтому ниже AA для мелкого текста. Компенсация — текст не меньше 14 px SemiBold. Исключение только для этих двух
  элементов: остальной текст тона — ink (тесты выше)
*/
test('редизайн: дельта карточек — цвета макета от 14 px (SemiBold в светлой), плашка бейджа — по макету (исключение из AA)', () => {
  assert.equal(value(LIGHT_MODE, '--color-delta-positive'), '#45CE65');
  assert.equal(value(LIGHT_MODE, '--color-negative-ink'), '#F15D8F', 'красный дельты — общий ink: в светлой #F15D8F');
  assert.ok(!/--color-delta-negative/.test(read('site/css/tokens.css')), 'дубля ink для отрицательной дельты нет');
  assert.equal(value(LIGHT_MODE, '--badge-heat-ink'), '#FFFFFF');
  assert.ok(Number(value(DARK, '--weight-strong')) >= 600, 'SemiBold — общий --weight-strong');
  assert.match(value(DARK, '--type-caption-bold'), /^var\(--weight-strong\) 12px/, 'бейдж плана — 12 px SemiBold');
  /*
    Плашка бейджа — по макету, решение пользователя «вид — по макету»: 80 % тона в центре — белый 3,1 : 1; к краю букв
    (≈0,52 радиуса эллипса 73 × 152 %) тон ≈43 % — ≈1,9 : 1. Центр держит 3 : 1, края букв — нет: исключение принято
  */
  const plate = (share) => mix(rgb(value(LIGHT_MODE, '--color-negative')), [255, 255, 255], share);
  assert.ok(ratio([255, 255, 255], plate(parseFloat(value(LIGHT_MODE, '--badge-heat-center')) / 100)) >= 3, 'центр плашки — не ниже 3 : 1');
  assert.ok(ratio(rgb(value(LIGHT_MODE, '--color-delta-positive')), [255, 255, 255]) < 4.5, 'исключение настоящее: зелёный макета ниже AA');
  const indicators = read('site/css/components/indicators.css');
  assert.match(indicators, /\.delta--strong \{\s*font: var\(--type-delta-strong\);/, 'цвета макета — только вместе с ролью дельты');
  assert.equal(value(LIGHT_MODE, '--type-delta-strong'), 'var(--weight-strong) 14px/1.4 var(--font-sans)', 'в светлой — 14 px SemiBold');
  assert.equal(value(DARK, '--type-delta-strong'), 'var(--weight-accent) 14px/1.4 var(--font-sans)', 'в тёмной — акцент темы (правка 17.11)');
});

/*
  Решение пользователя 17.11: красный текст тона в светлой теме — #F15D8F везде (дельты, теги, подписи), как дельта
  карточек макета. На белом 3,1 : 1 — ниже AA для 12 px, принято осознанно. Исключение только для красного: остальной
  текст тона проходит AA (тесты выше). Тёмная тема не меняется
*/
test('решение пользователя 17.11: красный текст тона светлой темы — #F15D8F (исключение из AA)', () => {
  assert.equal(value(LIGHT_MODE, '--color-negative-ink'), '#F15D8F');
  assert.equal(value(LIGHT_MODE, '--color-negative'), '#FF2468', 'насыщенный красный заливок и акцентов прежний');
  assert.equal(value(DARK, '--color-negative-ink'), 'var(--color-negative)', 'тёмная тема не меняется');
  const onWhite = ratio(rgb(value(LIGHT_MODE, '--color-negative-ink')), [255, 255, 255]);
  assert.ok(onWhite >= 3 && onWhite < 4.5, `исключение настоящее и не хуже 3 : 1 на белом: ${onWhite.toFixed(2)}`);
});

test('светлая тема: число на зелёной ячейке «Ключевых срезов» проходит AA в центре любой силы', () => {
  const text = rgb(value(LIGHT_MODE, '--color-text-strong'));
  for (const token of ['--heatmap-good-hot', '--heatmap-good-soft']) {
    const core = rgb(value(DARK, token));
    assert.ok(ratio(text, core) >= 4.5, token);
    assert.ok(ratio([255, 255, 255], core) < 4.5, `positive control: белое число на ${token} не прошло бы`);
  }
});
