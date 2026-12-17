/*
  J-151: VOC-дайджест — месяц канала одним экраном: VOC с поправкой на кэшбек и без неё, оценки, сегменты, антидрайверы
  ДКО, стабильность и детализация темы месяца. Только расчёт; отрисовка — `blocks/digest.js`. Методика —
  docs/blocks-digest.md. Чисел здесь не округляет никто, кроме отрисовки.
*/
import { ignoredCauseKey } from './analytical-causes.js';
import { CATEGORY_CUT, INFLUENCE_NEUTRAL, influenceOf } from './antidrivers.js';
import { UNLABELLED, UNMAPPED, breakdown } from './breakdown.js';
import { dashboardRows } from './cashback.js';
import { dayCount, latestDate, shiftDay, weekdayOf } from './dates.js';
import { MIN_CANDIDATE_RATINGS } from './conclusion-pool.js';
import { DIMENSIONS, MOBILE_CHANNEL, OS_ANDROID, OS_IOS, metricSegments, osCode, osName } from './dimensions.js';
import { normalizeLabel } from './labels.js';
import { MARKS, negativeFeedback, voc } from './metrics.js';
import { calendarRange, metricsBase, previousPeriod } from './period.js';
import { planFor } from './plan.js';
import { recentCache } from './recent.js';
import { roundImpact } from './round.js';
import { MINIMUM_RATINGS, sampleSufficiency } from './sufficiency.js';
import { damageOf, negativeBase, negativeShare } from './verbatim.js';
import { buildTimeSeries } from './timeseries.js';
import { VOC_21, missingWeighted, weightedMeasure } from './voc-weighted.js';

/* План руководства по стабильности: урон «Сбоев / тех. проблем» не сильнее −0,055 пункта VOC в месяц. Может меняться */
export const STABILITY_PLAN = -0.055;
/* Перекрёстная группа ДКО «Сбои / тех. проблемы» — урон стабильности (`categorygroup_cross_name`) */
const STABILITY_CROSS = 'сбои / тех. проблемы';
/* Динамика — полгода, таблицы — квартал до выбранного месяца включительно */
const TREND_MONTHS = 6;
const TABLE_MONTHS = 3;
/* Вывод сегмента называет категории, доля жалоб которых сдвинулась хотя бы на 1 п. п. */
const NOTE_SHIFT = 0.01;
/* J-153: в группе ДКО — до трёх самых частых категорий; «Прочее» не показывается ни группой, ни категорией */
const GROUP_CATEGORIES = 3;
const HIDDEN_GROUPS = new Set(['прочее']);
/* Групп таблицей — три, остальные — одной строкой под ней */
export const SHOWN_GROUPS = 3;

const PRODUCT = DIMENSIONS.find(({ key }) => key === 'product');

const MONTH_RE = /^\d{4}-\d{2}$/;

