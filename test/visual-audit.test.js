import { test } from 'node:test';
import assert from 'node:assert/strict';

import { INTERACTIONS, auditStates, findings, intersects, isOutside, navReflowFindings, navShiftFindings, requestedPage, selectFindings, textLineRows, textOverlaps, toggleFindings, updateFindings } from '../tools/visual_audit_checks.mjs';
import { parseArgs } from '../tools/visual_audit.mjs';

const rect = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });

/* Круг 29 в правом верхнем углу в обоих видах, линия — левее круга; стрелка 7 × 3.5 по центру */
function cleanToggle(controls = 'verbatim-problem-feed') {
  const knob = rect(1361, 600, 29, 29);
  return {
    block: `Кнопка «${controls}»`,
    controls,
    states: [
      { expanded: 'true', knob, glyph: rect(1373.75, 611, 3.5, 7), divider: rect(1058, 600, 0.5, 400) },
      { expanded: 'false', knob, glyph: rect(1373.75, 611, 3.5, 7), divider: rect(1345, 600, 0.5, 400) },
    ],
  };
}

function cleanPage(overrides = {}) {
  return {
    charts: [{
      block: 'Динамика VOC',
      scale: { x: 1, y: 1 },
      frame: rect(0, 0, 1000, 220),
      yLabels: [{ text: '4,90', rect: rect(0, 10, 20, 10) }, { text: '4,80', rect: rect(0, 60, 20, 10) }],
      axisLabels: [{ text: '4,90', rect: rect(0, 10, 20, 10) }],
      pointLabels: [{ text: '4,91', x: 70, rect: rect(100, 40, 20, 10) }, { text: '4,85', x: 130, rect: rect(160, 40, 20, 10) }],
      plot: { x: 0, y: 0, width: 900, height: 180 },
      plotRect: rect(40, 4, 900, 180),
      grid: rect(40, 4, 900, 180),
      seriesRect: rect(40, -4, 900, 196),
      markers: [{ cx: 10, cy: 90, r: 4, stroke: 2, label: '01.05.26', rect: rect(46, 90, 8, 8) }, { cx: 30, cy: 90, r: 4, stroke: 2, label: '02.05.26', rect: rect(50, 90, 8, 8) }],
    }],
    errors: [],
    roles: 9,
    offRole: [],
    truncated: [],
    baselines: [{ name: 'VOC сегментов', items: [{ text: '4,92', bottom: 300 }, { text: '4,87', bottom: 300.4 }] }],
    header: [rect(70, 56, 140, 17), rect(300, 57, 120, 16), rect(500, 57.5, 90, 15)],
    cardTexts: [{ block: 'VOC Средний бизнес', lines: [{ owner: 0, text: '4,87', rect: rect(16, 60, 93, 48) }, { owner: 1, text: '4 207 оценок', rect: rect(121, 90, 60, 17) }] }],
    rows: [{ name: 'metrics + rail-top', columns: [{ host: 'metrics', bottom: 440 }, { host: 'rail-top', bottom: 440 }] }],
    boundedRows: [{ name: 'main', natural: 1300, bottom: 1300 }],
    hover: { index: 3, over: { crosshair: false, tooltip: true, hovered: 3 }, away: { crosshair: false, tooltip: false, hovered: -1 } },
    textStyles: [],
    toggles: [cleanToggle('rail-main'), cleanToggle()],
    boardTop: { board: 40, menu: 40 },
    navReach: { toggle: 712, menu: 720, viewport: 760 },
    ...overrides,
  };
}

const checks = (measure, state) => findings(measure, state).map(({ check }) => check);

test('корректная страница не даёт находок', () => {
  assert.deepEqual(findings(cleanPage()), []);
});

test('строки текста шапки считаются по центрам строк', () => {
  assert.equal(textLineRows([rect(70, 56, 140, 17), rect(300, 57, 120, 16), rect(500, 57.5, 90, 15)]), 1);
  assert.equal(textLineRows([rect(70, 56, 140, 17), rect(70, 96, 140, 17)]), 2);
  assert.equal(textLineRows([]), 0);
});

