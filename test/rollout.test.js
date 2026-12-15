/** Страница «Сравнение выборок»: разбор списка пинов, группы, надёжность разницы, форма и состояния — docs/blocks-rollout.md. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const storage = new Map();
globalThis.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) };

const { csvRows, parsePinText, pinKey, pinsFromRows, sheetRows } = await import('../site/js/core/pin-list.js');
const { compareCategories, compareGroups, compareMarks, compareProblems, compareVersions, compareVoc, gapScale, matchPins, periodBefore, rolloutMark, rolloutSeries, splitByPins, vocVerdict } = await import('../site/js/core/rollout.js');
const { readPinFile } = await import('../site/js/io/pin-file.js');
const { currentRollout, listRollouts, removeRollout, saveRollout } = await import('../site/js/state/rollouts.js');
const { readState, toSearch } = await import('../site/js/state/url-state.js');
const { createBlock } = await import('../site/js/shell/block.js');
const { renderRollout, renderRolloutCompare, renderRolloutCuts, renderRolloutDynamics } = await import('../site/js/blocks/rollout.js');
const { gapNode } = await import('../site/js/blocks/rollout-charts.js');

/* `marks` — оценки клиентов с пинами start, start + 1, …; пин хранится с ведущими нулями, как в выгрузке */
function group(marks, start, overrides = {}) {
  const items = {};
  const rows = marks.map((mark, index) => {
    const row = rating({ mark, ...overrides });
    items[row.voc_ccode] = [String(start + index).padStart(10, '0'), `X${start + index}`];
    return row;
  });
  return { rows, items };
}
const listOf = (start, count) => Array.from({ length: count }, (_, index) => String(start + index));
const join = (...groups) => ({ rows: groups.flatMap(({ rows }) => rows), data: { items: Object.assign({}, ...groups.map(({ items }) => items)) } });

test('pinKey: нули и хвост «.0» не мешают сверке; научная запись Excel, слово и пустое — не пины', () => {
  assert.equal(pinKey('0004567'), '4567');
  assert.equal(pinKey(' 4567.0 '), '4567');
  assert.equal(pinKey('ТЕСТ-U-0000123'), 'тест-u-0000123');
  for (const value of ['1,23E+11', '1E11', 'Иванов', '', null, '45.67']) assert.equal(pinKey(value), null, String(value));
});

test('вставленный текст: любые разделители, повторы и мусор посчитаны, заголовок пропущен', () => {
  assert.deepEqual(parsePinText('ПИН\n001, 2;3\t4\n1 слово'), { pins: ['1', '2', '3', '4'], rejected: 1, duplicates: 1 });
});

test('вставка из Excel: научная запись — отказ, разряды и «,0» собраны в один пин', () => {
  assert.deepEqual(parsePinText('1,23457E+11\n9,87654E+11'), { pins: [], rejected: 2, duplicates: 0 });
  assert.deepEqual(parsePinText('123\u00a0456\u202f789\n4567,0').pins, ['123456789', '4567']);
  assert.deepEqual(parsePinText('10,20,30').pins, ['10', '20', '30'], 'positive control: запятая между пинами — разделитель');
});

test('таблица файла: колонка по заголовку; несколько колонок без заголовка — отказ, а не догадка', () => {
  assert.deepEqual(pinsFromRows(csvRows('\uFEFF№;U-pin;Имя\r\n1;0010;"ООО ""А;Б"""\r\n2;0011;В')).pins, ['10', '11']);
  assert.deepEqual(pinsFromRows(csvRows('sep=,\nОтчёт за май\nКлиент,Пины\rА,0010\rБ,0011')).pins, ['10', '11'], 'sep=, название над заголовками, концы строк CR');
  assert.equal(pinsFromRows(csvRows('1;0010\n2;0011')), null);
  assert.deepEqual(pinsFromRows(csvRows('Клиенты\n0010\n0011')).pins, ['10', '11'], 'одна колонка с чужим заголовком');
  assert.deepEqual(pinsFromRows(csvRows('0010\n0011')).pins, ['10', '11'], 'одна колонка без заголовка: первый пин не теряется');
});

function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const title = Buffer.from(name);
    const body = deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(title.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt16LE(title.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, title, body);
    central.push(entry, title);
    offset += 30 + title.length + body.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}

test('xlsx: первая вкладка книги, общие строки, пустые ячейки и длинное целое', async () => {
  const sheet = '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>'
    + '<row r="2"><c r="A2" s="1"/><c r="C2"><v>1.23456789012E11</v></c></row><row r="3"><c r="C3" t="inlineStr"><is><t>0042</t></is></c></row></sheetData></worksheet>';
  assert.deepEqual(sheetRows(sheet, '<sst><si><t>Дата</t></si><si><r><t>U-</t></r><r><t>pin</t></r></si></sst>')[0], ['Дата', '', 'U-pin']);
  assert.deepEqual(sheetRows('<row r="1"/><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="n"><v>1.2E3</v></c></row>', '<sst><si/><si><t>77</t></si></sst>'), [[], ['77', '1200']], 'пустые строки не сдвигают индексы');
  const book = zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Служебный" sheetId="3" state="hidden" r:id="rId1"/><sheet name="Пины" sheetId="2" r:id="rId7"/><sheet name="Лист" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId7" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>Дата</t></si><si><t>U-pin</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet/>',
    'xl/worksheets/sheet2.xml': sheet,
  });
  assert.deepEqual((await readPinFile(new File([book], 'пины.xlsx'))).pins, ['123456789012', '42']);
});

