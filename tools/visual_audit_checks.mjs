/*
  Проверки визуальной сверки: чистые функции над измерениями страницы,
  которые собирает tools/visual_audit.mjs. Контракт — docs/slice-gate.md («Визуальная сверка»).
*/

export const CHECKS = {
  'axis-overlap': { bug: 'B-01', title: 'подписи оси Y налезают друг на друга' },
  'axis-clipped': { bug: 'B-02', title: 'подпись оси срезана контейнером графика' },
  'marker-clipped': { bug: 'B-02', title: 'маркер точки срезан краем области построения' },
  'label-overlap': { bug: 'B-03', title: 'подпись значения налезает на другую подпись или маркер' },
  'label-clipped': { bug: 'B-03', title: 'подпись значения срезана краем области построения' },
  'series-overflow': { bug: null, title: 'ряды графика выходят за сетку по горизонтали (V-05)' },
  'chart-scaled': { bug: 'B-17', title: 'график растянут по ширине: текст и маркеры не в размере роли' },
  truncated: { bug: null, title: 'текст обрезан многоточием' },
  'off-role': { bug: null, title: 'стиль текста не совпадает ни с одной типографической ролью (C-01)' },
  'text-overlap': { bug: null, title: 'текст налезает на другой текст карточки или соседней карточки' },
  'render-error': { bug: null, title: 'блок отрисовался с ошибкой — его измерения не проверены' },
  missing: { bug: null, title: 'нет измеряемых элементов — проверки по ним не сработали бы' },
  baseline: { bug: 'B-08', title: 'базовые линии значений в строке карточек не совпадают' },
  'header-rows': { bug: 'B-10', title: 'шапка не умещается в одну строку текста' },
  'row-bottoms': { bug: 'B-11', title: 'нижние края колонок строки не совпадают' },
  'row-driver': { bug: null, title: 'высоту строки задаёт рейл, а не первая колонка (D-55)' },
  'summary-scroll': { bug: null, title: '«Главный вывод» не помещается без прокрутки (J-07)' },
  'toggle-centre': { bug: 'B-18', title: 'стрелка кнопки боковой колонки не по центру круга' },
  'toggle-jump': { bug: 'B-18', title: 'круг кнопки боковой колонки сдвигается при сворачивании колонки' },
  'toggle-divider': { bug: 'B-18', title: 'кнопка боковой колонки пересекает линию раздела' },
  'update-skeleton': { bug: 'B-19', title: 'действие показало скелет загрузки вместо прежнего содержимого блока' },
  'update-dim': { bug: 'B-19', title: 'содержимое карточки приглушилось и проявилось заново — страница мигает' },
  'update-recreated': { bug: 'B-19', title: 'действие пересоздало блок, чьи входы не менялись' },
  'update-scroll': { bug: 'B-19', title: 'нажатый контрол уехал из-под указателя' },
  'board-top': { bug: null, title: 'верх панели рабочей области не на уровне верха бокового меню' },
  'nav-reach': { bug: null, title: 'кнопка «Свернуть меню» за низом меню или окна — свернуть меню нечем' },
  'board-shift': { bug: null, title: 'панель рабочей области сдвинулась от действия или смены страницы' },
  'nav-reflow': { bug: null, title: 'текст бокового меню переносится заново, пока меню разворачивается или сворачивается' },
  'nav-shift': { bug: null, title: 'боковое меню сдвинулось, когда страница у своего низа стала короче' },
  'chart-hover': { bug: null, title: 'наведение на вертикаль интервала не выбирает его, не показывает перекрестье с плашкой значения или не гаснет после ухода мыши' },
};

const PIXEL = 1;
const ANALYST = '?page=analyst';

export function intersects(a, b) {
  return a.left < b.right - PIXEL / 2
    && b.left < a.right - PIXEL / 2
    && a.top < b.bottom - PIXEL / 2
    && b.top < a.bottom - PIXEL / 2;
}

export function overlappingPairs(items) {
  const pairs = [];
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      if (intersects(items[i].rect, items[j].rect)) pairs.push([items[i], items[j]]);
    }
  }
  return pairs;
}

