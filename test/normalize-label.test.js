/** J-180: одно приведение подписей вместо копий по модулям. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLabel } from '../site/js/core/labels.js';
import { ignoredCauseKey } from '../site/js/core/analytical-causes.js';
import { isRetailIncident } from '../site/js/core/incident-events.js';

test('NORM-1 by default only case and spaces are folded (J-10): ё and dashes stay', () => {
  assert.equal(normalizeLabel('  Не  ДОЗВОНИЛИСЬ\n'), 'не дозвонились');
  assert.equal(normalizeLabel('Ёлка – ёж'), 'ёлка – ёж');
  assert.equal(normalizeLabel(null), '');
  assert.equal(normalizeLabel(undefined), '');
});

test('NORM-2 named options: yo folds ё to е, dashes to a hyphen or to one space', () => {
  assert.equal(normalizeLabel('Подтверждение категорий кэшбёка', { yo: true }), 'подтверждение категорий кэшбека');
  assert.equal(normalizeLabel('DLP–блок', { dashes: 'hyphen' }), 'dlp-блок');
  assert.equal(normalizeLabel('DLP — блок', { dashes: 'hyphen' }), 'dlp - блок');
  assert.equal(normalizeLabel(' Альфа—Мобайл ', { dashes: 'space' }), 'альфа мобайл');
  assert.equal(normalizeLabel('Альфа - Мобайл', { dashes: 'space' }), 'альфа мобайл');
});

test('NORM-3 callers keep their rules: excluded cause, retail incident channel', () => {
  assert.equal(ignoredCauseKey('trigger', ' не  Дозвонились '), true);
  assert.equal(ignoredCauseKey('trigger', 42), false);
  assert.equal(isRetailIncident({ channel: 'Альфа-Мобайл' }), true);
  assert.equal(isRetailIncident({ channel: 'Альфа-Бизнес Мобайл' }), false);
  assert.equal(isRetailIncident({}), false);
});