test('файл: CSV в windows-1251 читается; битые xls и xlsx, веб-страница и таблица без колонки пинов — понятный отказ', async () => {
  const cp1251 = Buffer.concat([Buffer.from([0xcf, 0xc8, 0xcd]), Buffer.from('\n0010\n')]);
  assert.deepEqual((await readPinFile(new File([cp1251], 'a.csv'))).pins, ['10']);
  assert.deepEqual((await readPinFile(new File([Buffer.from('\uFEFFПИН\r\n0010\r\n', 'utf16le')], 'a.txt'))).pins, ['10'], '«Текст Юникод» Excel');
  assert.deepEqual((await readPinFile(new File(['0010, 0011 0012'], 'a.txt'))).pins, ['10', '11', '12']);
  assert.deepEqual((await readPinFile(new File(['U-pin\n0010'], 'a.xls'))).pins, ['10'], 'CSV, сохранённый с расширением .xls');
  await assert.rejects(readPinFile(new File(['<html><td>10</td>'], 'a.xls')), /не прочитался/);
  await assert.rejects(readPinFile(new File([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0])], 'a.xls')), /не прочитался/);
  await assert.rejects(readPinFile(new File(['не архив'], 'a.xlsx')), /не прочитался/);
  await assert.rejects(readPinFile(new File(['1;2\n3;4'], 'a.csv')), /несколько колонок/);
  await assert.rejects(readPinFile(new File([''], 'a.csv')), /нет пинов/);
});

test('группы: пин в списке, другой пин, без пина; U-pin или X-pin — по числу совпадений', () => {
  const { rows, data } = join(group([5, 4], 1), group([3], 100));
  const orphan = rating({ mark: 1 });
  const split = splitByPins([...rows, orphan], ['1', '2'], data, 0);
  assert.deepEqual([split.inside.rows.length, split.outside.rows.length, split.unknown], [2, 1, 1], 'оценка без пина — не «вне раскатки»');
  assert.deepEqual(matchPins(['1', '2', '999'], data), { kind: 0, matched: 2, total: 3 });
  assert.deepEqual(matchPins(['x1', 'x100'], data), { kind: 1, matched: 2, total: 2 });
  const result = compareGroups(split);
  assert.equal(result.inside.voc, 4.5);
  assert.equal(result.outside.voc, 3);
  assert.equal(result.delta.voc, 1.5);
});

test('дата раскатки: до неё все клиенты — вне раскатки, с неё — только те, кого нет в списке', () => {
  const early = group([3, 5], 1, { appeal_date: '2026-05-09' });
  const first = group([4], 1, { appeal_date: '2026-05-10' });
  const others = group([5], 100, { appeal_date: '2026-05-11' });
  const { rows, data } = join(early, first, others);
  const [unknownBefore, unknownAfter] = ['2026-05-01', '2026-05-12'].map((day) => rating({ mark: 5, appeal_date: day }));
  const split = splitByPins([...rows, unknownBefore, unknownAfter], ['1', '2'], data, 0, '2026-05-10');
  assert.deepEqual(split.inside.rows, first.rows, 'день раскатки уже в ней');
  assert.deepEqual(split.outside.rows, [...early.rows, ...others.rows, unknownBefore], 'до даты — и клиенты списка, и оценки без пина');
  assert.equal(split.unknown, 1);
  assert.equal(compareGroups(split).outside.clients, 4);
  const period = { from: '2026-05-01', to: '2026-05-14' };
  const { points } = rolloutSeries(split, period);
  assert.ok(points.slice(0, 9).every(({ inside, delta }) => inside.voc === null && delta === null), 'линия раскатки начинается с её даты');
  assert.equal(rolloutMark(points, '2026-05-10'), 8.5);
  assert.equal(rolloutMark(points, '2026-04-30'), null);
  assert.deepEqual(periodBefore('2026-05-10', period), { from: '2026-05-05', to: '2026-05-09' });
  assert.deepEqual(periodBefore('2026-04-01', period), { from: '2026-03-18', to: '2026-03-31' });
  assert.equal(periodBefore('2026-05-15', period), null);
});

test('надёжность: явная разница, шум, мало клиентов; повторы одного клиента выборку не увеличивают', () => {
  const mixed = (share, count) => Array.from({ length: count }, (_, index) => (index % 10 < share ? 5 : 1));
  const verdict = (inside, outside) => {
    const { rows, data } = join(group(inside, 1), group(outside, 10000));
    return compareGroups(splitByPins(rows, listOf(1, inside.length), data, 0)).verdict;
  };
  assert.equal(verdict(mixed(9, 200), mixed(5, 200)), 'differs');
  assert.equal(verdict(mixed(6, 60), mixed(5, 60)), 'same');
  assert.equal(verdict(mixed(9, 20), mixed(1, 200)), 'few');
  const high = Array.from({ length: 1500 }, (_, index) => (index % 100 < 95 ? 5 : 2));
  assert.equal(verdict(Array(30).fill(5), high), 'same', 'тридцать пятёрок при VOC 4,85 вокруг — не эффект');
  const repeated = group(mixed(9, 200), 1);
  Object.keys(repeated.items).forEach((code, index) => { repeated.items[code] = [String((index % 10) + 1), null]; });
  const { rows, data } = join(repeated, group(mixed(5, 200), 10000));
  assert.equal(compareGroups(splitByPins(rows, listOf(1, 10), data, 0)).verdict, 'few', '200 оценок десяти клиентов — мало');
});

