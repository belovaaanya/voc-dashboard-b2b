import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firingCount, firingDate, parseFirings } from '../site/js/core/firings.js';
import { csvRows } from '../site/js/core/pin-list.js';

const HEADER = ['канал', 'дата', 'роль', 'триггер', 'срабатываний'];
const parse = (...body) => parseFirings([HEADER, ...body], { channels: ['АБМ', 'НИБ'] });

test('шаблон листа из документации читается без ошибок', () => {
  const table = csvRows('канал;дата;роль;триггер;срабатываний;ос\nАБМ;2026-05-10;Предприниматель;Выписка PDF;1 200;ios\nНИБ;10.05.2026;Бухгалтер;Платёж;35;\n');

  const { rows, errors, sheetError } = parseFirings(table);

  assert.equal(sheetError, null);
  assert.deepEqual(errors, []);
  assert.deepEqual(rows, [
    { channel: 'АБМ', date: '2026-05-10', role: 'Предприниматель', segment: null, trigger: 'Выписка PDF', os: 'ios', count: 1200 },
    { channel: 'НИБ', date: '2026-05-10', role: 'Бухгалтер', segment: null, trigger: 'Платёж', os: null, count: 35 },
  ]);
});

test('колонки читаются по имени в любом порядке и регистре', () => {
  const { rows } = parseFirings([['Срабатываний', 'ТРИГГЕР', 'Роль', 'Дата', 'Канал'], ['7', 'Вход', 'Бухгалтер', '2026-05-01', 'ABM'], ['3', 'Вход', 'Бухгалтер', '2026-05-01', 'ниб']]);

  assert.deepEqual(rows.map(({ channel }) => channel), ['АБМ', 'НИБ']);
  assert.deepEqual(rows[0], { channel: 'АБМ', date: '2026-05-01', role: 'Бухгалтер', segment: null, trigger: 'Вход', os: null, count: 7 });
});

test('дата — ISO, ДД.ММ.ГГГГ или число Excel; несуществующая — не дата', () => {
  assert.equal(firingDate('2026-05-10'), '2026-05-10');
  assert.equal(firingDate('10.05.2026'), '2026-05-10');
  assert.equal(firingDate('46152'), '2026-05-10');
  assert.equal(firingDate('46152.75'), '2026-05-10', 'время дня не сдвигает дату');
  assert.equal(firingDate('1.05.2026'), '2026-05-01');
  assert.equal(firingDate('30.02.2026'), null);
  assert.equal(firingDate('май'), null);
});

test('срабатываний — целое не меньше нуля, с пробелом тысяч и хвостом .0', () => {
  assert.equal(firingCount('1 200'), 1200);
  assert.equal(firingCount('15.0'), 15);
  assert.equal(firingCount('0'), 0);
  assert.equal(firingCount('1.5'), null);
  assert.equal(firingCount('-3'), null);
  assert.equal(firingCount(''), null);
});

test('тысячи через запятую или точку неоднозначны и не читаются как единица', () => {
  assert.equal(firingCount('1,000'), null);
  assert.equal(firingCount('1.000'), null);
  assert.equal(firingCount('1000.000'), 1000);
});

test('ошибка строки называет номер строки листа и причину, строка не входит в результат', () => {
  const { rows, errors } = parse(
    ['АБМ', '2026-05-10', 'Бухгалтер', 'Вход', '5'],
    ['КИБ-канал', '2026-05-10', 'Бухгалтер', 'Вход', '5'],
    ['АБМ', 'вчера', 'Бухгалтер', 'Вход', '5'],
    ['АБМ', '2026-05-10', 'н/д', 'Вход', '5'],
    ['АБМ', '2026-05-10', 'Бухгалтер', '', '5'],
    ['АБМ', '2026-05-10', 'Бухгалтер', 'Вход', '2,5'],
  );

  assert.equal(rows.length, 1);
  assert.deepEqual(errors, [
    { row: 3, reason: 'канал не из оценок' },
    { row: 4, reason: 'нечитаемая дата' },
    { row: 5, reason: 'пустая роль' },
    { row: 6, reason: 'пустой триггер' },
    { row: 7, reason: 'число срабатываний не целое неотрицательное' },
  ]);
});

test('пустая строка пропускается без ошибки', () => {
  assert.deepEqual(parse(['', '', '', '', '']), { rows: [], errors: [], sheetError: null });
});

