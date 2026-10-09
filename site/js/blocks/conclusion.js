import { EMPTY } from '../block.js';
import { buildConclusion } from '../conclusions.js';
import { DIMENSIONS } from '../dimensions.js';
import { element } from '../dom.js';
import { icon } from '../icons.js';
import { formatDate, formatImpact } from '../format.js';
import { roundImpact } from '../round.js';
import { insightText, insightsOf, noAnomaliesText } from './insights.js';

const TRIGGER = DIMENSIONS.find(({ key }) => key === 'trigger');

function factorNames(items, context) {
  return items.map(({ key, damage }) => `${context.label('trigger', key)} (${formatImpact(roundImpact(damage))})`);
}

function detail(items, context) {
  return items
    .map((item) => `${context.label('trigger', item.key)} ${formatImpact(roundImpact(item.damage))}`)
    .join('; ');
}

function directionIcon(name) {
  const box = element('span', 'summary-row__icon');
  box.setAttribute('aria-hidden', 'true');
  box.append(icon(name));
  return box;
}

function summaryRow(tone, items, context, equalDamage) {
  const names = factorNames(items, context).join(', ');
  const prefix = tone === 'positive' ? 'Минимальный ущерб: ' : equalDamage ? 'Одинаковый ущерб: ' : 'Максимальный ущерб: ';
  const caption = `${prefix}${names}`;
  const row = element('div', `summary-row tone--${tone}`);
  row.setAttribute('tabindex', '0');
  row.setAttribute('role', 'img');
  row.setAttribute('aria-label', `${caption}. Damage: ${detail(items, context)}`);
  row.title = `${caption} · Damage: ${detail(items, context)}`;

  const copy = element('span', 'summary-row__text');
  copy.append(element('span', 'summary-row__prefix', prefix), element('span', 'summary-row__factors', names));
  row.append(directionIcon(tone === 'positive' ? 'trend-up' : 'trend-down'), copy);
  return row;
}

function eventRow(event, context) {
  const text = event ? insightText(event, context) : null;
  const caption = event
    ? `${formatDate(event.date)} · ${text.title} · ${event.dimension === 'channel' ? 'Выбранный срез' : context.label(event.dimension, event.key)} · ${text.value}${text.comment ? ` · ${text.comment}` : ''}`
    : noAnomaliesText(context)[0];
  const row = element('div', `summary-row tone--${event?.tone ?? 'neutral'}`);
  row.setAttribute('tabindex', '0');
  row.setAttribute('role', 'img');
  row.setAttribute('aria-label', caption);
  row.title = event ? `${caption} · ${text.detail}` : noAnomaliesText(context)[1];
  row.append(directionIcon('trend-flat'), element('span', 'summary-row__text', caption));
  return row;
}

export function renderConclusion(block, context) {
  block.setHead();
  if (context.slice.length === 0) {
    block.setState(EMPTY);
    return;
  }
  const project = (row) => TRIGGER.values(row, context.reference);
  const conclusion = buildConclusion(context.slice, project, insightsOf(context));
  const list = element('div', 'summary-list');
  if (conclusion.positive.length) list.append(summaryRow('positive', conclusion.positive, context));
  if (conclusion.negative.length) list.append(summaryRow('negative', conclusion.negative, context, conclusion.equalDamage));
  list.append(eventRow(conclusion.events[0], context));
  block.setHead({ ai: Boolean(conclusion.events[0]?.comment) });
  block.setContent(list);
}