test('надёжность: без эффекта ложных «differs» около 5 %, и с повторными оценками клиента', () => {
  let seed = 11;
  const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const draw = () => (random() < 0.95 ? 5 : random() < 0.4 ? 1 : 3);
  const sample = (count, times) => {
    const rows = [];
    const keys = [];
    for (let client = 0; client < count; client += 1) {
      const own = draw();
      for (let index = 0; index < times; index += 1) {
        rows.push({ mark: random() < 0.6 ? own : draw() });
        keys.push(client);
      }
    }
    return { rows, keys };
  };
  for (const [clients, repeats] of [[40, 1], [40, 4], [200, 4]]) {
    const wrong = Array.from({ length: 400 }, () => vocVerdict(sample(clients, repeats), sample(600, 2))).filter((verdict) => verdict === 'differs').length;
    assert.ok(wrong / 400 < 0.1, `${clients} клиентов по ${repeats}: ложных ${wrong} из 400`);
  }
});

test('разница — между показанными числами: у одинаковых VOC она ноль', () => {
  const { rows, data } = join(group([...Array(199).fill(5), 4], 1), group([...Array(249).fill(5), 4], 10000));
  const result = compareGroups(splitByPins(rows, listOf(1, 200), data, 0));
  assert.notEqual(result.inside.voc, result.outside.voc, 'positive control: точные VOC разные');
  assert.equal(result.delta.voc, 0);
});

test('проблемы — доля от оценок группы, триггеры — VOC; проблема только вне раскатки видна', () => {
  const inside = group([2, 5, 5, 5], 1, { problem: null });
  inside.rows[0].problem = 'Пропали реквизиты';
  const outside = group([2, 2], 100, { operations: ['Выписка'] });
  outside.rows[0].problem = 'Пропали реквизиты';
  outside.rows[1].problem = 'Долго грузится';
  const { rows, data } = join(inside, outside);
  const split = splitByPins(rows, listOf(1, 4), data, 0);
  assert.deepEqual(compareProblems(split, null).map(({ name, inside: left, outside: right, delta }) => [name, left.value, right.value, delta]),
    [['Пропали реквизиты', 25, 50, -25], ['Долго грузится', 0, 50, -50]]);
  const [trigger, ...rest] = compareVoc(split, null, 'trigger');
  assert.deepEqual([trigger.name, trigger.inside.value, trigger.outside.value, trigger.delta, rest.length], ['Отправка платежа', 4.25, null, null, 0]);
  const series = rolloutSeries(split, { from: '2026-05-01', to: '2026-05-31' });
  assert.equal(series.scale, 'week');
  assert.equal(series.points.reduce((sum, point) => sum + point.inside.count + point.outside.count, 0), rows.length);
});

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

test('«Динамика VOC»: шаг на выбор, без шага с одной точкой; выбор помнится для периода', () => {
  const { rows, data } = join(group(Array(40).fill(5), 1), group(Array(40).fill(4), 1000));
  const { id } = saveRollout({ name: 'Шаг', date: '2026-05-01', pins: listOf(1, 40) });
  const block = createBlock({ id: 'rollout-dynamics', title: 'VOC' });
  const context = { period: { from: '2026-05-01', to: '2026-05-31' }, pins: { status: 'ready', data }, reference: null, slice: rows, state: { rollout: id },
    select: () => ({ rows: [] }) };
  renderRolloutDynamics(block, context);
  const tabs = () => block.element.querySelectorAll('.segmented__tab');
  const chosen = () => tabs().filter((tab) => tab.getAttribute('aria-checked') === 'true' || tab.getAttribute('aria-pressed') === 'true' || tab.getAttribute('aria-selected') === 'true').map((tab) => tab.textContent);
  assert.match(textOf(block.element), /Динамика VOC/);
  assert.deepEqual(tabs().map((tab) => tab.textContent), ['Дни', 'Недели'], 'месяц в майском периоде один — шага «Месяцы» нет');
  assert.deepEqual(chosen(), ['Недели']);
  tabs()[0].click();
  assert.deepEqual(chosen(), ['Дни']);
  renderRolloutDynamics(block, context);
  assert.deepEqual(chosen(), ['Дни'], 'перерисовка того же периода шаг не сбрасывает');
  renderRolloutDynamics(block, { ...context, period: { from: '2026-04-01', to: '2026-05-31' } });
  assert.deepEqual(chosen(), ['Недели'], 'новый период — снова автоматический шаг');
  assert.equal(rolloutSeries(splitByPins(rows, listOf(1, 40), data, 0), context.period, 'day').points.length, 31);
  removeRollout(id);
});

