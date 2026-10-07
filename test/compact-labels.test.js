/**
 * Коды в тесных местах (D-53): табы каналов, заголовки метрик, выбранное значение
 * фильтра и ячейки таблицы показывают код, полную подпись несёт withFullLabel.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const COMPACT_PLACES = {
  'site/js/header.js': [/label: channel, title: label\(CHANNEL_DIMENSION, channel\)/, /textContent: selected\[0\] \}\), label\(dimension\.key, selected\[0\]\)/],
  'site/js/blocks/voc-segment.js': [/setTitle\(`VOC \$\{code\}`, `VOC \$\{label\(SEGMENT, code\)\}`\)/],
  'site/js/blocks/voc-channel.js': [/setTitle\(titleOf\(state, codeOf, dimensions\), titleOf\(state, label, dimensions\)\)/],
  'site/js/blocks/verbatim-table.js': [/withFullLabel\(cell\(item\.channel\), label\('channel', item\.channel\)\)/, /withFullLabel\(cell\(item\.segment\), label\('segment', item\.segment\)\)/],
};

test('D-53 тесные места показывают код и отдают полную подпись в withFullLabel', () => {
  for (const [path, patterns] of Object.entries(COMPACT_PLACES)) {
    for (const pattern of patterns) assert.match(read(path), pattern, `${path}: ${pattern}`);
  }
});

test('D-53 полная подпись не подменяет код в заголовках метрик', () => {
  for (const path of ['site/js/blocks/voc-segment.js', 'site/js/blocks/voc-channel.js']) {
    assert.doesNotMatch(read(path), /setTitle\(`VOC \$\{label\(/, path);
  }
});
