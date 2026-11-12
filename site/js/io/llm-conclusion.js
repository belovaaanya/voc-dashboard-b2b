/**
 * «Главный вывод» от LLM (`R-46`): запрос к локальному `/api/conclusion` из `start.sh`.
 * В модель уходят только агрегаты и подписи справочника — ни комментариев клиентов,
 * ни текста агента; нет сервера (GitHub Pages) или настроек шлюза — блок остаётся расчётным.
 */

import { damageOf } from '../core/antidrivers.js';
import { breakdown, UNLABELLED } from '../core/breakdown.js';
import { DIMENSIONS, DIMENSION_CAPTION } from '../core/dimensions.js';
import { periodFactors } from '../core/conclusions.js';
import { sortInsights } from '../core/insights.js';
import { insightsOf } from '../state/event-analysis.js';

/* Относительный путь: на Pages сайт живёт в подпапке, и проба там честно получает 404 */
export const LLM_ENDPOINT = 'api/conclusion';
/* Дольше общего бюджета сервера `TOTAL_BUDGET_SECONDS` в `tools/llm_gateway.py`: его ответ успевает прийти */
export const LLM_TIMEOUT_MS = 160_000;

const ANOMALY_LIMIT = 20;
const ANTIDRIVER_LIMIT = 5;
const DRIVER_LIMIT = 3;
/* Лимиты повторяют проверку тела в `tools/local_server.py`: длиннее — 400 и расчётный вывод */
const FILTER_VALUE_LIMIT = 50;

const TRIGGER = DIMENSIONS.find(({ key }) => key === 'trigger');
const factorsBySlice = new WeakMap();
const NO_PREVIOUS = Object.freeze([]);

/** Факторы J-12 по триггерам: один расчёт на пару срезов для LLM-payload и расчётного вывода. */
export function conclusionFactors({ slice, previousSlice, reference, label }) {
  const previous = previousSlice ?? NO_PREVIOUS;
  if (!factorsBySlice.has(slice)) factorsBySlice.set(slice, new WeakMap());
  const byPrevious = factorsBySlice.get(slice);
  const saved = byPrevious.get(previous);
  if (saved?.reference === reference && saved.label === label) return saved.factors;
  const factors = periodFactors(previous, slice, (row) => TRIGGER.values(row, reference), label);
  byPrevious.set(previous, { reference, label, factors });
  return factors;
}

const rounded = (value) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null);
const textOrNull = (value) => (typeof value === 'string' && value ? value : null);

/**
 * Единственное место, знающее форму события календаря: она меняется параллельно,
 * поэтому каждое поле необязательно. Список полей закрытый — `comment` агента сюда не попадает.
 */
export function anomalyForLlm(event, label) {
  const dimension = event?.dimension ?? null;
  const channelWide = dimension === 'channel';
  return {
    date: textOrNull(event?.date),
    direction: textOrNull(event?.direction),
    tone: textOrNull(event?.tone),
    subject: textOrNull(event?.subject),
    severity: textOrNull(event?.severity),
    metric: textOrNull(event?.metric),
    dimension: channelWide ? 'Весь срез' : textOrNull(DIMENSION_CAPTION[dimension] ?? dimension),
    item: channelWide || event?.key === undefined ? null : textOrNull(label(dimension, event.key)),
    value: rounded(event?.value),
    delta: rounded(event?.delta),
    streak: Number.isInteger(event?.streak) ? event.streak : null,
    dayVoc: rounded(event?.dayVoc),
    ratings: Number.isInteger(event?.ratings) ? event.ratings : null,
    planStatus: textOrNull(event?.planStatus),
  };
}

function filtersOf({ state, label }) {
  return Object.entries(state.filters ?? {})
    .filter(([, values]) => values?.length)
    .map(([dimension, values]) => ({
      dimension: DIMENSIONS.find(({ key }) => key === dimension)?.title ?? dimension,
      values: values.slice(0, FILTER_VALUE_LIMIT).map((value) => label(dimension, value)),
    }));
}