test('списки: новая версия — новый id на том же месте; пинов и названия нет в ссылке', () => {
  storage.clear();
  const first = saveRollout({ name: ' Дела ', pins: ['1'] });
  const second = saveRollout({ name: 'Лента', pins: ['2'] });
  const edited = saveRollout({ name: 'Дела в работе', pins: ['777'] }, first.id);
  assert.deepEqual(listRollouts().map(({ name }) => name), ['Дела в работе', 'Лента']);
  assert.notEqual(edited.id, first.id);
  assert.equal(currentRollout(first.id).id, edited.id, 'закладка на прежнюю версию открывает текущую');
  const other = JSON.parse(storage.get('voc.rollouts'));
  storage.set('voc.rollouts', JSON.stringify([{ id: '00000000', name: 'Из другого окна', pins: ['5'] }, ...other]));
  removeRollout('нет такой');
  assert.equal(listRollouts()[0].name, 'Из другого окна', 'запись не затирает список второго окна');
  removeRollout('00000000');
  assert.equal(currentRollout(undefined).id, second.id, 'без id — последняя');
  assert.equal(currentRollout('deadbeef'), null, 'чужая ссылка');
  const search = toSearch({ page: 'rollout', rollout: edited.id, filters: {}, local: {} });
  assert.equal(readState(search).rollout, edited.id);
  assert.doesNotMatch(decodeURIComponent(search), /777|Дела/);
  assert.equal(readState('?page=rollout&rollout=<script>').rollout, undefined);
  globalThis.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.equal(saveRollout({ name: 'Большая', pins: ['3'] }).stored, false, 'нет места — список живёт до закрытия');
  globalThis.localStorage.setItem = (key, value) => storage.set(key, String(value));
  for (const { id } of listRollouts()) removeRollout(id);
  assert.deepEqual(JSON.parse(storage.get('voc.rollouts')), []);
});

const textOf = (node) => node.textContent.replace(/\s+/g, ' ');
function page(context) {
  const blocks = ['rollout', 'rollout-compare', 'rollout-cuts'].map((id) => createBlock({ id, title: id }));
  [renderRollout, renderRolloutCompare, renderRolloutCuts].forEach((render, index) => render(blocks[index], context));
  return blocks.map(({ element }) => element);
}

test('страница: форма → сохранение → сравнение; пустые состояния называют причину', () => {
  let state = { page: 'rollout', filters: {}, local: {} };
  const { rows, data } = join(group([5, 5, 3], 1), group([4, 4], 100));
  const context = (extra = {}) => ({
    state, slice: rows, period: { from: '2026-05-01', to: '2026-05-31' }, reference: null, label: (_, code) => code,
    pins: { status: 'ready', data }, requestPins() {}, setState: (next) => { state = next; }, select: () => ({ rows: [] }), ...extra,
  });
  let [main, compare, cuts] = page(context());
  const [name, date, area] = main.querySelectorAll('.rollout-form__input');
  const form = main.querySelector('.rollout-form');
  const submit = () => form.listeners.submit[0]({ preventDefault() {} });
  assert.ok(compare.hidden && cuts.hidden, 'сравнивать нечего');
  name.focus ??= () => {};
  date.focus ??= () => {};
  area.focus ??= () => {};
  submit();
  assert.match(textOf(form), /Назовите раскатку/);
  name.value = 'Лента';
  submit();
  assert.match(textOf(form), /Укажите дату раскатки/);
  date.value = '2026-05-01';
  submit();
  assert.match(textOf(form), /Вставьте пины/);
  area.value = '0001\n2\n3\n55';
  submit();
  assert.match(state.rollout, /^[\da-f]{8}$/);

  [main, compare, cuts] = page(context());
  assert.equal(main.querySelector('.rollout__name').textContent, 'Лента');
  assert.doesNotMatch(main.querySelector('.card__title').textContent, /Лента/, 'заголовок уходит в отзыв приложения');
  assert.match(textOf(main), /Раскатка с 01\.05\.26 · в списке 4 пина · ставили оценки за всё время — 3 · сверяем по U-pin/);
  assert.match(textOf(compare), /Судить о разнице рано/);
  assert.match(textOf(compare), /4,33/);
  assert.match(textOf(cuts), /Нет данных за период/, 'жалоб с проблемой нет');
  assert.ok(!compare.hidden && !cuts.hidden);

  [main, compare] = page(context({ pins: { status: 'ready', data: null } }));
  assert.match(textOf(main), /В данных нет пинов/);
  assert.ok(compare.hidden);
  [, compare, cuts] = page(context({ slice: [] }));
  assert.match(textOf(compare), /За период нет оценок клиентов раскатки/);
  assert.ok(cuts.hidden);
  [, compare, cuts] = page(context({ period: { from: '2026-04-01', to: '2026-04-30' }, slice: [] }));
  assert.match(textOf(compare), /Раскатка началась 01\.05\.26 — позже выбранного периода/);
  assert.ok(cuts.hidden);
  state = { ...state, rollout: 'deadbeef' };
  [main, compare] = page(context());
  assert.match(textOf(main), /Списка из этой ссылки на этом компьютере нет/);
  assert.ok(compare.hidden);
});

test('форма: пришли пины — ввод на месте; отменённая форма не отдаёт файл другому списку', async () => {
  storage.clear();
  const { rows, data } = join(group([5], 1), group([4], 100));
  saveRollout({ name: 'Старая', pins: ['1'] });
  const context = (pins) => ({ state: { filters: {}, local: {} }, slice: rows, pins, requestPins() {}, setState() {} });
  const block = createBlock({ id: 'rollout', title: 'Сравнение выборок' });
  globalThis.document.body.append(block.element);
  renderRollout(block, context({ status: 'loading', data: null }));
  const click = (action) => block.element.querySelector(`[data-action="${action}"]`).dispatch('click');
  const load = (text) => {
    const input = block.element.querySelector('.rollout-form__actions').querySelector('.visually-hidden');
    input.files = [new File([text], 'a.csv')];
    return input.listeners.change[0]();
  };
  click('rollout-new');
  const form = block.element.querySelector('.rollout-form');
  const reading = load('0077\n0088');
  assert.equal(block.element.querySelector('[data-action="rollout-save"]').disabled, true, 'пока файл читается, сохранить нельзя');
  renderRollout(block, context({ status: 'ready', data }));
  assert.equal(block.element.querySelector('.rollout-form'), form, 'узел формы тот же');
  await reading;
  assert.equal(form.querySelectorAll('.rollout-form__input')[2].value, '77\n88');
  const late = load('0099');
  click('rollout-cancel');
  click('rollout-new');
  await late;
  assert.equal(block.element.querySelectorAll('.rollout-form__input')[2].value, '', 'новый список пуст');
  click('rollout-cancel');
});

