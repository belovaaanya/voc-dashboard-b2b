/** J-182: одна панель «здесь пусто и почему» на календарь событий, антидрайверы и прямую речь (components/status-panel.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './fake-dom.js';
import { emptyTableRow, statusPanel } from '../site/js/components/status-panel.js';

installFakeDocument();
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('SP-1 role=status, заголовок и пояснение; без пояснения — только заголовок', () => {
  const panel = statusPanel('verbatim-unavailable', { title: 'Нет данных', detail: 'Измените период.' });
  assert.equal(panel.getAttribute('role'), 'status');
  assert.equal(panel.attributes.class, 'verbatim-unavailable');
  assert.equal(panel.querySelector('.state__title').textContent, 'Нет данных');
  assert.equal(panel.querySelector('.state__detail').textContent, 'Измените период.');
  assert.equal(statusPanel('x', { title: 'T' }).querySelector('.state__detail'), null);
});

test('SP-2 действие — кнопка type=button после текста; свои узлы идут последними', () => {
  let clicks = 0;
  const chip = document.createElement('span');
  const panel = statusPanel('insight-unavailable', { title: 'T', detail: 'D', action: { className: 'insight-search__reset', text: 'Сбросить', onClick: () => { clicks += 1; } }, extra: [chip] });
  const button = panel.querySelector('.insight-search__reset');
  assert.equal(button.type, 'button');
  assert.equal(button.textContent, 'Сбросить');
  button.dispatch('click');
  assert.equal(clicks, 1);
  assert.equal(panel.lastElementChild, chip);
});

test('SP-3 панель собирается в одном модуле: в блоках нет своих role=status с state__title', () => {
  for (const path of ['site/js/blocks/insights.js', 'site/js/blocks/antidrivers.js', 'site/js/blocks/verbatim-cards.js']) {
    const source = read(path);
    assert.match(source, /statusPanel\(/, path);
    assert.doesNotMatch(source, /element\('div', '(insight|antidriver|verbatim)-unavailable'\)/, path);
  }
  assert.match(read('site/js/components/status-panel.js'), /setAttribute\('role', 'status'\)/, 'positive control');
});

test('SP-Q вид — модификатором: quiet — подпись третьего уровня, text — строка текста; оба без отступов абзаца и со статусом', () => {
  const quiet = statusPanel('role-card__none', { title: 'Нет оценок за месяц', look: 'quiet' });
  assert.equal(quiet.attributes.class, 'role-card__none state--quiet');
  assert.equal(quiet.getAttribute('role'), 'status');
  assert.equal(statusPanel('summary-note', { title: 'Нет факторов', look: 'text' }).attributes.class, 'summary-note state--text');
  assert.throws(() => statusPanel('x', { title: 't', look: 'loud' }), /Нет вида состояния/);
  const rule = (selector) => [...read('site/css/shell.css').matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter(([, head]) => head.split(',').some((part) => part.trim() === selector)).map(([, , body]) => body).join(';');
  assert.match(rule('.state--quiet .state__title'), /margin:\s*0/);
  assert.match(rule('.state--quiet .state__title'), /font:\s*var\(--type-caption\)/);
  assert.match(rule('.state--text .state__title'), /margin:\s*0/);
  assert.match(rule('.state--text .state__title'), /color:\s*var\(--color-text-secondary\)/);
  assert.match(rule('.state--text .state__title'), /font:\s*var\(--type-text\)/);
});

test('SP-T пустая строка таблицы — во всю ширину, класс блока на ячейке', () => {
  const row = emptyTableRow(7, 'Нет строк по поиску и фильтрам', 'verbatim-table__empty');
  assert.equal(row.tag, 'tr');
  const [cell] = row.children;
  assert.equal(cell.tag, 'td');
  assert.equal(cell.colSpan, 7);
  assert.equal(cell.attributes.class, 'verbatim-table__empty');
  assert.equal(cell.textContent, 'Нет строк по поиску и фильтрам');
});
