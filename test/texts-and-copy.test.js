/** J-43–J-47: подписи без висячих предлогов, «Как считается», копирование ссылки и отзыва, заметный выбор, подпись канала. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installFakeDocument, readableText } from './fake-dom.js';

installFakeDocument();
const { stateText } = await import('../site/js/components/status-panel.js');
const { methodologyItems } = await import('../site/js/core/methodology.js');
const { MINIMUM_RATINGS } = await import('../site/js/core/sufficiency.js');
const { MIN_EVENT_RATINGS } = await import('../site/js/core/anomalies.js');
const { COPY_DONE, COPY_FAILED, copyButton } = await import('../site/js/components/copy-button.js');
const { focusChip } = await import('../site/js/components/focus-chip.js');
const { renderChannels } = await import('../site/js/shell/header.js');
const { reviewText, tableRow, visibleColumns } = await import('../site/js/blocks/verbatim-table.js');
const { createLabels } = await import('../site/js/core/labels.js');

const NBSP = ' ';
const settle = () => new Promise((resolve) => setImmediate(resolve));
const label = createLabels({ labels: { segment: { 'ММБ': 'Малый и микробизнес' } } });

test('J-43 строка служебного состояния не оставляет короткий предлог в конце строки', () => {
  const line = stateText('detail', 'Измените период или снимите часть фильтров.');
  assert.equal(line.attributes.class, 'state__detail');
  assert.ok(line.textContent.includes(`или снимите`), 'союз из трёх букв не привязывается');
  assert.ok(stateText('title', 'Нет событий за 03.05.26').textContent.includes(`за${NBSP}03.05.26`));
});

test('J-43 плейсхолдер поиска пишет коды так же, как интерфейс', () => {
  const source = readFileSync(new URL('../site/js/blocks/insights.js', import.meta.url), 'utf8');
  assert.ok(source.includes("'Поиск: ММБ, платежи…'"));
  assert.ok(!source.includes("'Поиск: ммб"));
});

test('J-43 «Как считается» берёт пороги из модулей расчёта', () => {
  const items = new Map(methodologyItems());
  assert.deepEqual([...items.keys()], ['VOC', 'Поправка на кэшбек', 'Дельта', 'План', 'Дни относительно плана', 'Мало оценок', 'Триггер',
    'Категория негатива', 'Функ. область и проблема', 'Вклад', 'Влияние', 'Урон', 'Доля жалоб',
    'Доля негатива', 'Урон категории негатива', 'Критическое снижение', 'События', 'Инциденты', 'Затяжное снижение']);
  assert.match(items.get('Урон категории негатива'), /Формула выведена из отчёта, автором не подтверждена/, 'оговорка о формуле урона категорий негатива');
  assert.match(items.get('Функ. область и проблема'), /функциональная область и конкретная проблема/, 'функциональная область — словом, без сокращения');
  assert.ok(readFileSync(new URL('../site/js/core/methodology.js', import.meta.url), 'utf8').includes('CLASSIFICATION_HINTS'), 'тексты — общие с «Топ проблем»');
  assert.match(items.get('Мало оценок'), new RegExp(`меньше ${MINIMUM_RATINGS} оценок`));
  assert.match(items.get('Критическое снижение'), new RegExp(`не меньше ${MIN_EVENT_RATINGS} оценок`));
  assert.match(items.get('Инциденты'), /больше чем на 0,05 не меньше 3\u00a0рабочих дней подряд/);
  assert.match(items.get('Затяжное снижение'), /за 26\u00a0недель опустилась на 0,05 и больше/);
  assert.match(items.get('Затяжное снижение'), /не меньше 30, а таких недель в окне нужно не меньше 80\u00a0%/);
  assert.match(items.get('Затяжное снижение'), /«Для аналитика»/);
  assert.match(items.get('События'), /не доказанная причина/, 'совпадение не выдаётся за причину (ui-texts §8)');
  for (const text of items.values()) assert.ok(!/ - |\d-\d/.test(text), `тире, а не дефис: ${text}`);
});

test('J-180 «Дельта» в «Как считается» описывает сравнение J-85, а не D-24', async () => {
  const { previousPeriod, resolvePreset } = await import('../site/js/core/period.js');
  const partial = resolvePreset('month', '2026-05-10');
  assert.deepEqual([previousPeriod(partial).from, previousPeriod(partial).to], ['2026-04-01', '2026-04-30'], 'positive control: неполный май сравнивается со всем апрелем');
  const delta = new Map(methodologyItems()).get('Дельта');
  assert.doesNotMatch(delta, /той же длины/);
  assert.match(delta, /с предыдущим целиком, даже если текущий ещё не закончился/);
  assert.match(delta, /365 дней и выбранные даты — с тем же числом дней перед ними/);
});

test('J-44 кнопка копирования показывает итог и возвращает подпись; ошибка буфера не молчит', async () => {
  const copied = [];
  const ok = copyButton({ label: 'Скопировать ссылку на срез', className: 'chart-toggle', text: () => 'https://example.test/?channel=АБМ', copy: async (text) => copied.push(text) });
  const button = ok.querySelector('.chart-toggle');
  button.dispatch('click');
  await settle();
  assert.deepEqual(copied, ['https://example.test/?channel=АБМ']);
  assert.equal(button.textContent, COPY_DONE);
  assert.equal(ok.children[1].textContent, COPY_DONE, 'итог слышен через live-region');

  const failed = copyButton({ label: 'Скопировать', iconName: 'copy', className: 'x', text: () => 'x', copy: async () => { throw new Error('denied'); } });
  const icon = failed.querySelector('.x');
  assert.equal(icon.getAttribute('aria-label'), 'Скопировать', 'у кнопки-иконки имя в aria-label');
  icon.dispatch('click');
  await settle();
  assert.equal(icon.getAttribute('aria-label'), COPY_FAILED);
});

test('J-44 видимая подпись кнопки копирования — начало доступного имени (label-in-name)', () => {
  const base = { label: 'Скопировать ссылку на срез', iconName: 'link', className: 'x', text: () => 'x' };
  const item = copyButton({ ...base, caption: 'Скопировать ссылку' });
  const button = item.querySelector('.x');
  assert.ok(button.getAttribute('aria-label').startsWith(item.querySelector('.copy-button__caption').textContent));
  assert.throws(() => copyButton({ ...base, caption: 'Ссылка' }), /label-in-name/);
});

test('J-44 отзыв копируется с контекстом строки: цитата, признаки через « · », экспертиза отдельно', () => {
  const row = {
    date: '2026-05-21', segment: 'ММБ', role: 'Бухгалтер', products: ['Платежи'], triggers: ['Отправка платежа'],
    categoryGroup: null, category: null, os: 'iOS', appVersion: '5.1.0', rating: 2,
    comment: 'Не работает «Выписка»', expertise: 'Проверено сотрудником', domain: null, problemType: null, problem: null,
  };
  const columns = visibleColumns([{ ...row, channel: 'АБМ' }], 'АБМ');
  const [quote, context, expertise] = reviewText(row, label, columns).split('\n');
  assert.equal(quote, '«Не работает „Выписка“»');
  assert.equal(context, 'Дата: 21.05.26 · Оценка: 2 · Сегмент: ММБ (Малый и микробизнес) · Роль: Бухгалтер · Продукт: Платежи · Триггер: Отправка платежа · ОС: iOS · Версия приложения: 5.1.0');
  assert.equal(expertise, 'Экспертиза УИУКО: Проверено сотрудником');

  const cells = tableRow(row, label, columns).children;
  const comment = cells[columns.findIndex(({ key }) => key === 'comment')];
  assert.equal(comment.querySelector('.verbatim-table__copy')?.getAttribute('aria-label'), 'Скопировать отзыв с контекстом: 21.05.26, ММБ', 'имя называет строку');
});

test('J-46 чип выбранной даты: значение отдельно и крупнее, сброс иконкой, без символа «×»', () => {
  const chip = focusChip({ state: { focus: '2026-05-03' }, setState() {} });
  assert.equal(chip.querySelector('.focus-chip__value')?.textContent, '03.05.26');
  assert.ok(chip.querySelector('.focus-chip__icon'), 'иконка закрытия');
  assert.ok(!readableText(chip).includes('×'));
  assert.match(chip.getAttribute('aria-label'), /Сбросить выбранную дату 03\.05\.26/);
});

test('J-45 переключатель каналов подписан «Канал»; подпись не дублирует имя группы для screen reader', () => {
  const wrap = renderChannels(['АБМ', 'НИБ'], { channel: 'АБМ' }, label, () => {});
  const [caption, group] = wrap.children;
  assert.equal(caption.textContent, 'Канал');
  assert.equal(caption.getAttribute('aria-hidden'), 'true');
  assert.equal(group.getAttribute('aria-label'), 'Канал');
});