test('строки сравнения: цвет только у неслучайной разницы; продукт — через справочник канала', () => {
  const marks = (share, count) => Array.from({ length: count }, (_, index) => (index % 10 < share ? 5 : 1));
  const reference = { operations: { АБМ: { Выписка: { product: 'Выписка' }, Платёж: { product: 'Платежи' } } } };
  const { rows, data } = join(
    group(marks(9, 100), 1, { operations: ['Выписка'] }), group(marks(7, 100), 1, { operations: ['Платёж'] }),
    group(marks(5, 300), 5000, { operations: ['Выписка'] }), group(marks(7, 300), 5000, { operations: ['Платёж'] }),
  );
  const split = splitByPins(rows, listOf(1, 100), data, 0);
  assert.deepEqual(compareVoc(split, reference, 'product').map(({ name, verdict }) => [name, verdict]), [['Выписка', 'differs'], ['Платежи', 'same']]);
  const scale = gapScale(compareVoc(split, reference, 'product'), { min: 1, max: 5, span: 0.2 });
  assert.ok(scale.min >= 1 && scale.max <= 5 && scale.at(scale.min) === 0 && scale.at(scale.max) === 100);
  const marksRows = compareMarks(split);
  assert.deepEqual(marksRows.map(({ score }) => score), [5, 4, 3, 2, 1]);
  assert.equal(marksRows[0].inside.share, 80);
});

test('ось графика двух групп на «Месяцах»: буквами, год — только через границу года', async () => {
  const { drawCompare } = await import('../site/js/components/compare-lines.js');
  const axis = (...months) => {
    const stage = document.createElement('div');
    const points = months.map((month) => ({ from: `${month}-01`, to: `${month}-28`, inside: { voc: 4.5, count: 10 }, outside: { voc: 4.4, count: 20 }, delta: 0.1 }));
    drawCompare(stage, document.createElement('div'), { points, scale: 'month', coloured: null, names: { inside: 'В раскатке', outside: 'Вне раскатки' }, label: 'VOC' }, { width: 600, height: 300 });
    const texts = stage.querySelectorAll('[text-anchor]').map((node) => node.textContent);
    return texts.filter((text) => /[а-я]{3}/.test(text));
  };
  assert.deepEqual(axis('2026-04', '2026-05'), ['апр', 'май']);
  assert.deepEqual(axis('2025-12', '2026-01'), ['дек 25', 'янв 26']);
});

test('график двух групп: линии, просвет и подсказка шага; пустой шаг линию рвёт, а не роняет в ноль', async () => {
  const { drawCompare } = await import('../site/js/components/compare-lines.js');
  const stage = document.createElement('div');
  const tooltip = document.createElement('div');
  const point = (from, inside, outside) => ({ from, to: from, inside: { voc: inside, count: inside ? 10 : 0 }, outside: { voc: outside, count: 20 }, delta: inside && inside - outside });
  const points = [point('2026-05-01', 4.5, 4.4), point('2026-05-02', null, 4.4), point('2026-05-03', 4.6, 4.5), point('2026-05-04', 4.3, 4.5)];
  const draw = (coloured) => drawCompare(stage, tooltip, { points, scale: 'day', coloured, names: { inside: 'В раскатке', outside: 'Вне раскатки' }, label: 'VOC' }, { width: 600, height: 300 });
  draw(null);
  assert.equal(stage.querySelectorAll('.compare-lines__gap').filter((node) => node.getAttribute('class').includes('neutral')).length, 2);
  draw('positive');
  assert.equal(stage.querySelectorAll('.compare-lines__gap').filter((node) => node.getAttribute('class').includes('neutral')).length, 1, 'просвет против вывода — серый');
  assert.equal(stage.querySelectorAll('.compare-lines__point').length, 7, 'у шага без оценок точки нет');
  const hits = stage.querySelectorAll('.compare-lines__hit');
  assert.equal(hits.length, 4);
  assert.match(hits[1].getAttribute('aria-label'), /В раскатке: нет оценок/);
});

test('строки: одна жалоба в маленькой раскатке — «мало данных», а не эффект; настоящая разница видна', () => {
  const problem = (count, complaints, start) => {
    const part = group(Array(count).fill(5), start);
    part.rows.slice(0, complaints).forEach((row) => Object.assign(row, { mark: 2, problem: 'Пропали реквизиты' }));
    return part;
  };
  const verdict = (inside, outside) => {
    const { rows, data } = join(problem(...inside, 1), problem(...outside, 100000));
    return compareProblems(splitByPins(rows, listOf(1, inside[0]), data, 0), null)[0].verdict;
  };
  assert.equal(verdict([40, 1], [10000, 15]), 'few');
  assert.equal(verdict([400, 40], [4000, 120]), 'differs');
  assert.equal(verdict([400, 13], [4000, 120]), 'same');
});

