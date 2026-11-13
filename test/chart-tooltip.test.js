/** Подсказка на графике (components/chart-tooltip.js): одна для графика динамики, heatmap и таймлайна. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { chartTooltip, showChartTooltip } from '../site/js/components/chart-tooltip.js';

installFakeDocument();

function staged(options, { stageWidth = 300, tipRight = 0, tipWidth = 80 } = {}) {
  const stage = document.createElement('div');
  stage.getBoundingClientRect = () => ({ left: 0, top: 0, right: stageWidth, bottom: 100, width: stageWidth, height: 100 });
  const tip = chartTooltip(options);
  tip.getBoundingClientRect = () => ({ left: tipRight - tipWidth, top: 0, right: tipRight, bottom: 20, width: tipWidth, height: 20 });
  tip.offsetWidth = tipWidth;
  stage.append(tip);
  return tip;
}

test('CT-1 скрыта, вне имени для диктора, на стекле; класс блока — дополнительный', () => {
  const tip = chartTooltip({ className: 'chart-timeline__tip' });
  assert.equal(tip.hidden, true);
  assert.equal(tip.getAttribute('aria-hidden'), 'true');
  assert.deepEqual(tip.attributes.class.split(' '), ['chart-tooltip', 'glass', 'chart-timeline__tip']);
  assert.match(chartTooltip({ centered: true }).attributes.class, /chart-tooltip--centered/);
  assert.equal(chartTooltip({ spoken: true }).getAttribute('aria-hidden'), null, 'подсказку с фактами вне имени точки диктор читает');
});

test('CT-2 сбоку от точки: место по x и y, без места справа — влево, с местом — обратно', () => {
  const tip = staged({}, { tipRight: 340 });
  showChartTooltip(tip, { x: 260, y: 90, content: 'Май' });
  assert.equal(tip.hidden, false);
  assert.equal(tip.textContent, 'Май');
  assert.equal(tip.style.getPropertyValue('--tooltip-x'), '260px');
  assert.equal(tip.style.getPropertyValue('--tooltip-y'), '90px');
  assert.ok(tip.classList.contains('chart-tooltip--left'));
  tip.getBoundingClientRect = () => ({ right: 120 });
  showChartTooltip(tip, { x: 40, y: 90 });
  assert.equal(tip.classList.contains('chart-tooltip--left'), false);
});

test('CT-3 над ячейкой: по центру, у края сцены прижата, влево не отражается', () => {
  const tip = staged({ centered: true }, { tipRight: 400 });
  showChartTooltip(tip, { x: 10, y: 50, content: [document.createElement('span')] });
  assert.equal(tip.style.getPropertyValue('--tooltip-x'), '40px');
  showChartTooltip(tip, { x: 295, y: 50 });
  assert.equal(tip.style.getPropertyValue('--tooltip-x'), '260px');
  showChartTooltip(tip, { x: 150, y: 50 });
  assert.equal(tip.style.getPropertyValue('--tooltip-x'), '150px');
  assert.equal(tip.classList.contains('chart-tooltip--left'), false);
});