test('высокий элемент с переносом не склеивает две строки шапки в одну', () => {
  const wrappedChannel = [rect(70, 62, 140, 20), rect(90, 82, 100, 20)];
  const chips = [rect(510, 62, 150, 20), rect(510, 92, 90, 20)];
  assert.ok(textLineRows([...wrappedChannel, ...chips]) > 1);
});

test('перекрытие и выход за контейнер считаются с допуском в полпикселя', () => {
  assert.equal(intersects(rect(0, 0, 10, 10), rect(9.8, 0, 10, 10)), false);
  assert.equal(intersects(rect(0, 0, 10, 10), rect(8, 2, 10, 10)), true);
  assert.equal(isOutside(rect(-0.3, 0, 10, 10), rect(0, 0, 100, 100)), false);
  assert.equal(isOutside(rect(0, -3, 10, 10), rect(0, 0, 100, 100)), true);
});

test('каждая проверка ловит свой дефект', () => {
  const chart = cleanPage().charts[0];
  const cases = [
    /* Состояние до правки: строка действий с одной ссылкой опускала панель на 56 px ниже меню */
    ['board-top', { boardTop: { board: 96, menu: 40 } }],
    /* Состояние до правки: 12 пунктов меню разработчика на окне 760 — кнопка на 1144, низ меню 720 */
    ['nav-reach', { navReach: { toggle: 1144, menu: 720, viewport: 760 } }],
    ['missing', { navReach: null }],
    ['axis-overlap', { charts: [{ ...chart, yLabels: [{ text: '2,95', rect: rect(0, 10, 20, 10) }, { text: '3,00', rect: rect(0, 14, 20, 10) }] }] }],
    ['axis-clipped', { charts: [{ ...chart, axisLabels: [{ text: '5,00', rect: rect(0, -4, 20, 10) }] }] }],
    ['marker-clipped', { charts: [{ ...chart, markers: [{ cx: 0, cy: 90, r: 4, stroke: 2, label: '01.05.26', rect: rect(36, 90, 8, 8) }] }] }],
    ['marker-clipped', { charts: [{ ...chart, markers: [{ cx: 4, cy: 90, r: 4, stroke: 2, label: '01.05.26', rect: rect(40, 90, 8, 8) }] }] }],
    ['label-overlap', { charts: [{ ...chart, pointLabels: [{ text: '4,95', x: 70, rect: rect(100, 40, 20, 10) }, { text: '4,96', x: 80, rect: rect(110, 42, 20, 10) }] }] }],
    ['label-overlap', { charts: [{ ...chart, pointLabels: [{ text: '4,91', x: 10, rect: rect(44, 86, 20, 10) }] }] }],
    ['label-clipped', { charts: [{ ...chart, pointLabels: [{ text: '4,91', x: 900, rect: rect(930, 40, 20, 10) }] }] }],
    ['series-overflow', { charts: [{ ...chart, seriesRect: rect(32, -4, 916, 196) }] }],
    ['chart-scaled', { charts: [{ ...chart, scale: { x: 0.76, y: 0.76 } }] }],
    ['chart-scaled', { charts: [{ ...chart, scale: { x: 1, y: 1.1 } }] }],
    ['chart-scaled', { charts: [{ ...chart, scale: { x: Number.NaN, y: 1 } }] }],
    ['chart-scaled', { charts: [{ ...chart, scale: undefined }] }],
    ['render-error', { errors: ['Инсайты'] }],
    ['off-role', { offRole: [{ block: 'Шапка', key: '13.33px / 400 / normal / normal / Arial', text: 'Все сегменты' }] }],
    ['truncated', { truncated: [{ block: 'Главный вывод', text: 'Рост поддерживают: Вход в приложение' }] }],
    ['baseline', { baselines: [{ name: 'VOC сегментов', items: [{ text: '4,92', bottom: 305 }, { text: '4,83', bottom: 279 }] }] }],
    ['header-rows', { header: [rect(70, 56, 140, 17), rect(70, 96, 140, 17)] }],
    ['text-overlap', { cardTexts: [{ block: 'VOC Средний бизнес', lines: [{ owner: 0, text: '4,87', rect: rect(16, 60, 93, 48) }, { owner: 1, text: '4 207 оценок', rect: rect(100, 90, 60, 17) }] }] }],
    ['row-bottoms', { rows: [{ name: 'metrics + rail-top', columns: [{ host: 'metrics', bottom: 440 }, { host: 'rail-top', bottom: 473 }] }] }],
    ['row-driver', { boundedRows: [{ name: 'main', natural: 1300, bottom: 1516 }] }],
    ['chart-hover', { hover: { index: 3, over: { crosshair: true, tooltip: true, hovered: 3 }, away: { crosshair: false, tooltip: false, hovered: -1 } } }],
    ['chart-hover', { hover: { index: 3, over: { crosshair: false, tooltip: true, hovered: 3 }, away: { crosshair: true, tooltip: false, hovered: -1 } } }],
    ['chart-hover', { hover: { index: 3, over: { crosshair: false, tooltip: false, hovered: 3 }, away: { crosshair: false, tooltip: false, hovered: -1 } } }],
    ['chart-hover', { hover: { index: 3, over: { crosshair: false, tooltip: true, hovered: 2 }, away: { crosshair: false, tooltip: false, hovered: -1 } } }],
    ['chart-hover', { hover: { index: 3, over: { crosshair: false, tooltip: true, hovered: 3 }, away: { crosshair: false, tooltip: false, hovered: 3 } } }],
    ['chart-hover', { hover: { index: 3, over: { crosshair: true, tooltip: true, hovered: 3 }, away: { crosshair: false, tooltip: false, hovered: -1 } } }],
  ];
  for (const [check, broken] of cases) {
    assert.deepEqual(checks(cleanPage(broken)), [check], check);
  }
});