export function isOutside(rect, container) {
  return rect.left < container.left - PIXEL / 2
    || rect.top < container.top - PIXEL / 2
    || rect.right > container.right + PIXEL / 2
    || rect.bottom > container.bottom + PIXEL / 2;
}

export function spread(values) {
  return values.length ? Math.max(...values) - Math.min(...values) : 0;
}

const LINE_TOLERANCE = 4;

/* Строки по центрам строк текста: перекрытие по вертикали склеивает ряды через высокий элемент с переносом */
export function textLineRows(lines) {
  const centers = lines.map(({ top, bottom }) => (top + bottom) / 2).sort((left, right) => left - right);
  let rows = 0;
  let rowCenter = -Infinity;
  for (const center of centers) {
    if (center - rowCenter > LINE_TOLERANCE) {
      rows += 1;
      rowCenter = center;
    }
  }
  return rows;
}

function sample(pairs) {
  const [left, right] = pairs[0];
  return `${pairs.length} пар, например «${left.text}» и «${right.text}»`;
}

/* Подпись стоит над своей точкой по x — так отличаем «на своём маркере» от «на соседнем» */
function labelSample(pairs) {
  const own = pairs.filter(([left, right]) => left.marker !== right.marker && Math.abs(left.x - right.x) < PIXEL / 2).length;
  return `${sample(pairs)}; на своём маркере ${own}, на соседнем элементе ${pairs.length - own}`;
}

/* Строки одного элемента не сравниваются между собой: перенос — не налезание */
export function textOverlaps(lines) {
  return overlappingPairs(lines).filter(([left, right]) => left.owner !== right.owner);
}

/* Значение, вылезшее за свою карточку, налезает на текст соседней */
export function crossCardOverlaps(cardTexts) {
  const lines = cardTexts.flatMap(({ block, lines: own }, card) => own.map((line) => ({ ...line, card, text: `${block}: ${line.text}` })));
  return overlappingPairs(lines).filter(([left, right]) => left.card !== right.card);
}

function chartFindings(chart) {
  const found = [];
  /* Неизмеренный масштаб — тоже находка: NaN не должен проходить как 1 */
  const { x: scaleX, y: scaleY } = chart.scale ?? {};
  if (![scaleX, scaleY].every((scale) => Math.abs(scale - 1) <= 0.01)) {
    found.push({ check: 'chart-scaled', block: chart.block, detail: `масштаб ${Number(scaleX).toFixed(2)} × ${Number(scaleY).toFixed(2)}` });
  }
  const axisPairs = overlappingPairs(chart.yLabels);
  if (axisPairs.length) found.push({ check: 'axis-overlap', block: chart.block, detail: sample(axisPairs) });

  const clippedLabels = chart.axisLabels.filter(({ rect }) => isOutside(rect, chart.frame));
  if (clippedLabels.length) {
    found.push({ check: 'axis-clipped', block: chart.block, detail: clippedLabels.map(({ text }) => `«${text}»`).join(', ') });
  }

  const { x, y, width, height } = chart.plot;
  const plot = { left: x, top: y, right: x + width, bottom: y + height };
  const clippedMarkers = chart.markers.filter(({ cx, cy, r, stroke }) => {
    const reach = r + stroke / 2;
    return isOutside({ left: cx - reach, top: cy - reach, right: cx + reach, bottom: cy + reach }, plot);
  });
  if (clippedMarkers.length) {
    found.push({ check: 'marker-clipped', block: chart.block, detail: clippedMarkers.map(({ label }) => label).join(', ') });
  }

  const markerBoxes = chart.markers.map(({ cx, label, rect }) => ({ text: `маркер ${label}`, x: cx, marker: true, rect }));
  const labelPairs = overlappingPairs([...chart.pointLabels, ...markerBoxes]).filter(([left, right]) => !(left.marker && right.marker));
  if (labelPairs.length) found.push({ check: 'label-overlap', block: chart.block, detail: labelSample(labelPairs) });

  const { seriesRect, grid } = chart;
  if (seriesRect && grid && (seriesRect.left < grid.left - PIXEL / 2 || seriesRect.right > grid.right + PIXEL / 2)) {
    found.push({ check: 'series-overflow', block: chart.block, detail: `клип рядов ${Math.round(seriesRect.left)}–${Math.round(seriesRect.right)}, сетка ${Math.round(grid.left)}–${Math.round(grid.right)}` });
  }

  const clippedPointLabels = chart.plotRect ? chart.pointLabels.filter(({ rect }) => isOutside(rect, chart.plotRect)) : [];
  if (clippedPointLabels.length) {
    found.push({ check: 'label-clipped', block: chart.block, detail: clippedPointLabels.map(({ text }) => `«${text}»`).join(', ') });
  }
  return found;
}

