/** J-182: одни кнопки порции на антидрайверы, прямую речь и таблицу детализации (components/paging.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FakeElement, installFakeDocument } from './fake-dom.js';
import { pagingButtons } from '../site/js/components/paging.js';

installFakeDocument();
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const base = { page: 10, moreClass: 'x-more', collapseClass: 'x-collapse' };

test('PG-1 «Показать ещё» — пока показаны не все; «Скрыть» — после раскрытия; без collapsible её нет', () => {
  assert.deepEqual(pagingButtons({ ...base, shown: 10, total: 25 }).map((button) => button.textContent), ['Показать ещё']);
  assert.deepEqual(pagingButtons({ ...base, shown: 20, total: 25 }).map((button) => button.textContent), ['Показать ещё', 'Скрыть']);
  assert.deepEqual(pagingButtons({ ...base, shown: 30, total: 25 }).map((button) => button.textContent), ['Скрыть']);
  assert.deepEqual(pagingButtons({ ...base, shown: 10, total: 8 }), []);
  assert.deepEqual(pagingButtons({ ...base, shown: 20, total: 25, collapsible: false }).map((button) => button.textContent), ['Показать ещё']);
});

test('PG-2 подписи, aria-controls и секция пишутся на обе кнопки; пустая секция — тоже секция', () => {
  const [more, hide] = pagingButtons({ ...base, shown: 20, total: 25, moreLabel: 'ещё iOS', collapseLabel: 'скрыть iOS', controls: 'map', section: 'ios' });
  assert.equal(more.type, 'button');
  assert.equal(more.getAttribute('aria-label'), 'ещё iOS');
  assert.equal(hide.getAttribute('aria-label'), 'скрыть iOS');
  assert.equal(more.getAttribute('aria-controls'), 'map');
  assert.equal(hide.dataset.section, 'ios');
  assert.equal(pagingButtons({ ...base, shown: 10, total: 25, section: '' })[0].dataset.section, '');
  assert.equal(pagingButtons({ ...base, shown: 10, total: 25 })[0].dataset.section, undefined);
});

test('PG-3 фокус после раскрытия: клавиатура прокручивает к нему, указатель — нет; после «Скрыть» — на возвращённый узел', () => {
  const target = new FakeElement('button');
  const options = [];
  target.focus = (option) => { options.push(option); document.activeElement = target; };
  const [more, hide] = pagingButtons({ ...base, shown: 20, total: 25, onMore: () => target, onCollapse: () => target });
  more.dispatch('click', { detail: 0 });
  more.dispatch('click', { detail: 1 });
  assert.deepEqual(options, [{ preventScroll: false }, { preventScroll: true }]);
  document.activeElement = null;
  hide.dispatch('click');
  assert.equal(document.activeElement, target);
});

test('PG-4 кнопки порции собираются в одном модуле: своих «Показать ещё» в блоках нет', () => {
  for (const path of ['site/js/blocks/antidrivers.js', 'site/js/blocks/verbatim-cards.js', 'site/js/blocks/verbatim-table.js']) {
    const source = read(path);
    assert.match(source, /pagingButtons\(/, path);
    assert.doesNotMatch(source, /'Показать ещё'|'Скрыть'/, path);
  }
  assert.match(read('site/js/components/paging.js'), /'Показать ещё'/, 'positive control');
});