export function shiftMonth(month, delta) {
  const [year, number] = month.split('-').map(Number);
  const index = year * 12 + number - 1 + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

const monthRange = (month) => calendarRange('month', `${month}-01`);

/*
  Линия полугода начинается с первого месяца, где VOC есть хотя бы у одного ряда: месяцы до начала оценок — не пропуск,
  а пустая часть графика. Пропуск внутри ряда остаётся разрывом линии
*/
export function filledFrom(...series) {
  const start = series[0].findIndex((_, index) => series.some((values) => values[index] !== null));
  return start < 0 ? 0 : start;
}

/* Месяц страницы спрашивает каждый её блок, а строки после загрузки не меняются: проход по оценкам — один */
const monthsCache = recentCache(1);

/** Месяцы, в которых есть оценки канала, по возрастанию. */
export function monthsOf(rows) {
  return monthsCache(rows, rows.length, () => {
    const months = new Set();
    for (const { appeal_date: date } of rows) if (typeof date === 'string') months.add(date.slice(0, 7));
    return [...months].filter((month) => MONTH_RE.test(month)).sort();
  });
}

/** Месяц по умолчанию — последний полный: у текущего неполного месяца выводы сравнивали бы часть с целым. */
export function defaultMonth(rows) {
  const months = monthsOf(rows);
  if (!months.length) return null;
  const last = months.at(-1);
  return latestDate(rows) >= monthRange(last).to || months.length === 1 ? last : months.at(-2);
}

const inRange = (rows, { from, to }) => rows.filter(({ appeal_date: date }) => date >= from && date <= to);
const inMonth = (rows, month) => inRange(rows, monthRange(month));

const dkoValues = (reference) => (row) => CATEGORY_CUT.values(row, reference);
const segmentOf = (row) => row.segment || null;

/* Выгрузка переименовала категорию входа: до осени — отдельно «… в АБМ» и «… в НИБ», отчёт ДКО считает их одной */
const LOGIN_CATEGORY = 'Проблемы с входом / регистрацией';
const LOGIN_CATEGORY_OLD = new Set(['Проблемы со входом / регистрацией в АБМ', 'Проблемы со входом / регистрацией в НИБ'].map(normalizeLabel));
const NO_CATEGORY = 'Нет категории';

/* Подпись категории — как в отчёте ДКО: у «Нет категории» импорт ставит на место категории её группу (J-34) */
function reportCategory(category, group) {
  if (group && normalizeLabel(category) === normalizeLabel(group)) return NO_CATEGORY;
  return LOGIN_CATEGORY_OLD.has(normalizeLabel(category)) ? LOGIN_CATEGORY : category;
}

const ratingsVoc = (rows) => ({ voc: voc(rows), count: rows.length });

function vocPair(rows, reference) {
  return { voc: voc(dashboardRows(rows, { includeCashback: false }, reference)), raw: voc(rows), count: rows.length };
}

/** Категории ДКО месяца: `share` — доля жалоб по числу, как в отчёте ДКО; `lossShare` — доля потерь (J-129), из неё урон. */
function categoryShares(rows, reference) {
  const values = dkoValues(reference);
  const base = negativeBase(rows, values);
  const byCategory = new Map();
  const byGroup = new Map();
  for (const row of rows) {
    const found = values(row);
    const group = row.category_group ?? null;
    for (const category of found) {
      /* «Прочее» и «Нет категории» есть в нескольких группах: категория — пара «группа + название», как в отчёте ДКО */
      const name = reportCategory(category, group);
      const key = JSON.stringify([group, name]);
      if (!byCategory.has(key)) byCategory.set(key, { rows: [], name, group });
      byCategory.get(key).rows.push(row);
    }
    if (found.length && row.category_group) {
      if (!byGroup.has(row.category_group)) byGroup.set(row.category_group, []);
      byGroup.get(row.category_group).push(row);
    }
  }
  const complaintsOf = (list) => list.filter(({ mark }) => mark < MARKS.at(-1)).length;
  const sharesOf = (list) => ({ share: base.labeled ? complaintsOf(list) / base.labeled : 0, lossShare: negativeShare(list, base) ?? 0 });
  return {
    base,
    gap: base.gap,
    categories: new Map([...byCategory].map(([key, { rows: list, name, group }]) => [key, { name, group, ...sharesOf(list), complaints: complaintsOf(list) }])),
    groups: new Map([...byGroup].map(([name, list]) => [name, sharesOf(list)])),
  };
}

/* Вывод сегмента по данным: категории ДКО, чья доля жалоб к прошлому месяцу снизилась или выросла хотя бы на 1 п. п. */
function segmentNote(current, previous) {
  const shifts = [...current.categories].map(([key, { name, share }]) => [name, share - (previous.categories.get(key)?.share ?? 0)]);
  for (const [key, { name, share }] of previous.categories) if (!current.categories.has(key)) shifts.push([name, -share]);
  const fell = shifts.filter(([, shift]) => shift <= -NOTE_SHIFT).sort((left, right) => left[1] - right[1]).slice(0, 3).map(([name]) => name);
  const rose = shifts.filter(([, shift]) => shift >= NOTE_SHIFT).sort((left, right) => right[1] - left[1]).slice(0, 2).map(([name]) => name);
  const parts = [];
  if (fell.length) parts.push(`Снизился негатив: ${fell.join(', ')}`);
  if (rose.length) parts.push(`Вырос негатив: ${rose.join(', ')}`);
  return parts.length ? `${parts.join('. ')}.` : 'Заметных сдвигов негатива нет.';
}

/* Границы недель — из общей нарезки временных рядов, оценки по неделям раскладываются здесь */
function weekBucketsOf(rows, weeks) {
  const inWeeks = rows.filter(({ appeal_date: date }) => date >= weeks.from && date <= weeks.to);
  return buildTimeSeries([], weeks, 'week').map(({ from: weekFrom, to: weekTo }) => ({
    from: weekFrom, to: weekTo, ratings: inWeeks.filter(({ appeal_date: date }) => date >= weekFrom && date <= weekTo),
  }));
}

/* J-153: недели, целиком покрывающие месяц: с понедельника не позже 1-го до воскресенья не раньше последнего дня */
export function monthWeeks(month) {
  const { from, to } = monthRange(month);
  return { from: shiftDay(from, -((weekdayOf(from) + 6) % 7)), to: shiftDay(to, (7 - weekdayOf(to)) % 7) };
}

/*
  Окно недель линий дайджеста. Месяц закончился — недели, целиком покрывающие месяц (как `monthWeeks`). Месяц идёт —
  то же число недель, но последняя — неделя последней даты с данными: окно забирает последние недели прошлого месяца,
  пустого хвоста и будущих недель нет (решение пользователя, как у «VOC ролей»)
*/
export function digestWeeks(month, rows) {
  const full = monthWeeks(month);
  const dataEnd = latestDate(rows);
  if (!dataEnd || dataEnd >= monthRange(month).to) return full;
  const count = Math.round((Date.parse(full.to) - Date.parse(full.from)) / 86400000 + 1) / 7;
  const to = shiftDay(dataEnd, (7 - weekdayOf(dataEnd)) % 7);
  return { from: shiftDay(to, -(count * 7) + 1), to };
}

/** Урон перекрёстной группы «Сбои / тех. проблемы» по формуле ДКО: её доля потерь размеченного негатива × (5 − VOC). */
export function stabilityDamage(rows, reference) {
  const base = negativeBase(rows, dkoValues(reference));
  const share = negativeShare(rows.filter((row) => normalizeLabel(row.category_cross) === STABILITY_CROSS), base);
  const damage = damageOf(share, base);
  return damage === null ? null : -damage;
}

/**
 * Дайджест месяца канала. `rows` — оценки канала до переключателя кэшбека: дайджест показывает VOC и с поправкой, и без.
 */
export function buildDigest({ rows, month, reference, channel }) {
  const trendMonths = Array.from({ length: TREND_MONTHS }, (_, index) => shiftMonth(month, index - TREND_MONTHS + 1));
  const tableMonths = trendMonths.slice(-TABLE_MONTHS);
  const byMonth = new Map(trendMonths.concat(shiftMonth(month, -TREND_MONTHS)).map((key) => [key, inMonth(rows, key)]));
  const current = byMonth.get(month);
  const previous = byMonth.get(shiftMonth(month, -1));
  const now = vocPair(current, reference);
  const before = vocPair(previous, reference);
  const { from, to } = monthRange(month);

  const weeks = digestWeeks(month, rows);
  const segments = digestSegments({ rows, weeks, current, previous, byMonth, trendMonths, reference, channel });
  /* Месяц ещё идёт — период для прогноза оценок по темпу (как карточки метрик главной, J-280) */
  const dataEnd = latestDate(rows);
  const period = { preset: 'month', from, to: dataEnd && dataEnd < to ? dataEnd : to, complete: !(dataEnd && dataEnd < to) };
  const planOf = (key) => {
    const range = monthRange(key);
    return planFor(reference?.plan, { channel, from: range.from, to: range.to }) ?? null;
  };
  const sharesBy = new Map(tableMonths.map((key) => [key, categoryShares(byMonth.get(key), reference)]));
  const nowShares = sharesBy.get(month);

  return {
    channel,
    month,
    months: { trend: trendMonths, table: tableMonths },
    voc: { ...now, delta: now.voc === null || before.voc === null ? null : now.voc - before.voc,
      plan: planFor(reference?.plan, { channel, from, to }) ?? null },
    weeks,
    period,
    /* У каждого месяца полугода — свой план (как на графике главной): точки красятся по своему коридору */
    trend: trendMonths.map((key) => ({ month: key, ...vocPair(byMonth.get(key), reference), plan: planOf(key) })),
    count: { value: now.count, delta: now.count - before.count, months: tableMonths.map((key) => ({ month: key, count: byMonth.get(key).length })) },
    segments,
    groups: digestGroups(nowShares, sharesBy, tableMonths),
    stability: trendMonths.map((key) => ({ month: key, damage: stabilityDamage(byMonth.get(key), reference) })),
  };
}

/* J-153: линия сегмента — по неделям, целиком покрывающим месяц (5–6 точек), с коридором плана канала на месяц */
function digestSegments({ rows, weeks, current, previous, byMonth, trendMonths, reference, channel }) {
  const weekBuckets = weekBucketsOf(rows, weeks);
  return metricSegments().map((code) => {
    const pick = (list) => list.filter((row) => segmentOf(row) === code);
    const weekly = weekBuckets.map(({ from: weekFrom, to: weekTo, ratings }) => ({ from: weekFrom, to: weekTo, ...vocPair(pick(ratings), reference) }));
    const mine = vocPair(pick(current), reference);
    const was = vocPair(pick(previous), reference);
    return {
      code,
      ...mine,
      delta: mine.voc === null || was.voc === null ? null : mine.voc - was.voc,
      countDelta: mine.count - was.count,
      ratings: pick(current),
      trend: trendMonths.map((key) => ({ month: key, ...vocPair(pick(byMonth.get(key)), reference) })),
      weekly,
      /* У мобильного канала сегмент с оценками меньше порога «Мало оценок» показывает оценки 5…1, а не линию недель */
      /* Оценки 5…1 и порог — по тем же оценкам, что VOC карточки (с поправкой на кэшбек), иначе таблица спорит с числом */
      spread: channel === MOBILE_CHANNEL && mine.count < MINIMUM_RATINGS ? markSpread(dashboardRows(pick(current), { includeCashback: false }, reference)) : null,
      note: mine.count ? segmentNote(categoryShares(pick(current), reference), categoryShares(pick(previous), reference)) : null,
    };
  });
}

/*
  J-153: все группы негатива месяца, кроме «Прочего», по доле жалоб; в группе — до трёх самых частых категорий
  без «Прочего» (по числу жалоб; доля группы «Прочее» включает), у каждой — доля и урон по трём месяцам: урон = доля потерь × (5 − VOC месяца)
*/
function digestGroups(nowShares, sharesBy, tableMonths) {
  return [...nowShares.groups].filter(([name]) => !HIDDEN_GROUPS.has(normalizeLabel(name)))
    .sort((left, right) => right[1].share - left[1].share).map(([name, { share, lossShare }]) => ({
      name,
      share,
      damage: -damageOf(lossShare, nowShares),
      categories: [...nowShares.categories].filter(([, item]) => item.group === name && !HIDDEN_GROUPS.has(normalizeLabel(item.name)))
        .sort((left, right) => right[1].complaints - left[1].complaints || right[1].lossShare - left[1].lossShare).slice(0, GROUP_CATEGORIES)
        .map(([category, { name: title }]) => {
          const values = tableMonths.map((key) => {
            const found = sharesBy.get(key).categories.get(category);
            return found ? { share: found.share, complaints: found.complaints, damage: -damageOf(found.lossShare, sharesBy.get(key)) } : null;
          });
          return { name: title, shares: values.map((value) => value?.share ?? null), damages: values.map((value) => value?.damage ?? null),
            complaints: values.map((value) => value?.complaints ?? 0) };
        }),
    }));
}

/* В целом канале влияния мельче, чем в роли: порог «около нуля» оставлял один-два продукта — отсекается только «0,000» */
/** Продукты месяца канала: VOC с поправкой и три сильнейших драйвера и антидрайвера по влиянию на него, как на плитках ролей. */
export function buildProducts({ rows, month, reference }) {
  const current = dashboardRows(inMonth(rows, month), { includeCashback: false }, reference);
  return { voc: voc(current), ...productFactors(current, reference, (influence) => roundImpact(influence) !== 0) };
}

/**
 * Карточка «iOS / Android» мобильного канала: VOC с поправкой каждой ОС по полугоду, оценки и разрыв iOS − Android
 * в выбранном и прошлом месяце.
 */
export function buildPlatforms({ rows, month, reference }) {
  const trendMonths = Array.from({ length: TREND_MONTHS }, (_, index) => shiftMonth(month, index - TREND_MONTHS + 1));
  const byMonth = new Map([...trendMonths, shiftMonth(month, -TREND_MONTHS)].map((key) => [key, inMonth(rows, key)]));
  const platforms = [OS_IOS, OS_ANDROID].map((code) => ({
    code,
    name: osName(code),
    months: trendMonths.map((key) => ({ month: key, ...vocPair(byMonth.get(key).filter((row) => osCode(row.device_os) === code), reference) })),
  }));
  const gapAt = (index) => {
    const [ios, android] = platforms.map(({ months }) => months.at(index)?.voc ?? null);
    return ios === null || android === null ? null : ios - android;
  };
  return { months: trendMonths, platforms, gap: gapAt(-1), previousGap: gapAt(-2) };
}

/* Подписи линии канала и соседняя линия ближе этой доли шкалы наезжают друг на друга */
const LABEL_ROOM = 0.2;

/** Где подписать точку канала, когда рядом линии iOS и Android: над линией, а если сверху тесно и снизу свободнее — под ней. */
export function channelLabelSide({ channel, platforms, domain }) {
  const gaps = platforms.filter((value) => value !== null && channel !== null).map((value) => (value - channel) / (domain.max - domain.min));
  const room = (side) => Math.min(Infinity, ...gaps.map((gap) => gap * side).filter((gap) => gap >= 0));
  return room(1) < LABEL_ROOM && room(-1) > room(1) ? 'below' : 'above';
}

/* Подпись стоит в стороне от точки и занимает по высоте такую долю шкалы (самая низкая сцена дайджеста, с запасом) */
const LABEL_OFFSET = 0.14;
const LABEL_HEIGHT = 0.14;

/**
 * Подписи одного месяца на сцене канала, iOS и Android: у канала — всегда, у ОС — наружу от него и только там, где
 * число не наезжает на уже стоящее; `null` — без подписи, значение остаётся в подсказке.
 */
export function trendLabelSides({ channel, platforms, domain }) {
  const centre = (value, side) => (value - domain.min) / (domain.max - domain.min) + (side === 'above' ? LABEL_OFFSET : -LABEL_OFFSET);
  const channelSide = channelLabelSide({ channel, platforms, domain });
  const taken = channel === null ? [] : [centre(channel, channelSide)];
  return { channel: channelSide, platforms: platforms.map((value) => {
    if (value === null) return null;
    const side = channel !== null && value < channel ? 'below' : 'above';
    const place = centre(value, side);
    if (taken.some((other) => Math.abs(other - place) < LABEL_HEIGHT)) return null;
    taken.push(place);
    return side;
  }) };
}

/* Доли жалоб категорий: до 2 % — серые, полный тон — у самой большой, но не раньше 15 % */
const TINT_FROM = 0.02;
const TINT_FULL = 0.15;
/** Сила, от которой плитка — горячая: в светлой теме насыщенная, с полужирным числом. */
export const TINT_HOT = 0.7;

/** Плавная шкала плиток категорий по доле жалоб: подкрашены все доли от `TINT_FROM`. */
export function shareScale(shares) {
  const full = Math.max(TINT_FULL, ...shares.map((share) => share ?? 0));
  return (value) => {
    /* Порог — по числу, как оно показано: «2,0 %» подкрашено всегда */
    const share = Math.round(value * 1000) / 1000;
    if (share < TINT_FROM) return { strength: 0, muted: true };
    return { strength: Math.min(1, 0.1 + 0.9 * ((share - TINT_FROM) / (full - TINT_FROM)) ** 0.8), muted: false };
  };
}

/** Точки линии недель, подписанные при любой ширине: наименьшая, наибольшая и последняя. */
export function labelledPoints(values) {
  const known = values.filter((value) => value !== null);
  return new Set([values.indexOf(Math.min(...known)), values.indexOf(Math.max(...known)), values.findLastIndex((value) => value !== null)]);
}

const LABEL_GAP = 4;
/** Номера подписей, которые слились бы с соседними: ключевые остаются всегда, прочие — слева направо, пока есть место. */
export function collidingLabels(boxes, keys) {
  const hits = (a, b) => a.left < b.right + LABEL_GAP && b.left < a.right + LABEL_GAP && a.top < b.bottom && b.top < a.bottom;
  const kept = boxes.filter((_box, index) => keys[index]);
  const hidden = new Set();
  boxes.forEach((box, index) => {
    if (keys[index]) return;
    if (kept.some((other) => hits(box, other))) hidden.add(index);
    else kept.push(box);
  });
  return hidden;
}

/** Сторона подписи точки линии недель: ни один сосед не ниже и хотя бы один выше — подпись под точкой, иначе она легла бы на линию. */
export function weekLabelSide(values, index) {
  const neighbours = [values[index - 1], values[index + 1]].filter((value) => value !== null && value !== undefined);
  return neighbours.some((value) => value > values[index]) && neighbours.every((value) => value >= values[index]) ? 'below' : 'above';
}

/* Сегмент мобильного канала, у которого оценок за месяц меньше порога «Мало оценок» (`D-25`): вместо линии недель — оценки 5…1 */
export function markSpread(rows) {
  return [5, 4, 3, 2, 1].map((mark) => {
    const count = rows.filter((row) => row.mark === mark).length;
    return { score: mark, count, share: rows.length ? count / rows.length : null };
  });
}

/*
  VOC ролей — плитка на роль клиента в канале за период шапки: VOC по переключателю «С кэшбеком» и дельтой к прошлому периоду,
  оценки с дельтой, линии по неделям и по месяцам с коридором плана канала и продукты периода:
  топ-3 драйвера и топ-3 антидрайвера по влиянию (`productFactors`). Роли — только четыре из макета заказчика, в его порядке: плитки 2×2 по строкам,
  слева Предприниматель и Бухгалтер, справа Альфа-Босс и Фин.эксперт
*/
export const ROLE_ORDER = ['Предприниматель', 'Альфа-Босс', 'Бухгалтер', 'Фин.эксперт'];
export const ROLE_SLOTS = ROLE_ORDER.length;
/*
  ЛПР — отдельная роль выгрузки (`LPR`), не Альфа-Босс: в фильтре «Роли» и таблицах она есть, на странице ролей её нет
  ни плиткой, ни в строке других ролей (J-415)
*/
export const ROLES_PAGE_HIDDEN = ['ЛПР'];

/*
  Договорённость 19.11 о подсчёте ролей. Предприниматель, Бухгалтер и Альфа-Босс НИБ — оценки со своей ролью.
  Фин.эксперт — только сегменты СБ и КИБ: в НИБ оценки с ролью Фин.эксперт (Альфа-Стандарт) и без роли, в АБМ — только
  без роли. Альфа-Босс АБМ считается в Кубе (МП Альфа-Босс): в выгрузке этих данных нет, плитка без чисел (`external`).
  `rule` — фразы подписи под названием роли на страницах ролей (на «VOC ролей» — кроме `external`) и подсказки у
  чипа фильтра «Роли» (только у роли с особым правилом, `special`: у остальных фильтр и страница считают одинаково).
  У обычной роли — код выгрузки, как её называют другие дашборды: русское название уже стоит в заголовке плитки
*/
export const ROLE_AGREEMENT_DATE = '19.11';
const ROLE_CODES = { Предприниматель: 'ENTREPRENEUR', Бухгалтер: 'ACCOUNTANT', 'Альфа-Босс': 'ALFA_BOSS', 'Фин.эксперт': 'ALFA_STANDARD' };
const FIN_EXPERT_SEGMENTS = ['СБ', 'КИБ'];
const finExpertSegment = (row) => FIN_EXPERT_SEGMENTS.includes(row.segment);
const ROLE_RULES = {
  НИБ: {
    'Фин.эксперт': {
      match: (row) => finExpertSegment(row) && (!row.role || row.role === 'Фин.эксперт'),
      rule: [['Сегменты СБ и КИБ: роль Фин.эксперт', '(Альфа-Стандарт, ALFA_STANDARD)', 'и оценки без роли']],
    },
  },
  АБМ: {
    'Фин.эксперт': { match: (row) => finExpertSegment(row) && !row.role, rule: [['Сегменты СБ и КИБ: оценки без роли']] },
    'Альфа-Босс': { match: () => false, external: true, rule: [['Считается в Кубе: МП Альфа-Босс'], ['В выгрузке дашборда этих данных нет']] },
  },
};

export const markupRule = (role) => ({ match: (row) => row.role === role, rule: [[`Оценки с ролью ${ROLE_CODES[role] ?? role}`, 'во всех сегментах']], special: false, external: false });

/**
 * Правило роли в канале: `match` — попадает ли оценка в плитку, `rule` — фразы подсказки, `special` — правило отличается
 * от «оценки с этой ролью» (тогда подсказка есть и у чипа фильтра).
 */
export function roleRule(channel, role) {
  const special = ROLE_RULES[channel]?.[role];
  const plain = markupRule(role);
  return {
    match: special?.match ?? plain.match,
    rule: special?.rule ?? plain.rule,
    special: Boolean(special),
    external: Boolean(special?.external),
  };
}

/*
  Оценки периода у ролей вне четырёх плиток (J-197 их не показывает): всего и первые OTHER_ROLES_SHOWN по числу оценок —
  тихой строкой внизу страницы, чтобы эти оценки не пропадали из виду. Оценки без роли и скрытых ролей сюда не входят.
  С договорённости 19.11 «другая» — оценка с ролью, которую не считает ни одна плитка по правилам канала (`rules`): так
  сюда попадает и роль из четырёх вне своего правила — ALFA_STANDARD в АБМ, Фин.эксперт НИБ вне СБ и КИБ. Роль, которая
  считается вне выгрузки (`external`, Альфа-Босс АБМ — в Кубе), сюда не входит: она учтена там
*/
const OTHER_ROLES_SHOWN = 3;
function otherRoles(rows, rules) {
  const counted = (row) => [...rules.values()].some(({ match }) => match(row));
  const counts = new Map();
  for (const row of rows) {
    const { role } = row;
    if (!role || ROLES_PAGE_HIDDEN.includes(role) || rules.get(role)?.external || counted(row)) continue;
    counts.set(role, (counts.get(role) ?? 0) + 1);
  }
  const top = [...counts].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], 'ru'))
    .map(([role, count]) => ({ role, count }));
  return { total: top.reduce((sum, { count }) => sum + count, 0), roles: top.length, top: top.slice(0, OTHER_ROLES_SHOWN) };
}

