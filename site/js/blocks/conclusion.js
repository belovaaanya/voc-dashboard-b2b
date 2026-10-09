import { EMPTY } from '../block.js';
import { ABOVE } from '../anomalies.js';
import { buildConclusion } from '../conclusions.js';
import { DIMENSIONS } from '../dimensions.js';
import { element } from '../dom.js';
import { icon } from '../icons.js';
import { formatDate, formatImpact } from '../format.js';
import { roundImpact } from '../round.js';
import { insightText, insightsOf, noAnomaliesText } from './insights.js';

const TRIGGER = DIMENSIONS.find(({ key }) => key === 'trigger');

function directionIcon(name) {
  const box = element('span', 'summary-row__icon');
  box.setAttribute('aria-hidden', 'true');
  box.append(icon(name));
  return box;
}

function factorInsight(kind, factor, context) {
  const name = `${context.label('trigger', factor.key)} (${formatImpact(roundImpact(factor.damage))})`;
  const prefix = kind === 'minimum' ? 'Минимальный ущерб: ' : kind === 'equal' ? 'Одинаковый ущерб: ' : 'Максимальный ущерб: ';
  const item = element('li', 'summary-insight tone--negative');
  item.title = `${prefix}${name} · Damage: ${formatImpact(roundImpact(factor.damage))}`;
  item.append(element('span', 'summary-row__prefix', prefix), element('span', 'summary-row__factors', name));
  return item;
}

function eventInsight(event, context) {
  const text = insightText(event, context);
  const caption = `${formatDate(event.date)} · ${text.title} · ${event.dimension === 'channel' ? 'Выбранный срез' : context.label(event.dimension, event.key)} · ${text.value}${text.comment ? ` · ${text.comment}` : ''}`;
  const item = element('li', `summary-insight tone--${event.tone}`, caption);
  item.title = `${caption} · ${text.detail}`;
  return item;
}

function summaryRow(group, context) {
  const { direction, tone, items } = group;
  const caption = direction === ABOVE ? 'Рост' : 'Снижение';
  const row = element('div', `summary-row tone--${tone}`);
  row.setAttribute('tabindex', '0');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', caption);
  const copy = element('div', 'summary-row__text');
  const list = element('ul', 'summary-group');
  for (const { factor, kind, event } of items) {
    list.append(factor ? factorInsight(kind, factor, context) : eventInsight(event, context));
  }
  copy.append(element('div', 'summary-group__title', caption), list);
  row.append(directionIcon(direction === ABOVE ? 'arrow-up' : 'arrow-down'), copy);
  return row;
}

export function renderConclusion(block, context) {
  block.setHead();
  if (context.slice.length === 0) {
    block.setState(EMPTY);
    return;
  }
  const project = (row) => TRIGGER.values(row, context.reference);
  const events = insightsOf(context);
  const conclusion = buildConclusion(context.slice, project, events);
  const list = element('div', 'summary-list');
  for (const group of conclusion.groups) list.append(summaryRow(group, context));
  if (!events.length) {
    const [caption, detail] = noAnomaliesText(context);
    const note = element('p', 'summary-note', caption);
    note.title = detail;
    list.append(note);
  }
  block.setHead({ ai: conclusion.events.some((event) => Boolean(event.comment)) });
  block.setContent(list);
}