test('шкала полосок: разница в сотую не растягивается, у края шкалы размах сохраняется', () => {
  const row = (inside, outside) => ({ inside: { value: inside }, outside: { value: outside } });
  const limits = { min: 1, max: 5, span: 0.2 };
  const near = gapScale([row(4.9, 4.91)], limits);
  assert.ok(Math.abs(near.at(4.91) - near.at(4.9)) < 6);
  const edge = gapScale([row(5, 5)], limits);
  assert.ok(edge.max === 5 && Math.abs(edge.max - edge.min - 0.2) < 1e-9 && edge.at(5) <= 100);
});

test('категории негатива — доля от всех оценок группы; отказ говорить, пустая категория ДКО и оценка 5 жалобой не считаются', () => {
  const REFUSED = 'Клиент отказался говорить';
  const inside = group([2, 2, 2, 5], 1);
  Object.assign(inside.rows[0], { category: 'Исходная', dko_category: 'Тарифы' });
  Object.assign(inside.rows[1], { category: 'Исходная', dko_category: null });
  Object.assign(inside.rows[2], { category: 'Исходная', dko_category: REFUSED });
  const outside = group([2, 2, 2, 5, 5], 100);
  Object.assign(outside.rows[0], { dko_category: 'Тарифы' });
  Object.assign(outside.rows[1], { dko_category: 'Сервис' });
  Object.assign(outside.rows[2], { category: REFUSED });
  Object.assign(outside.rows[3], { dko_category: 'Тарифы' });
  const { rows, data } = join(inside, outside);
  const compare = () => compareCategories(splitByPins(rows, listOf(1, 4), data, 0), null).map(({ name, inside: left, outside: right, delta }) => [name, left.count, left.value, right.count, right.value, delta]);
  assert.deepEqual(compare(), [['Тарифы', 1, 25, 1, 20, 5], ['Сервис', 0, 0, 1, 20, -20]]);
  delete inside.rows[1].dko_category;
  assert.deepEqual(compare().map(([name]) => name), ['Тарифы', 'Исходная', 'Сервис'], 'positive control: без поля ДКО берётся исходная категория');
});

test('«Где разница»: разрезы продуктов, триггеров, проблем и категорий; выбранные категории видны таблицей', () => {
  const inside = group([2, 5], 1, { dko_category: null });
  inside.rows[0].dko_category = 'Тарифы';
  const { rows, data } = join(inside, group([2, 5], 100, { dko_category: null }));
  const { id } = saveRollout({ name: 'Разрез', date: '2026-04-01', pins: listOf(1, 2) });
  const block = createBlock({ id: 'rollout-cuts', title: 'Где разница' });
  renderRolloutCuts(block, {
    period: { from: '2026-05-01', to: '2026-05-31' }, pins: { status: 'ready', data }, reference: null, slice: rows, state: { rollout: id },
    select: () => ({ rows: [] }), label: (_, name) => name,
  });
  const tabs = () => block.element.querySelectorAll('.segmented__tab');
  assert.deepEqual(tabs().map((tab) => tab.textContent), ['Продукты', 'Триггеры', 'Проблемы', 'Категории негатива']);
  assert.deepEqual([...block.element.querySelectorAll('.legend-item__dot'), ...block.element.querySelectorAll('.legend-item__ring')].map((mark) => mark.getAttribute('class')),
    ['legend-item__dot tone--quiet', 'legend-item__ring tone--quiet'], 'ключ — те же формы, что у точек');
  tabs()[3].click();
  assert.match(textOf(block.element), /Категория негатива.*Тарифы.*50/);
  tabs()[0].click();
  removeRollout(id);
});

test('полоска строки: точки групп, ореол и тон от точки только у неслучайной разницы, близкие точки, нет значения — нет полоски', () => {
  const scale = gapScale([{ inside: { value: 4 }, outside: { value: 5 } }], { min: 1, max: 5, span: 0.2 });
  const draw = (inside, outside, tone = null) => gapNode({ inside: { value: inside }, outside: { value: outside } }, scale, tone);
  const points = (node) => node.querySelectorAll('.glass-bar-point').map((point) => point.getAttribute('class').match(/(?:ring|halo|tone--\w+)/g).join(' '));
  assert.deepEqual(points(draw(4, 5)), ['ring tone--quiet', 'tone--quiet']);
  assert.deepEqual(points(draw(5, 4, 'positive')), ['ring tone--quiet', 'halo tone--positive']);
  assert.deepEqual(points(draw(4, 5, 'negative')), ['ring tone--quiet', 'halo tone--negative']);
  const near = (node) => node.classList.contains('rollout-gap--near');
  assert.deepEqual([near(draw(4.5, 4.5)), near(draw(4.5, 4.51)), near(draw(4.5, 4.6)), near(draw(4.5, 4.515)), near(draw(4.5, 4.515, 'positive'))], [true, true, false, false, true]);
  const place = (node, name) => Number.parseFloat(node.style.getPropertyValue(name));
  for (const [left, right] of [[4, 5], [5, 4]]) {
    const node = draw(left, right);
    const bar = node.querySelector('.glass-bar');
    assert.deepEqual([place(bar, '--rollout-from'), place(bar, '--rollout-to')], [scale.at(4), scale.at(5)]);
    assert.deepEqual(['inside', 'outside'].map((key) => place(node.querySelector(`.rollout-gap__point--${key}`), '--rollout-at')), [scale.at(left), scale.at(right)]);
  }
  const tint = (node) => node.querySelector('.rollout-gap__tint')?.getAttribute('class').match(/--(start|end) tone--\w+/)[0] ?? null;
  assert.deepEqual([tint(draw(4, 5)), tint(draw(4, 5, 'negative')), tint(draw(5, 4, 'positive'))], [null, '--start tone--negative', '--end tone--positive']);
  for (const [node, left] of [[draw(4, null), 'tone--quiet'], [draw(null, 4), 'ring tone--quiet']]) {
    assert.deepEqual(points(node), [left]);
    assert.equal(node.querySelectorAll('.glass-bar').length, 0);
  }
});