test('строки одного элемента — перенос, а не налезание; разные элементы сравниваются', () => {
  const wrapped = [{ owner: 0, text: 'Мало оценок', rect: rect(0, 0, 100, 17) }, { owner: 0, text: 'Мало оценок', rect: rect(0, 15, 40, 17) }];
  assert.deepEqual(textOverlaps(wrapped), []);
  assert.equal(textOverlaps([...wrapped, { owner: 1, text: 'В плане', rect: rect(90, 2, 50, 24) }]).length, 1);
});

test('текст одной карточки, налезший на соседнюю, — находка text-overlap', () => {
  const card = (block, left) => ({ block, lines: [{ owner: 0, text: '4,87', rect: rect(left, 60, 93, 48) }] });
  assert.deepEqual(checks(cleanPage({ cardTexts: [card('VOC Средний бизнес', 16), card('VOC Малый бизнес', 300)] })), []);
  assert.deepEqual(checks(cleanPage({ cardTexts: [card('VOC Средний бизнес', 16), card('VOC Малый бизнес', 80)] })), ['text-overlap']);
});

test('маркер на краю не срезан, если клип области построения шире её на запас', () => {
  const chart = cleanPage().charts[0];
  const edgeMarker = { cx: 0, cy: 0, r: 4, stroke: 4, label: '01.05.26', rect: rect(36, 0, 8, 8) };
  assert.deepEqual(checks(cleanPage({ charts: [{ ...chart, markers: [edgeMarker], plot: { x: -8, y: -8, width: 916, height: 196 } }] })), []);
  assert.deepEqual(checks(cleanPage({ charts: [{ ...chart, markers: [edgeMarker] }] })), ['marker-clipped']);
});