export function buildConclusionPayload(context) {
  const { slice, period, state, label, reference } = context;
  const previousSlice = context.previousSlice ?? NO_PREVIOUS;
  const project = (row) => TRIGGER.values(row, reference);
  const decomposition = conclusionFactors({ slice, previousSlice, reference, label });
  const byName = row => {
    const keys = project(row);
    return [...new Set((keys.length ? keys : [UNLABELLED]).map(key =>
      label('trigger', key === null || key === undefined || String(key).trim() === '' ? UNLABELLED : key)))];
  };
  const current = new Map(breakdown(slice, byName).map(group => [group.key, group]));
  const before = new Map(breakdown(previousSlice, byName).map(group => [group.key, group]));
  const antidrivers = decomposition.negative.slice(0, ANTIDRIVER_LIMIT).map(({ name, impact }) => {
    const group = current.get(name);
    return { name, damage: group ? rounded(damageOf(group, slice.length)) : null,
      contribution: rounded(impact), voc: rounded(group?.voc), ratings: group?.mentions ?? 0 };
  });
  const drivers = decomposition.positive.slice(0, DRIVER_LIMIT).map(({ name, impact }) => ({
    name, contribution: rounded(impact), voc: rounded(current.get(name)?.voc), previousVoc: rounded(before.get(name)?.voc),
  }));

  return {
    channel: state.channel ?? null,
    period: { from: period.from, to: period.to },
    filters: filtersOf(context),
    voc: { current: rounded(decomposition.currentVoc), previous: rounded(decomposition.previousVoc), ratings: slice.length },
    anomalies: sortInsights(insightsOf(context), 'influence').slice(0, ANOMALY_LIMIT).map((event) => anomalyForLlm(event, label)),
    antidrivers,
    drivers,
  };
}

const isFactor = (value) => typeof value?.name === 'string' && value.name.trim() !== '' && typeof value?.why === 'string';

export function isConclusion(answer, payload) {
  if (!answer || !['antidriver', 'driver'].every(key => answer[key] === null || isFactor(answer[key]))
    || typeof answer.summary !== 'string') return false;
  if (answer.antidriver && answer.driver && answer.antidriver.name === answer.driver.name) return false;
  if (payload?.antidrivers && payload?.drivers) {
    return [['antidriver', 'antidrivers'], ['driver', 'drivers']].every(([key, input]) =>
      payload[input].length ? answer[key] !== null && payload[input].some(factor => factor.name === answer[key].name)
        : answer[key] === null);
  }
  return true;
}

export const conclusionKey = (payload) => JSON.stringify(payload);

/** Состояние модуля: одна проба доступности, ответы и запросы в полёте по ключу payload на время вкладки. */
export function createLlmClient(fetchImpl = (...args) => globalThis.fetch(...args), { timeoutMs = LLM_TIMEOUT_MS } = {}) {
  let probe = null;
  let availability = null;
  const answers = new Map();
  const pending = new Map();

  function available() {
    probe ??= fetchImpl(LLM_ENDPOINT, { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => body?.available === true)
      .catch(() => false)
      .then((value) => {
        availability = value;
        return value;
      });
    return probe;
  }

  async function request(key, payload, signal) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, timeoutMs);
    timer.unref?.();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    try {
      const response = await fetchImpl(LLM_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: key,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`llm-${response.status}`);
      const answer = await response.json();
      if (!isConclusion(answer, payload)) throw new Error('llm-schema');
      return answer;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }

  return {
    /** `null` — проба ещё не ответила. */
    knownAvailability: () => availability,
    available,
    cached: (payload) => answers.get(conclusionKey(payload)) ?? null,
    /* Тот же payload в полёте не запрашивается повторно: каждый запрос платный. Ошибка не кэшируется */
    fetchConclusion(payload, { signal } = {}) {
      const key = conclusionKey(payload);
      if (answers.has(key)) return Promise.resolve(answers.get(key));
      if (!pending.has(key)) {
        const flight = (async () => {
          if (!(await available())) throw new Error('llm-unavailable');
          const answer = await request(key, payload, signal);
          answers.set(key, answer);
          return answer;
        })().finally(() => pending.delete(key));
        pending.set(key, flight);
      }
      return pending.get(key);
    },
  };
}

export const llm = createLlmClient();