/* Каждая кнопка боковой колонки страницы по `aria-controls`: пропажа одной не прячется за другой */
const SIDE_TOGGLES = [{ controls: 'rail-main', name: 'календарь событий' }, { controls: 'verbatim-problem-feed', name: 'лента отзывов' }];
const CENTRE_TOLERANCE = 0.5;
const centre = ({ left, top, right, bottom }) => ({ x: (left + right) / 2, y: (top + bottom) / 2 });
const offset = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/* Кнопка боковой колонки (J-148): стрелка в центре круга, круг на одном месте в обоих видах и не на линии раздела */
export function toggleFindings({ block, states }) {
  const found = [];
  const view = (state) => (state.expanded === 'true' ? 'развёрнута' : 'свёрнута');
  const offCentre = states.filter(({ knob, glyph }) => offset(centre(knob), centre(glyph)) > CENTRE_TOLERANCE);
  if (offCentre.length) {
    found.push({ check: 'toggle-centre', block, detail: offCentre.map((state) => `${view(state)}: ${offset(centre(state.knob), centre(state.glyph)).toFixed(2)} px`).join(', ') });
  }
  const [first, second] = states;
  const shift = offset(centre(first.knob), centre(second.knob));
  if (shift > CENTRE_TOLERANCE) found.push({ check: 'toggle-jump', block, detail: `центр круга сдвинулся на ${shift.toFixed(1)} px` });
  const crossed = states.filter(({ knob, divider }) => divider && intersects(knob, divider));
  if (crossed.length) found.push({ check: 'toggle-divider', block, detail: crossed.map(view).join(', ') });
  return found;
}

/* Пустой массив измерений иначе читается как чистый результат: селектор переименовали — гейт зелёный */
function missingParts(measure, expectContent) {
  const missing = measure.header.length ? [] : ['шапка'];
  if (!measure.roles) missing.push('роли текста');
  if (!measure.cardTexts.some(({ lines }) => lines.length)) missing.push('текст карточек');
  if (!expectContent) return missing;
  if (!measure.charts.length) missing.push('график');
  for (const chart of measure.charts) {
    if (chart.yLabels.length < 2) missing.push('подписи оси Y');
    if (!chart.markers.length) missing.push('маркеры графика');
    if (!chart.plotRect || !chart.seriesRect) missing.push('клипы области построения');
  }
  for (const group of measure.baselines) {
    if (group.items.length < 2) missing.push(group.name);
  }
  const toggled = new Set((measure.toggles ?? []).map(({ controls }) => controls));
  missing.push(...SIDE_TOGGLES.filter(({ controls }) => !toggled.has(controls)).map(({ name }) => `кнопка: ${name}`));
  if (!measure.boardTop) missing.push('панель рабочей области и меню');
  if (!measure.navReach) missing.push('кнопка сворачивания меню');
  if (!measure.rows.length) missing.push('строки страницы');
  if (!measure.boundedRows?.length) missing.push('строки страницы');
  return missing;
}