test('пропавшие измеряемые элементы — находка missing, а не чистый отчёт', () => {
  const chart = cleanPage().charts[0];
  const missingIn = (overrides, state) => findings(cleanPage(overrides), state).filter(({ check }) => check === 'missing').map(({ detail }) => detail);
  assert.deepEqual(missingIn({ charts: [] }), ['график']);
  assert.deepEqual(missingIn({ charts: [{ ...chart, markers: [] }] }), ['маркеры графика']);
  assert.deepEqual(missingIn({ charts: [{ ...chart, plotRect: null, seriesRect: null }] }), ['клипы области построения']);
  assert.deepEqual(missingIn({ charts: [{ ...chart, yLabels: chart.yLabels.slice(0, 1) }] }), ['подписи оси Y']);
  assert.deepEqual(missingIn({ baselines: [{ name: 'VOC сегментов', items: [{ text: '4,92', bottom: 300 }] }] }), ['VOC сегментов']);
  assert.deepEqual(missingIn({ header: [] }), ['шапка']);
  assert.deepEqual(missingIn({ rows: [] }), ['строки страницы']);
  assert.deepEqual(missingIn({ roles: 0 }), ['роли текста']);
  assert.deepEqual(missingIn({ cardTexts: [] }), ['текст карточек']);
  assert.deepEqual(missingIn({ cardTexts: [{ block: 'VOC Средний бизнес', lines: [] }] }), ['текст карточек']);
});

test('в пустом состоянии график и метрики не ожидаются, шапка — ожидается', () => {
  const empty = { expectContent: false };
  assert.deepEqual(findings(cleanPage({ charts: [], baselines: [], rows: [] }), empty), []);
  assert.deepEqual(checks(cleanPage({ header: [] }), empty), ['missing']);
  assert.equal(auditStates({ from: '2026-04-01', to: '2026-05-31' }, 'АБМ').find(({ name }) => name === 'empty').expectContent, false);
});

test('--only не прячет missing и render-error: иначе выборочный прогон проходит на сломанной странице', () => {
  const found = [{ check: 'missing' }, { check: 'render-error' }, { check: 'baseline' }, { check: 'axis-overlap' }];
  assert.deepEqual(selectFindings(found, ['axis-overlap']).map(({ check }) => check), ['missing', 'render-error', 'axis-overlap']);
  assert.equal(selectFindings(found, null).length, 4);
});

test('подпись на своём маркере отличается от подписи на соседнем', () => {
  const chart = cleanPage().charts[0];
  const detail = (pointLabels) => findings(cleanPage({ charts: [{ ...chart, markers: chart.markers.slice(0, 1), pointLabels }] }))[0].detail;
  assert.match(detail([{ text: '5,00', x: 10, rect: rect(44, 86, 20, 10) }]), /на своём маркере 1, на соседнем элементе 0/);
  assert.match(detail([{ text: '5,00', x: 70, rect: rect(44, 86, 20, 10) }]), /на своём маркере 0, на соседнем элементе 1/);
});

test('состояния аудита строятся от периода выгрузки', () => {
  const states = auditStates({ from: '2026-04-01', to: '2026-05-31' }, 'АБМ');
  const byName = Object.fromEntries(states.map((state) => [state.name, state]));
  assert.match(byName['small-sample'].query, /from=2026-04-01&to=2026-05-31/);
  assert.match(byName.empty.query, /from=2026-01-01&to=2026-01-31/);
  /* J-234: цвет карты и «Доля / Урон» — в разделе «Для аналитика»; клик в своей карточке, а не первый по тексту */
  assert.deepEqual(byName['heatmap-influence'], { name: 'heatmap-influence', query: '?page=analyst', clicks: [{ text: 'Влияние', within: '.card--antidrivers' }] });
  /* Состояние снимает то, что в имени: клик по умолчанию и дубль главной — не снимки (J-246) */
  assert.deepEqual(byName.analyst, { name: 'analyst', query: '?page=analyst' });
  for (const name of ['heatmap-none', 'heatmap-plan']) assert.equal(byName[name], undefined, name);
  assert.deepEqual(byName['verbatim-category-damage'].clicks.map(({ text }) => text), ['Категория негатива'], 'J-150: у ДКО аналитика урон по умолчанию');
  assert.deepEqual(byName['verbatim-category-share'].clicks.map(({ within }) => within), ['.card--verbatim', '.card--verbatim']);
  assert.deepEqual(byName['heatmap-category'].clicks, [{ text: 'Категории негатива', within: '.card--antidrivers' }]);
  assert.deepEqual(byName['heatmap-category-damage'].clicks.map(({ text, within }) => [text, within]), [['Категории негатива', '.card--antidrivers'], ['Урон', '.card--antidrivers']]);
  assert.equal(byName['verbatim-category'].clicks[0].within, '.card--verbatim', 'клик в своей карточке (R-49)');
  assert.equal(byName['verbatim-domain'], undefined, 'J-119: вкладки ФО нет — «ФО и проблематика» снимается состоянием по умолчанию');
  /* J-181: состояния снятых контролов давали аудиту ненайденный клик — прогон падал с кодом 2 */
  for (const name of ['calendar-events', 'calendar-incidents', 'heatmap-versions-collapsed']) assert.equal(byName[name], undefined, name);
  assert.ok(byName['heatmap-versions'], 'positive control: разрез «Версии» снимается');
});