/* Продукты по влиянию на VOC выборки (роль или канал) за период — та же мера, что «Влияние» ключевых срезов (J-135); без порога с обеих
   сторон сравнение с горсткой оценок давало бы влияние больше балла */
const PRODUCT_FACTORS = 3;
const PRODUCT_PLACEHOLDERS = new Set([UNLABELLED, UNMAPPED]);
const beyondNeutral = (influence) => Math.abs(influence) >= INFLUENCE_NEUTRAL;
function productFactors(rows, reference, noticeable = beyondNeutral) {
  const total = voc(rows);
  const products = breakdown(rows, (row) => PRODUCT.values(row, reference))
    .filter(({ key, mentions }) => !PRODUCT_PLACEHOLDERS.has(key) && !ignoredCauseKey('product', key)
      && mentions >= MIN_CANDIDATE_RATINGS && rows.length - mentions >= MIN_CANDIDATE_RATINGS)
    .map((group) => ({ key: group.key, voc: group.voc, mentions: group.mentions, ...influenceOf(group, rows.length, total) }))
    .filter(({ influence }) => influence !== null && noticeable(influence));
  const strongest = (sign) => products.filter(({ influence }) => influence * sign > 0)
    .sort((left, right) => (right.influence - left.influence) * sign)
    .slice(0, PRODUCT_FACTORS);
  return { drivers: strongest(1), antidrivers: strongest(-1) };
}