export function findings(measure, { expectContent = true } = {}) {
  const found = measure.errors.map((block) => ({ check: 'render-error', block, detail: 'карточка в состоянии ошибки' }));
  found.push(...missingParts(measure, expectContent).map((detail) => ({ check: 'missing', block: 'Страница', detail })));
  found.push(...measure.charts.flatMap(chartFindings));

  for (const { block, key, text } of measure.offRole) {
    found.push({ check: 'off-role', block, detail: `${key} — «${text}»` });
  }

  for (const { block, lines } of measure.cardTexts) {
    const pairs = textOverlaps(lines);
    if (pairs.length) found.push({ check: 'text-overlap', block, detail: sample(pairs) });
  }
  const crossPairs = crossCardOverlaps(measure.cardTexts);
  if (crossPairs.length) found.push({ check: 'text-overlap', block: 'Между карточками', detail: sample(crossPairs) });

  for (const item of measure.truncated) {
    found.push({ check: 'truncated', block: item.block, detail: `«${item.text}»` });
  }

  for (const group of measure.baselines) {
    const bottoms = group.items.map(({ bottom }) => bottom);
    if (spread(bottoms) > PIXEL) {
      found.push({ check: 'baseline', block: group.name, detail: group.items.map(({ text, bottom }) => `${text}: ${Math.round(bottom)}`).join(', ') });
    }
  }

  const headerRows = textLineRows(measure.header);
  if (headerRows > 1) found.push({ check: 'header-rows', block: 'Шапка', detail: `строк текста: ${headerRows}` });
  /* Панель начинается на уровне меню: строка над ней сдвигала её вниз, и на разных страницах — на разную высоту */
  if (measure.boardTop && Math.abs(measure.boardTop.board - measure.boardTop.menu) > BOARD_TOLERANCE) {
    found.push({ check: 'board-top', block: 'Рабочая область', detail: `панель ${Math.round(measure.boardTop.board)}, меню ${Math.round(measure.boardTop.menu)}` });
  }

  /* Меню высотой окна и липкое: кнопка ниже его края недостижима прокруткой страницы */
  const reach = measure.navReach;
  if (reach && reach.toggle > Math.min(reach.menu, reach.viewport) + BOARD_TOLERANCE) {
    found.push({ check: 'nav-reach', block: 'Меню', detail: `низ кнопки ${Math.round(reach.toggle)}, низ меню ${Math.round(reach.menu)}, окно ${reach.viewport}` });
  }

  for (const row of measure.rows) {
    const bottoms = row.columns.map(({ bottom }) => bottom);
    if (spread(bottoms) > PIXEL) {
      found.push({ check: 'row-bottoms', block: row.name, detail: row.columns.map(({ host, bottom }) => `${host}: ${Math.round(bottom)}`).join(', ') });
    }
  }
  for (const toggle of measure.toggles ?? []) found.push(...toggleFindings(toggle));
  const hover = measure.hover;
  if (hover) {
    const { over, away } = hover;
    const misses = [
      over.crosshair && 'перекрестье или плашки на осях возвращены',
      !over.tooltip && 'нет подсказки',
      over.hovered !== hover.index && `выделена точка ${over.hovered}, а не ${hover.index}`,
      (away.crosshair || away.tooltip || away.hovered >= 0) && 'после ухода мыши выбор не погас',
    ].filter(Boolean);
    if (misses.length) found.push({ check: 'chart-hover', block: 'Динамика VOC', detail: misses.join(', ') });
  }
  if (measure.summaryOverflow > PIXEL) {
    found.push({ check: 'summary-scroll', block: 'Главный вывод', detail: `содержимое выше карточки на ${Math.round(measure.summaryOverflow)}` });
  }
  for (const row of measure.boundedRows ?? []) {
    if (row.bottom - row.natural > PIXEL) {
      found.push({ check: 'row-driver', block: row.name, detail: `строка ниже содержимого колонки на ${Math.round(row.bottom - row.natural)}` });
    }
  }
  return found;
}

const ALWAYS_SHOWN = new Set(['missing', 'render-error']);

export function selectFindings(found, only) {
  return found.filter(({ check }) => !only || only.includes(check) || ALWAYS_SHOWN.has(check));
}

export function textStyleCount(styles) {
  return new Set(styles.map(({ key }) => key)).size;
}

function shiftMonth(isoDate, months) {
  const [year, month] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, 1));
  return date.toISOString().slice(0, 10);
}

