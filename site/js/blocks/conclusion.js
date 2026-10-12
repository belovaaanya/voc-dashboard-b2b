import { EMPTY, ERROR, LOADING } from '../block.js';
import { ABOVE, BELOW } from '../anomalies.js';
import { buildConclusion } from '../conclusions.js';
import { DIMENSIONS } from '../dimensions.js';
import { element } from '../dom.js';
import { icon } from '../icons.js';
import { formatDate, formatImpact } from '../format.js';
import { roundImpact } from '../round.js';
import { buildConclusionPayload, conclusionKey, llm } from '../llm-conclusion.js';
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

function renderComputed(block, context, { llmNote = false } = {}) {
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
  if (llmNote) list.append(element('p', 'summary-note summary-note--source', LLM_FALLBACK_NOTE));
  block.setHead({ ai: conclusion.events.some((event) => Boolean(event.comment)) });
  block.setContent(list);
}

export const LLM_FALLBACK_NOTE = 'LLM недоступна — расчётный вывод';

/* Строки LLM: антидрайвер — вниз и негатив, драйвер — вверх и позитив (Figma 3204:2849) */
function llmRow({ caption, direction, tone, factor }) {
  const row = element('div', `summary-row tone--${tone}`);
  row.setAttribute('tabindex', '0');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', caption);
  const item = element('p', 'summary-insight summary-insight--llm');
  item.append(element('span', 'summary-row__prefix', `${caption}: `), element('span', 'summary-row__factors', factor.name), ` — ${factor.why}`);
  item.title = `${caption}: ${factor.name} — ${factor.why}`;
  const copy = element('div', 'summary-row__text');
  copy.append(item);
  row.append(directionIcon(direction === ABOVE ? 'arrow-up' : 'arrow-down'), copy);
  return row;
}

function renderLlm(block, answer) {
  const list = element('div', 'summary-list');
  list.append(llmRow({ caption: 'Ключевой антидрайвер', direction: BELOW, tone: 'negative', factor: answer.antidriver }));
  if (answer.driver) list.append(llmRow({ caption: 'Ключевой драйвер', direction: ABOVE, tone: 'positive', factor: answer.driver }));
  if (answer.summary.trim()) list.append(element('p', 'summary-note', answer.summary));
  block.setHead({ ai: true });
  block.setContent(list);
}

/* Скелет — две строки той же композиции: загрузка не меняет высоту карточки */
function skeleton() {
  const list = element('div', 'summary-list summary-list--skeleton');
  list.setAttribute('aria-hidden', 'true');
  for (const direction of [BELOW, ABOVE]) {
    const row = element('div', 'summary-row');
    const copy = element('div', 'summary-row__text');
    copy.append(element('div', 'state__skeleton'));
    row.append(directionIcon(direction === ABOVE ? 'arrow-up' : 'arrow-down'), copy);
    list.append(row);
  }
  return list;
}

/* Запрос блока в полёте: тот же payload его не отменяет, другой — отменяет */
const requests = new WeakMap();

function cancelRequest(block) {
  requests.get(block)?.controller.abort();
  requests.delete(block);
}

export function renderConclusion(block, context) {
  block.setHead();
  block.element?.querySelector('.card__body')?.classList.add('scroll-area');
  if (context.slice.length === 0) {
    cancelRequest(block);
    block.setState(EMPTY);
    return;
  }
  const client = context.llm ?? llm;
  const payload = buildConclusionPayload(context);
  const key = conclusionKey(payload);
  const inFlight = requests.get(block);
  if (inFlight?.key === key) {
    inFlight.context = context;
    return;
  }
  cancelRequest(block);
  const cached = client.cached(payload);
  if (cached) {
    renderLlm(block, cached);
    return;
  }
  if (client.knownAvailability() === false) {
    renderComputed(block, context, { llmNote: true });
    return;
  }
  const request = { key, controller: new AbortController(), context };
  const { signal } = request.controller;
  requests.set(block, request);
  block.setState(LOADING, skeleton());
  client.fetchConclusion(payload, { signal })
    .then((answer) => {
      if (!signal.aborted) renderLlm(block, answer);
    })
    .catch(() => {
      if (signal.aborted) return;
      try {
        renderComputed(block, request.context, { llmNote: true });
      } catch (error) {
        block.setState(ERROR, error.message);
      }
    })
    .finally(() => {
      if (requests.get(block) === request) requests.delete(block);
    });
}