test('«Где разница», версии: только в АБМ; платформа — обе, Android или iOS; номера двух ОС не склеиваются', () => {
  const versioned = (marks, start, os, version) => group(marks, start, { channel: 'АБМ', device_os: os, app_version: version });
  const parts = [versioned([5, 5, 4], 1, 'iOS', '12.3'), versioned([5, 4], 10, 'Android', '12.3'), versioned([3], 20, 'Android', '12.4'),
    versioned([5, 5], 1000, 'iOS', '12.3'), versioned([5], 1010, 'iOS', ' ')];
  const { rows, data } = join(...parts);
  const split = splitByPins(rows, [...listOf(1, 3), ...listOf(10, 2), ...listOf(20, 1), ...listOf(1010, 1)], data, 0);
  const named = (list) => list.map(({ name, inside, outside }) => [name, inside.count, outside.count]);
  assert.deepEqual(named(compareVersions(split)), [['iOS 12.3', 3, 2], ['Android 12.3', 2, 0], ['Android 12.4', 1, 0], ['iOS Без версии', 1, 0]], 'оценка без номера не теряется');
  assert.deepEqual(named(compareVersions(split, 'and')), [['12.3', 2, 0], ['12.4', 1, 0]]);
  assert.deepEqual(named(compareVersions(split, 'ios')), [['12.3', 3, 2], ['Без версии', 1, 0]]);

  const { id } = saveRollout({ name: 'Версии', date: '2026-04-01', pins: [...listOf(1, 3), ...listOf(10, 2), ...listOf(20, 1), ...listOf(1010, 1)] });
  const block = createBlock({ id: 'rollout-cuts', title: 'Где разница' });
  const context = (channel) => ({
    period: { from: '2026-05-01', to: '2026-05-31' }, pins: { status: 'ready', data }, reference: null, slice: rows, rows, state: { rollout: id, channel },
    select: () => ({ rows: [] }), label: (_, name) => name,
  });
  const tabs = () => block.element.querySelectorAll('.segmented__tab').map((tab) => tab.textContent);
  renderRolloutCuts(block, context('НИБ'));
  assert.ok(!tabs().includes('Версии'), 'не в АБМ версий нет');
  renderRolloutCuts(block, context('АБМ'));
  block.element.querySelectorAll('.segmented__tab').find((tab) => tab.textContent === 'Версии').click();
  const platforms = tabs().slice(-3);
  assert.ok(['Обе', 'Android', 'iOS'].every((name, index) => platforms[index].startsWith(name)), platforms.join(' | '));
  assert.match(textOf(block.element), /Версия.*iOS 12\.3.*Android 12\.3/);
  block.element.querySelectorAll('.segmented__tab').find((tab) => tab.textContent === 'Android').click();
  assert.match(textOf(block.element), /12\.4/);
  assert.doesNotMatch(textOf(block.element), /iOS 12\.3/);
  renderRolloutCuts(block, context('НИБ'));
  assert.ok(!tabs().includes('Обе'), 'ушли из АБМ — переключателя ОС нет');
  assert.match(textOf(block.element), /Продукт/, 'ушли из АБМ — вернулся первый разрез');
  const android = rows.filter((row) => row.device_os === 'Android');
  renderRolloutCuts(block, context('АБМ'));
  block.element.querySelectorAll('.segmented__tab').find((tab) => tab.textContent === 'Версии').click();
  renderRolloutCuts(block, { ...context('АБМ'), slice: android });
  assert.ok(!tabs().some((tab) => tab.startsWith('Обе')), 'одна ОС в срезе — выбирать нечего');
  assert.match(textOf(block.element), /12\.4/);
  assert.doesNotMatch(textOf(block.element), /Android 12/, 'одна ОС — номера без метки платформы');
  removeRollout(id);
});

test('«Где разница»: рост доли жалоб — красный, снижение — зелёный, случайная разница — серая', () => {
  const names = ['Тарифы', 'Сервис', 'Поиск'];
  const part = (counts, start) => {
    const result = group(Array(200).fill(5), start, { dko_category: null });
    let index = 0;
    counts.forEach((count, at) => {
      for (const end = index + count; index < end; index += 1) Object.assign(result.rows[index], { mark: 2, dko_category: names[at] });
    });
    return result;
  };
  const { rows, data } = join(part([80, 10, 21], 1), part([10, 80, 20], 1000));
  const { id } = saveRollout({ name: 'Цвет', date: '2026-04-01', pins: listOf(1, 200) });
  const block = createBlock({ id: 'rollout-cuts', title: 'Где разница' });
  renderRolloutCuts(block, {
    period: { from: '2026-05-01', to: '2026-05-31' }, pins: { status: 'ready', data }, reference: null, slice: rows, state: { rollout: id },
    select: () => ({ rows: [] }), label: (_, name) => name,
  });
  block.element.querySelectorAll('.segmented__tab')[3].click();
  assert.match(textOf(block.element), /Тарифы.*Поиск.*Сервис/);
  const tones = block.element.querySelectorAll('.rollout-gap__point--inside').map((point) => point.getAttribute('class').match(/tone--\w+/)[0]);
  assert.deepEqual(tones, ['tone--negative', 'tone--quiet', 'tone--positive']);
  block.element.querySelectorAll('.segmented__tab')[0].click();
  removeRollout(id);
});