/* Доля срабатываний роли, которая вошла в VOC 2.1: остальные — у сценариев без оценок и триггеров без сценария */
function coveredShare({ weight, coverage }) {
  const all = coverage.mappedWeight + coverage.unmappedFirings;
  return all ? weight / all : null;
}

/* Линия по неделям читается, пока период не длиннее месяца; длиннее — только месяцы */
const WEEKLY_LINE_DAYS = 31;
const MIN_LINE_WEEKS = 5;
const MAX_TREND_MONTHS = 12;

const monthOf = (date) => date.slice(0, 7);
const monthsBetween = (from, to) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
const weekStart = (date) => shiftDay(date, -((weekdayOf(date) + 6) % 7));

const MONTH_PRESETS = new Set(['month', 'previous-month', 'previous-month-2']);

/* Календарный месяц — шорткатом или своими датами; квартал и «7 дней» с 1-го числа месяцем не становятся */
function calendarMonthOf({ preset, from, to }, lastDate) {
  const month = monthOf(from);
  if (MONTH_PRESETS.has(preset)) return month;
  const range = monthRange(month);
  const wholeMonth = to === range.to || (to === lastDate && to < range.to);
  return preset === 'custom' && from === range.from && wholeMonth ? month : null;
}

/*
  Периоды плиток: свой, прошлый и окна линии. Месяц сравнивается с прошлым месяцем целиком, остальные — как карточки
  метрик (`previousPeriod`). Незаконченный месяц — выгрузка кончается внутри него: последняя неделя линии — неделя
  последнего дня с оценками, недель столько же, сколько у полного месяца. Крайние недели и месяцы линии — целые, как у «Динамики»
*/
function rolePeriods(selected, lastDate) {
  const month = calendarMonthOf(selected, lastDate);
  const range = month ? monthRange(month) : selected;
  const unfinished = Boolean(month) && lastDate >= range.from && lastDate < range.to;
  const period = month ? { preset: 'month', from: range.from, to: unfinished ? lastDate : range.to, complete: !unfinished } : selected;
  const lineEnd = lastDate >= range.from && lastDate < range.to ? lastDate : range.to;
  const full = month ? monthWeeks(month) : { from: weekStart(range.from), to: shiftDay(weekStart(lineEnd), 6) };
  const weekCount = month ? dayCount(full) / 7 : Math.max(MIN_LINE_WEEKS, dayCount(full) / 7);
  const shifted = !month || unfinished;
  const lineWeeks = shifted ? { from: shiftDay(weekStart(lineEnd), -7 * (weekCount - 1)), to: shiftDay(weekStart(lineEnd), 6) } : full;
  const lastMonth = monthOf(lineEnd);
  const monthCount = Math.min(MAX_TREND_MONTHS, Math.max(TREND_MONTHS, monthsBetween(range.from, lineEnd)));
  return {
    month,
    range,
    period,
    previous: month ? { preset: 'month', ...monthRange(shiftMonth(month, -1)), complete: true } : previousPeriod(selected),
    monthsOnly: dayCount(range) > WEEKLY_LINE_DAYS,
    lineWeeks,
    weeks: { from: lineWeeks.from, to: shifted && lastDate >= lineWeeks.from && lastDate < lineWeeks.to ? lastDate : lineWeeks.to },
    weekWindow: { count: weekCount, shifted },
    trendMonths: Array.from({ length: monthCount }, (_, index) => shiftMonth(lastMonth, index - monthCount + 1)),
  };
}