test('каждое состояние называет страницу: адрес без page — «Главная» ролей, а не снимаемый вид', () => {
  const states = auditStates({ from: '2026-04-01', to: '2026-05-31' }, 'АБМ');
  for (const { name, query } of states) assert.ok(['voc', 'analyst'].includes(requestedPage(query)), `${name}: ${query}`);
  assert.equal(requestedPage('?segment=ММБ'), null, 'positive control: адрес без page не называет страницу');
  assert.equal(requestedPage('?page=voc&days=2026-05-19'), 'voc');
});

test('аргументы: неизвестная проверка и неизвестный флаг — ошибка', () => {
  assert.deepEqual(parseArgs(['--only', 'baseline,truncated']).only, ['baseline', 'truncated']);
  assert.throws(() => parseArgs(['--only', 'baselines']), /Неизвестная проверка/);
  assert.throws(() => parseArgs(['--verbose']), /Неизвестный аргумент/);
});

test('B-18 кнопка боковой колонки: чистая проходит, стрелка не по центру, сдвиг круга и линия через круг ловятся', () => {
  assert.deepEqual(toggleFindings(cleanToggle()), []);
  const toggle = cleanToggle();
  /* Состояние до J-148-правки: стрелка у левого края кнопки шире своей иконки */
  toggle.states[0].glyph = rect(1372.5, 611, 3.5, 7);
  assert.deepEqual(toggleFindings(toggle).map(({ check }) => check), ['toggle-centre']);
  /* Полпикселя — ещё центр, больше — уже нет */
  toggle.states[0].glyph = rect(1374.25, 611, 3.5, 7);
  assert.deepEqual(toggleFindings(toggle), []);
  toggle.states[0].glyph = rect(1374.4, 611, 3.5, 7);
  assert.deepEqual(toggleFindings(toggle).map(({ check }) => check), ['toggle-centre']);

  const moved = cleanToggle();
  moved.states[1].knob = rect(1297, 600, 29, 29);
  moved.states[1].glyph = rect(1309.75, 611, 3.5, 7);
  assert.deepEqual(toggleFindings(moved).map(({ check }) => check), ['toggle-jump']);

  const crossed = cleanToggle();
  crossed.states[0].divider = rect(1375, 600, 0.5, 400);
  const [finding] = toggleFindings(crossed);
  assert.equal(finding.check, 'toggle-divider');
  assert.match(finding.detail, /развёрнута/);
  assert.deepEqual(toggleFindings({ ...crossed, states: crossed.states.map((state) => ({ ...state, divider: null })) }), [], 'нет линии — нечего пересекать');
});

test('B-18 без кнопок боковых колонок страница с содержимым — missing, а не чистый отчёт', () => {
  assert.deepEqual(checks(cleanPage({ toggles: [] })), ['missing', 'missing'], 'по находке на каждую пропавшую кнопку');
  const [lost] = findings(cleanPage({ toggles: [cleanToggle('rail-main')] }));
  assert.equal(lost.check, 'missing', 'пропажа одной кнопки не прячется за другой');
  assert.match(lost.detail, /лента отзывов/);
  assert.deepEqual(checks(cleanPage({ toggles: [] }), { expectContent: false }), []);
});

/* B-19: запись действия без мигания — без находок; каждый вид мигания — своя находка */
const quiet = { name: 'calendar-event', skeleton: [], dimmed: [], minOpacity: 1, recreated: [], shift: 0, boardShift: 0 };