test('ОС — только ios или and', () => {
  const { errors } = parseFirings([[...HEADER, 'ос'], ['АБМ', '2026-05-10', 'Бухгалтер', 'Вход', '5', 'windows']]);

  assert.deepEqual(errors, [{ row: 2, reason: 'ОС не ios и не and' }]);
});

test('повтор дня, канала, роли, триггера и ОС — ошибка', () => {
  const { rows, errors } = parse(['АБМ', '2026-05-10', 'Бухгалтер', 'Вход', '5'], ['АБМ', '10.05.2026', 'Бухгалтер', 'Вход', '6']);

  assert.equal(rows.length, 1);
  assert.deepEqual(errors, [{ row: 3, reason: 'повтор строки' }]);
});

test('строка без ОС и строки по ОС одного дня не смешиваются: вес удвоился бы', () => {
  const { errors } = parseFirings([[...HEADER, 'ос'],
    ['АБМ', '2026-05-10', 'Бухгалтер', 'Вход', '5', 'ios'], ['АБМ', '2026-05-10', 'Бухгалтер', 'Вход', '3', 'and'],
    ['АБМ', '2026-05-10', 'Бухгалтер', 'Вход', '8', '']]);

  assert.deepEqual(errors, [{ row: 4, reason: 'смешаны строка без ОС и строки по ОС' }]);
});

test('строка по ОС после строки без ОС того же дня — тоже смешение', () => {
  const { errors } = parseFirings([[...HEADER, 'ос'],
    ['АБМ', '2026-05-10', 'Бухгалтер', 'Вход', '8', ''], ['АБМ', '2026-05-10', 'Бухгалтер', 'Вход', '5', 'ios']]);

  assert.deepEqual(errors, [{ row: 3, reason: 'смешаны строка без ОС и строки по ОС' }]);
});

test('ошибка заголовка отклоняет лист целиком', () => {
  assert.equal(parseFirings([['канал', 'дата', 'роль', 'триггер']]).sheetError, 'нет обязательных колонок: срабатываний');
  assert.equal(parseFirings([[...HEADER, 'дата']]).sheetError, 'повтор колонки');
  assert.equal(parseFirings([[...HEADER, 'регион']]).sheetError, 'лишняя колонка');
});

const SEGMENT_HEADER = [...HEADER, 'сегмент'];

test('с колонкой сегмента пустая роль допустима: это оценки без роли для правила Фин.эксперта', () => {
  const { rows, errors } = parseFirings([SEGMENT_HEADER, ['НИБ', '2026-05-10', '', 'Платёж', '4', 'скб']]);

  assert.deepEqual(errors, []);
  assert.deepEqual(rows, [{ channel: 'НИБ', date: '2026-05-10', role: null, segment: 'СБ', trigger: 'Платёж', os: null, count: 4 }]);
});

test('пустая роль без сегмента — ошибка строки', () => {
  assert.deepEqual(parse(['НИБ', '2026-05-10', '', 'Платёж', '4']).errors, [{ row: 2, reason: 'пустая роль' }]);
  assert.deepEqual(parseFirings([SEGMENT_HEADER, ['НИБ', '2026-05-10', '', 'Платёж', '4', '']]).errors,
    [{ row: 2, reason: 'пустая роль без сегмента' }]);
});

test('сегмент — только ММБ, СБ или КИБ', () => {
  const { errors } = parseFirings([SEGMENT_HEADER, ['НИБ', '2026-05-10', 'Бухгалтер', 'Платёж', '4', 'Без сегмента']]);

  assert.deepEqual(errors, [{ row: 2, reason: 'сегмент не ММБ, СБ или КИБ' }]);
});

test('строки дня, канала и роли с сегментом и без него не смешиваются: вес удвоился бы', () => {
  const { rows, errors } = parseFirings([SEGMENT_HEADER,
    ['НИБ', '2026-05-10', 'Бухгалтер', 'Платёж', '4', 'СБ'], ['НИБ', '2026-05-10', 'Бухгалтер', 'Вход', '6', ''],
    ['НИБ', '2026-05-11', 'Бухгалтер', 'Вход', '6', '']]);

  assert.equal(rows.length, 2, 'другой день может быть без сегмента');
  assert.deepEqual(errors, [{ row: 3, reason: 'смешаны строки с сегментом и без' }]);
});