test('«Динамика VOC»: подписи значений не ложатся на линии, точки, подпись раскатки и друг на друга', async () => {
  const { drawCompare } = await import('../site/js/components/compare-lines.js');
  const { chartDomain, curveSamples, plotPoints } = await import('../site/js/core/chart-geometry.js');
  const { formatVoc } = await import('../site/js/core/format.js');
  const draw = (count, voc, event = null) => {
    const stage = document.createElement('div');
    const points = Array.from({ length: count }, (_, index) => {
      const [inside, outside] = voc(index);
      const from = `2026-05-${String(index + 1).padStart(2, '0')}`;
      return { from, to: from, inside: { voc: inside, count: 9 }, outside: { voc: outside, count: 9 }, delta: null };
    });
    drawCompare(stage, document.createElement('div'), { points, scale: 'day', coloured: null, event, names: { inside: 'А', outside: 'Б' }, label: 'VOC' }, { width: 900, height: 300 });
    const labels = stage.querySelectorAll('.compare-lines__value').map((node) => ({ text: node.textContent, key: node.getAttribute('class').includes('inside') ? 'inside' : 'outside', box: node.getBBox() }));
    return { stage, points, labels };
  };
  const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const clean = ({ stage, points, labels }) => {
    const frame = stage.querySelector('.compare-lines__event') ? [stage.querySelector('.compare-lines__event').parentElement.querySelectorAll('.chart-axis-label')[0].getBBox()] : [];
    const domain = chartDomain(points.map(({ inside }) => inside), points.map(({ outside }) => outside));
    const plot = { width: 900 - 56, height: 300 - 48, ...domain };
    const line = ['inside', 'outside'].flatMap((key) => curveSamples(plotPoints(points.map((point) => point[key]), plot), 2)).map((point) => ({ ...point, width: 0, height: 0 }));
    for (const [at, { text, box }] of labels.entries()) {
      for (const other of [...line, ...frame, ...labels.slice(at + 1).map((label) => label.box)]) assert.ok(!hit(box, other), `${text}: ${JSON.stringify([box, other])}`);
    }
  };

  const weeks = draw(5, (index) => [4.72 + index / 20, 4.67 + index / 20]);
  clean(weeks);
  assert.equal(weeks.labels.length, 10, 'мало точек — подписаны все');

  const days = draw(31, (index) => [index < 9 ? null : 4.8 + Math.sin(index) / 8, 4.8 + Math.cos(index * 1.3) / 10], { at: 8.5, text: 'Раскатка 10.05.26' });
  clean(days);
  assert.ok(days.labels.length >= 5 && days.labels.length <= 8, `много точек — только важные: ${days.labels.length}`);
  const own = days.points.map(({ inside }) => inside.voc).filter((voc) => voc !== null);
  const shown = days.labels.filter(({ key }) => key === 'inside').map(({ text }) => text);
  assert.ok(shown.includes(formatVoc(Math.max(...own))) && shown.includes(formatVoc(Math.min(...own))), `минимум и максимум раскатки: ${shown}`);

  const under = draw(8, (index) => [index === 1 ? 4.98 : 4.9, 4.8], { at: 0.5, text: 'Раскатка 01.05.26' });
  clean(under);
  assert.ok(under.labels.some(({ text }) => text === formatVoc(4.98)), 'пик под подписью раскатки подписан рядом с ней');

  const same = draw(4, () => [4.8, 4.8]);
  clean(same);
  assert.ok(same.labels.some(({ key }) => key === 'inside') && same.labels.some(({ key }) => key === 'outside'), 'совпавшие линии: одна подпись сверху, другая снизу');
  assert.equal(weeks.stage.querySelector('.compare-lines__value').parentElement.getAttribute('aria-hidden'), 'true', 'значения уже есть в имени шага');
});

test('график: перерисовка по размеру прячет подсказку и возвращает фокус на тот же шаг', async () => {
  const { drawCompare } = await import('../site/js/components/compare-lines.js');
  const stage = document.createElement('div');
  const tooltip = document.createElement('div');
  stage.contains = (node) => stage.querySelectorAll('.compare-lines__hit').includes(node);
  const points = ['2026-05-01', '2026-05-02', '2026-05-03'].map((from, index) => ({ from, to: from, inside: { voc: index === 1 ? null : 4.5, count: 1 }, outside: { voc: 4.4, count: 1 }, delta: null }));
  const data = { points, scale: 'day', coloured: null, names: { inside: 'А', outside: 'Б' }, label: 'VOC' };
  drawCompare(stage, tooltip, data, { width: 600, height: 300 });
  assert.equal(stage.querySelectorAll('.compare-lines__bridge').length, 1, 'шаг без оценок — мост');
  stage.querySelectorAll('.compare-lines__hit')[2].focus();
  tooltip.hidden = false;
  drawCompare(stage, tooltip, data, { width: 500, height: 300 });
  assert.equal(tooltip.hidden, true);
  assert.equal(globalThis.document.activeElement, stage.querySelectorAll('.compare-lines__hit')[2]);
});