test('B-19 действие без скелета, приглушения, пересоздания и сдвига — без находок', () => {
  assert.deepEqual(updateFindings(quiet), []);
  assert.deepEqual(updateFindings({ ...quiet, shift: 2 }), [], 'округление раскладки — не сдвиг');
  assert.deepEqual(updateFindings({ ...quiet, shift: null }), [], 'нажатый контрол исчез — сдвиг не меряется');
});

test('B-19 каждый вид мигания — своя находка', () => {
  const checks = (record) => updateFindings({ ...quiet, ...record }).map(({ check, block }) => `${check}:${block}`);
  assert.deepEqual(checks({ skeleton: ['Календарь событий'] }), ['update-skeleton:Календарь событий']);
  assert.deepEqual(checks({ dimmed: ['Главный вывод'], minOpacity: 0.5 }), ['update-dim:Главный вывод']);
  assert.deepEqual(checks({ recreated: ['VOC СБ'] }), ['update-recreated:VOC СБ']);
  assert.deepEqual(checks({ shift: 132 }), ['update-scroll:calendar-event']);
  /* Состояние до правки: на странице ролей строка действий пустела и панель поднималась на 8 px */
  assert.deepEqual(checks({ boardShift: 8 }), ['board-shift:calendar-event']);
  assert.deepEqual(checks({ boardShift: 0.4 }), [], 'округление раскладки — не сдвиг');
  assert.deepEqual(checks({ boardShift: null }), ['missing:calendar-event'], 'без панели сдвиг не меряется — не чистый отчёт');
  assert.deepEqual(checks({ missing: '.insight-row' }), ['missing:calendar-event'], 'пропавший контрол не даёт чистый отчёт');
});

test('B-19 набор действий: уникальные имена, у каждого шаг и список сохраняемых карточек', () => {
  assert.equal(new Set(INTERACTIONS.map(({ name }) => name)).size, INTERACTIONS.length);
  for (const { name, steps, keeps } of INTERACTIONS) {
    assert.ok(steps.length && steps.every((step) => step.click || step.select || (step.drag && Number.isFinite(step.dx))), name);
    assert.ok(Array.isArray(keeps) && keeps.every((card) => card.startsWith('card--')), name);
  }
});

test('nav-reflow: текст меню одной формы на всех кадрах проходит, перенос по ходу перехода и запись без перехода ловятся', () => {
  const frame = (navWidth, lines, width) => ({ navWidth, texts: [{ key: '0:side-nav__label', lines, width }, { key: '1:side-nav__label', hidden: true }] });
  const steady = { phase: 'open', frames: [frame(64, 1, 99), frame(120, 1, 99), frame(200, 1, 99), frame(232, 1, 99)] };
  assert.deepEqual(navReflowFindings(steady), []);
  /* Состояние до правки: подпись «Обратная связь» в узкой колонке шла в две строки и собиралась в одну к концу */
  const reflow = { phase: 'open', frames: [frame(64, 2, 65), frame(120, 2, 65), frame(200, 1, 106), frame(232, 1, 106)] };
  assert.deepEqual(navReflowFindings(reflow).map(({ check }) => check), ['nav-reflow']);
  const still = { phase: 'close', frames: [frame(64, 1, 99), frame(64, 1, 99)] };
  assert.deepEqual(navReflowFindings(still).map(({ check }) => check), ['missing']);
});

test('nav-shift: меню на месте проходит, сдвиг больше полпикселя и запись без укорочения ловятся', () => {
  assert.deepEqual(navShiftFindings({ shrink: 313, tops: [40, 40, 39.7, 40] }), []);
  /* Состояние до правки: липкое меню уезжало вверх на всё укорочение страницы */
  assert.deepEqual(navShiftFindings({ shrink: 313, tops: [40, -273.3, -273.3] }).map(({ check }) => check), ['nav-shift']);
  assert.deepEqual(navShiftFindings({ shrink: 0, tops: [40, 40] }).map(({ check }) => check), ['missing']);
});