function lastDayOfMonth(firstDay) {
  const [year, month] = firstDay.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

function lastWorkingDay(iso) {
  const date = new Date(`${iso}T00:00:00Z`);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

export const requestedPage = (query) => new URLSearchParams(query.replace(/^[^?]*/, '')).get('page');

/* Состояния главной — вид «Для продакта» (`page=voc`, режим разработчика): адрес без page открывает «Главную» ролей */
const onMainView = (query) => (/[?&]page=/.test(query) ? query : `?page=voc${query ? `&${query.replace(/^\?/, '')}` : ''}`);

/* Состояния аудита строятся от периода выгрузки, а не от календаря: снимки воспроизводимы */
export function auditStates(period, channel) {
  const emptyFrom = shiftMonth(period.from, -3);
  const custom = (from, to, extra = '') => `?channel=${encodeURIComponent(channel)}&preset=custom&from=${from}&to=${to}${extra}`;
  return [
    { name: 'default', query: '' },
    /* Низкое окно ноутбука: все пункты меню разработчика не влезают, «Свернуть меню» должна остаться на экране (nav-reach) */
    { name: 'short-window', query: '', height: 760 },
    /* J-50: вкладок календаря нет — одна лента всех типов снимается состоянием по умолчанию */
    { name: 'small-sample', query: custom(period.from, period.to, `&segment=${encodeURIComponent('КИБ')}`) },
    { name: 'selected-days', query: '?days=2026-05-19,2026-05-21' },
    { name: 'timeline-local', query: '?dynamics-preset=custom&dynamics-from=2026-04-01&dynamics-to=2026-04-30' },
    { name: 'verbatim-more', query: '', clicks: [{ text: 'Показать ещё', within: '.card--verbatim' }] },
    { name: 'filtered', query: `?segment=${encodeURIComponent('ММБ')}` },
    /* Значение фильтра без кода длиннее контрола: шапка обязана остаться одной строкой (E-01) */
    { name: 'long-filter', query: `?trigger=${encodeURIComponent('Экспорт выписки из раздела')}` },
    /* Все фильтры шапки выбраны чипами — срез пустой, проверяется шапка: на минимальной ширине одна строка (E-01, R-34) */
    {
      name: 'all-filters',
      query: '?' + [
        ['segment', 'ММБ'], ['trigger', 'Экспорт выписки из раздела'], ['cp', 'Зарплатный проект'],
        ['product', 'Валютный контроль'], ['domain', 'Лояльность'], ['role', 'Предприниматель'], ['os', 'Android'],
      ].map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&'),
      expectContent: false,
    },
    /* Выбранный день сужает календарь, «Топ проблем» и таблицу (R-41): чип даты в шапках карточек */
    { name: 'focus-day', query: `?focus=${lastWorkingDay(period.to)}` },
    /* Разрезы «Топ проблем»: тег — значение разреза, переключатель разреза в одной строке шапки (R-49) */
    /* J-119: «ФО и проблематика» — вкладка по умолчанию, отдельный снимок не нужен */
    { name: 'verbatim-category', query: '', clicks: [{ text: 'Категория негатива', within: '.card--verbatim' }] },
    /* J-234: режимы цвета карты и «Доля / Урон» — в разделе «Для аналитика»; на главной карта всегда по «Плану» — это default */
    { name: 'analyst', query: ANALYST },
    { name: 'heatmap-damage', query: ANALYST, clicks: [{ text: 'Урон', within: '.card--antidrivers' }] },
    { name: 'heatmap-influence', query: ANALYST, clicks: [{ text: 'Влияние', within: '.card--antidrivers' }] },
    /* J-112: два переключателя в строке инструментов карты не должны наезжать на подсветку и легенду на минимальной ширине */
    { name: 'heatmap-versions', query: '', clicks: ['Версии'] },
    { name: 'heatmap-category', query: '', clicks: [{ text: 'Категории негатива', within: '.card--antidrivers' }] },
    { name: 'heatmap-category-damage', query: '', clicks: [{ text: 'Категории негатива', within: '.card--antidrivers' }, { text: 'Урон', within: '.card--antidrivers' }] },
    /* Разрез ДКО «Топ проблем»: число жалоб — verbatim-category; у аналитика по умолчанию урон (J-150), затем доля (R-48, J-110) */
    { name: 'verbatim-category-damage', query: ANALYST, clicks: [{ text: 'Категория негатива', within: '.card--verbatim' }] },
    { name: 'verbatim-category-share', query: ANALYST, clicks: [{ text: 'Категория негатива', within: '.card--verbatim' }, { text: 'Доля', within: '.card--verbatim' }] },
    /* Подписи дат с прижатыми краями на шкалах крупнее дня (R-28) */
    { name: 'dynamics-weeks', query: custom(period.from, period.to), clicks: ['Недели'] },
    { name: 'dynamics-months', query: custom(period.from, period.to), clicks: ['Месяцы'] },
    { name: 'empty', query: custom(emptyFrom, lastDayOfMonth(emptyFrom)), expectContent: false },
  ].map((state) => ({ ...state, query: onMainView(state.query) }));
}

/* B-19: блоки, чьи входы действие не меняет, — по модификатору карточки */
const METRIC_CARDS = ['card--metric-big', 'card--metric-segment', 'card--metric-plan-days', 'card--distribution'];
const DATE_FREE = [...METRIC_CARDS, 'card--summary', 'card--verbatim'];
const ANALYSIS = ['card--dynamics', 'card--antidrivers', 'card--insights', 'card--verbatim'];
const MAIN = [...METRIC_CARDS, 'card--summary', ...ANALYSIS];
const except = (...changed) => MAIN.filter((card) => !changed.includes(card));

/**
 * Действия, меняющие состояние, по порядку на одной странице (B-19): шаг — клик настоящей мышью по `click`
 * (`nth` — номер среди видимых), смена значения `select` или протягивание `drag` на `dx` px; `keeps` — карточки, чьи узлы обязаны остаться
 */
export const INTERACTIONS = [
  { name: 'calendar-event', steps: [{ click: '.insight-row', nth: 1 }], keeps: DATE_FREE },
  { name: 'calendar-event-off', steps: [{ click: '.insight-row[aria-pressed="true"]' }], keeps: DATE_FREE },
  { name: 'chart-day', steps: [{ click: '.card--dynamics .chart-point', nth: 4 }], keeps: DATE_FREE },
  { name: 'date-clear', steps: [{ click: '.card--antidrivers .focus-chip' }], keeps: DATE_FREE },
  { name: 'heatmap-pick', steps: [{ click: '.heatmap-cell', nth: 3 }], keeps: [...METRIC_CARDS, 'card--summary', 'card--dynamics', 'card--insights'] },
  { name: 'driver-clear', steps: [{ click: '.card--verbatim .focus-chip' }], keeps: [...METRIC_CARDS, 'card--summary', 'card--dynamics', 'card--insights'] },
  { name: 'heatmap-tab', steps: [{ click: '.card--antidrivers .segmented__tab[aria-selected="false"]' }], keeps: except('card--antidrivers') },
  { name: 'dynamics-tab', steps: [{ click: '.card--dynamics .segmented__tab[aria-selected="false"]' }], keeps: except('card--dynamics') },
  { name: 'insight-kind', steps: [{ click: '.insight-kind:not([disabled])', nth: 1 }], keeps: except('card--insights') },
  { name: 'problems-tab', steps: [{ click: '.card--verbatim .problem-toolbar .segmented__tab[aria-selected="false"]' }], keeps: except('card--verbatim') },
  { name: 'segment-card', steps: [{ click: '.metric__toggle' }], keeps: [] },
  { name: 'segment-card-off', steps: [{ click: '.metric__toggle[aria-pressed="true"]' }], keeps: [] },
  { name: 'channel', steps: [{ click: '#header .segmented__tab[aria-selected="false"]' }], keeps: [] },
  { name: 'channel-back', steps: [{ click: '#header .segmented__tab[aria-selected="false"]' }], keeps: [] },
  { name: 'period-preset', steps: [{ click: '#header .filters__control--period' }, { click: '#header .control-popover__preset', nth: 1 }], keeps: [] },
  /* Жест таймлайна применяет период на кадрах drag: тяжёлые блоки на них стоят прежними, без скелета и мигания */
  { name: 'timeline-drag', steps: [{ drag: '.card--dynamics .chart-timeline__handle[data-edge="to"]', dx: -160 }], keeps: [...METRIC_CARDS, 'card--summary'] },
  { name: 'analysis-period', steps: [{ click: '.card--analysis .card__period--control' }, { click: '.card--analysis .control-popover__preset', nth: 2 }], keeps: [...METRIC_CARDS, 'card--summary'] },
  { name: 'filter-apply', steps: [{ click: '#header .filters__control:not(.filters__control--period)' }, { click: '#header .control-popover input[type="checkbox"]' }, { click: '#header .control-popover__apply' }], keeps: [] },
  { name: 'page-digest', steps: [{ click: 'a.side-nav__link[data-page="digest"]' }], keeps: [] },
  { name: 'digest-topic', steps: [{ select: '.card--digest-topic select' }], keeps: ['card--digest-dko', 'card--digest-stability'] },
  { name: 'page-roles', steps: [{ click: 'a.side-nav__link[data-page="roles"]' }], keeps: [] },
  { name: 'page-main', steps: [{ click: 'a.side-nav__link[data-page="voc"]' }], keeps: [] },
];

/* Панель рабочей области стоит на месте: полпикселя — округление раскладки */
const BOARD_TOLERANCE = 0.5;

/* Сдвиг нажатого контрола в пределах допуска — округление раскладки, не прыжок */
const SCROLL_TOLERANCE = 2;

/**
 * Находки B-19 по записи одного действия: `skeleton`, `dimmed` — блоки, поймавшие скелет или приглушение
 * хотя бы в одном кадре; `recreated` — карточки из `keeps` с новыми узлами; `shift` — сдвиг нажатого контрола.
 */
export function updateFindings(record) {
  if (record.missing) return [{ check: 'missing', block: record.name, detail: `нет контрола ${record.missing}` }];
  const found = [];
  for (const block of record.skeleton) found.push({ check: 'update-skeleton', block, detail: record.name });
  for (const block of record.dimmed) found.push({ check: 'update-dim', block, detail: `${record.name}: непрозрачность до ${record.minOpacity}` });
  for (const block of record.recreated) found.push({ check: 'update-recreated', block, detail: record.name });
  if (record.shift !== null && Math.abs(record.shift) > SCROLL_TOLERANCE) {
    found.push({ check: 'update-scroll', block: record.name, detail: `сдвиг ${Math.round(record.shift)} px` });
  }
  if (record.boardShift === null) found.push({ check: 'missing', block: record.name, detail: 'нет панели рабочей области' });
  else if (record.boardShift > BOARD_TOLERANCE) found.push({ check: 'board-shift', block: record.name, detail: `сдвиг ${record.boardShift.toFixed(1)} px` });
  return found;
}

/**
 * Боковое меню во время перехода: каждый видимый текст держит одно число строк и одну ширину на всех кадрах —
 * он свёрстан под итоговую ширину меню, а не переносится заново. Без изменения ширины меню кадры ничего не доказывают
 */
export function navReflowFindings({ phase, frames }) {
  const block = `Боковое меню: ${phase === 'open' ? 'раскрытие' : 'сворачивание'}`;
  if (new Set(frames.map(({ navWidth }) => navWidth)).size < 3) return [{ check: 'missing', block, detail: 'ширина меню не менялась по кадрам — переход не записан' }];
  const seen = new Map();
  for (const { texts } of frames) {
    for (const text of texts) {
      if (text.hidden) continue;
      const shape = `${text.lines}/${text.width}`;
      seen.set(text.key, (seen.get(text.key) ?? new Set()).add(shape));
    }
  }
  return [...seen].filter(([, shapes]) => shapes.size > 1)
    .map(([key, shapes]) => ({ check: 'nav-reflow', block, detail: `${key}: строки/ширина ${[...shapes].join(', ')}` }));
}

/* Полпикселя — округление раскладки; без укорочения страницы запись ничего не доказывает */
const NAV_SHIFT_TOLERANCE = 0.5;

/** Верх липкого меню на кадрах после действия, укоротившего страницу у её низа: `shrink` — на сколько стала ниже `.app`. */
export function navShiftFindings({ shrink, tops }) {
  const block = 'Боковое меню: страница стала короче';
  if (!(shrink > 1) || !tops.length) return [{ check: 'missing', block, detail: `страница не укоротилась (${Math.round(shrink)} px) — сдвиг не проверен` }];
  const shift = Math.max(...tops) - Math.min(...tops);
  return shift > NAV_SHIFT_TOLERANCE ? [{ check: 'nav-shift', block, detail: `верх меню сдвинулся на ${shift.toFixed(1)} px при укорочении на ${Math.round(shrink)} px` }] : [];
}