/*
  `period` — период шапки (`preset`, `from`, `to`, `complete`). `dataRange` — границы выгрузки канала до фильтров
  страницы (сегмент, ОС): незаконченный месяц и окно линии определяет выгрузка, а не срез — в узком сегменте последняя
  оценка могла быть раньше конца месяца
*/
export function buildRoles({ rows: channelRows, period: selected, reference, channel, dataRange = null, includeCashback = true, version = null }) {
  const weighted = version === VOC_21;
  /* Роли считаются по переключателю «С кэшбеком» шапки, как главная: выключен — без оценок подтверждения категорий */
  const rows = weighted ? channelRows : dashboardRows(channelRows, { includeCashback }, reference);
  const lastDate = dataRange?.to ?? latestDate(rows) ?? '';
  const { month, range, period, previous: previousRange, monthsOnly, lineWeeks, weeks, weekWindow, trendMonths } = rolePeriods(selected, lastDate);
  const current = inRange(rows, range);
  const previous = inRange(rows, previousRange);
  const weekBuckets = monthsOnly ? [] : weekBucketsOf(rows, lineWeeks);
  const byMonth = new Map(trendMonths.map((key) => [key, inMonth(rows, key)]));
  /* Четыре роли всегда на своих местах сетки: роль без оценок — плитка «Нет оценок за период», а не дыра */
  const rules = new Map(ROLE_ORDER.map((role) => [role, weighted ? markupRule(role) : roleRule(channel, role)]));
  const roles = rows.some((row) => [...rules.values()].some(({ match }) => match(row))) ? ROLE_ORDER : [];
  return {
    channel,
    month,
    weeks,
    /* Окно недель сдвинуто (не целый месяц): подпись страницы называет его «последние N недель» */
    weekWindow,
    period,
    /* База дельт для подписи: без дней до начала выгрузки; null — оценок за прошлый период нет */
    comparedTo: metricsBase(previousRange, channelRows),
    monthsOnly,
    months: trendMonths,
    others: otherRoles(current, rules),
    weighted,
    plan: planFor(reference?.plan, { channel, ...range, version }) ?? null,
    roles: roles.map((role) => {
      const { match, rule, special } = rules.get(role);
      const pick = (list) => list.filter(match);
      const scenarios = weightedMeasure({ reference, channel, role });
      const measure = (list, range) => {
        const ratings = pick(list);
        return weighted ? { ...ratingsVoc(ratings), voc: scenarios(ratings, range).voc } : ratingsVoc(ratings);
      };
      const now = measure(current, range);
      const was = measure(previous, previousRange);
      const external = roleRule(channel, role).external && !(weighted && rows.some(match));
      const detail = weighted ? scenarios(pick(current), range) : null;
      return {
        role,
        /* Договорённость 19.11: правило подсчёта — подписью под названием; `external` — данные роли вне выгрузки */
        rule,
        special,
        external,
        ...now,
        missing: detail && missingWeighted(detail),
        covered: detail && coveredShare(detail),
        delta: now.voc === null || was.voc === null ? null : now.voc - was.voc,
        /* J-172: прошлый период без оценок — дельты нет, а не «+всё» от нуля */
        countDelta: was.count ? now.count - was.count : null,
        previousCount: was.count,
        /* Достаточность выборки периода (D-25): линия роли с «Мало оценок» не задаёт общую шкалу плиток */
        sufficient: sampleSufficiency(pick(current)).sufficient,
        /* Оценки роли за период — для общей пометки «Мало оценок» карточек метрик (sufficiencyNode) */
        ratings: pick(current),
        /* Оценки 1–3 роли с обратной связью (`has_feedback`) и их доля от 1–3 — как ступень «С ОС» конверсии */
        feedback: negativeFeedback(pick(current)),
        weekly: weekBuckets.map(({ from: weekFrom, to: weekTo, ratings }) => ({ from: weekFrom, to: weekTo, ...measure(ratings, { from: weekFrom, to: weekTo }) })),
        monthly: trendMonths.map((key) => ({ month: key, ...measure(byMonth.get(key), monthRange(key)) })),
        /* Влияние продуктов — мера среднего всех оценок (VOC 1.0) */
        ...(weighted ? { drivers: [], antidrivers: [] } : productFactors(pick(current), reference)),
      };
    }),
  };
}
