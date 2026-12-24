"""Проверка выгрузки. Падает при нарушении любого инварианта.

Инварианты разделены на две группы, и это не косметика: `check_data.py` стоит
блокирующим шагом публикации.

- **выгрузка** — свойства, которые обязаны держаться на любом файле, включая
  реальную выгрузку: схема, ключи, диапазоны, join по справочнику;
- **сэмпл** (`--sample`) — обещания [data-model §9](../docs/data-model.md#9-тестовые-данные):
  ориентиры карточек, покрытие периода, наличие ловушек. На реальной выгрузке
  они бессмысленны и без флага не запускаются.

Ориентиры макета заданы здесь константами, а не читаются из генератора:
расхождение генератора с тем, что показывает карточка, обязано всплывать тут,
а не в браузере.

Каждая проверка печатает свой код — по нему на неё ссылаются тесты и PR.
"""

from __future__ import annotations

import argparse
import calendar
import sys
import warnings
from collections import Counter, defaultdict
from datetime import date
from fractions import Fraction
from functools import wraps
from pathlib import Path

from voc_schema import (
    CHANNEL_ALIASES, DEVICE_OS, INSIGHT_DIMENSIONS, INSIGHT_IMPORTANCE, MARKS, NO_SEGMENT, SEGMENTS, Extract, SchemaError,
    audience_count, feature_problems, incident_effect, incident_problems, load, rollout_users, sheet_channel,
)

DEFAULT_SOURCE = Path("data/voc-dashboard.xlsx")

ANCHOR_CHANNEL = "АБМ"
# Четыре плитки «Главной» и ЛПР из списка «Другие роли»
SAMPLE_ROLES = ("Предприниматель", "Бухгалтер", "Альфа-Босс", "Фин.эксперт", "ЛПР")
ANCHOR_PERIOD = "2026-05"
PREVIOUS_PERIOD = "2026-04"
ANCHOR_VOC = 4.90
ANCHOR_COUNT = 10459

# Просадка дня и разрезы, которыми она обязана объясняться (requirements 3.2).
DIP_DAY = "2026-05-21"
DIP_PRODUCTS = ["Платежи", "Выписки", "Лояльность"]
DIP_MARGIN = 0.005

MIN_RATINGS = 420
SHARE_DIGITS = 1

MIN_MULTI_OPERATION_SHARE = 0.05
MIN_BLANK_MARKUP_SHARE = 0.05
MIN_ANTIDRIVER_DROP = 0.05
MIN_LONG_COMMENT = 200


def period_of(rating) -> str:
    return rating.appeal_date.strftime("%Y-%m") if rating.appeal_date else "?"


def numeric(rows) -> list:
    return [row for row in rows if type(row.mark) is int and row.mark in MARKS]


def voc(rows) -> float:
    return sum(row.mark for row in rows) / len(rows)


def shown(value: float) -> float:
    return round(value, 2)


def slice_rows(extract: Extract, channel=None, period=None, segment=None) -> list:
    return [
        rating
        for rating in numeric(extract.ratings)
        if (channel is None or rating.channel == channel)
        and (period is None or period_of(rating) == period)
        and (segment is None or rating.segment == segment)
    ]


def shares(counts: Counter, total: int, digits: int) -> dict[int, float]:
    """Доли оценок в том виде, в каком их покажет UI: метод наибольших
    остатков, сумма ровно 100 (`D-40`)."""
    scale = 10**digits
    exact = {mark: counts[mark] * 100 * scale / total for mark in MARKS}
    result = {mark: int(value) for mark, value in exact.items()}
    order = sorted(exact, key=lambda mark: (-(exact[mark] - result[mark]), mark))
    for mark in order[: 100 * scale - sum(result.values())]:
        result[mark] += 1
    return {mark: value / scale for mark, value in result.items()}


def products_of(extract: Extract, rating) -> set[str]:
    """Продукты оценки: триггеры через справочник, дедуплицированные —
    несколько триггеров могут сойтись в один продукт (§5.2)."""
    mapping = extract.dictionaries.get(rating.channel, {})
    return {mapping[trigger][1] for trigger in rating.operations if trigger in mapping}


def product_voc(extract: Extract, rows: list, product: str) -> tuple[int, float | None]:
    group = [rating for rating in rows if product in products_of(extract, rating)]
    return len(group), voc(group) if group else None


# --- свойства любой выгрузки -------------------------------------------------


def both_exports(check):
    """Проверка оценок — и по выгрузке VOC 2.1: код оценки уникален внутри своей выгрузки."""
    @wraps(check)
    def checked(extract, **options):
        return check(extract, **options) + (check(extract.voc21, **options) if extract.voc21 else [])
    return checked


@both_exports
def check_channel_sheets(extract: Extract) -> list[str]:
    """Имя листа оценок — это канал: иначе справочник канала подцепится не к
    тем строкам (§3)."""
    problems = []
    by_sheet = defaultdict(set)
    for rating in extract.ratings:
        by_sheet[rating.sheet].add(rating.channel)
    for sheet, channels in sorted(by_sheet.items()):
        if channels != {sheet_channel(sheet)}:
            problems.append(f"лист «{sheet}»: CHANNEL_NAME = {sorted(channels)}")
    for channel in extract.channels:
        if channel not in extract.dictionaries:
            problems.append(f"канал «{channel}»: нет листа «Справочник {channel}»")
    return problems


@both_exports
def check_required_fields(extract: Extract, *, local=False) -> list[str]:
    problems = []
    for rating in extract.ratings:
        where = f"{rating.sheet}:{rating.row}"
        if not rating.voc_ccode:
            problems.append(f"{where}: пустой VOC_CCODE")
        if rating.appeal_date is None:
            problems.append(f"{where}: пустой или нечитаемый APPEAL_DATE")
        if not rating.channel:
            problems.append(f"{where}: пустой CHANNEL_NAME")
        if not local and rating.segment not in SEGMENTS + ["", NO_SEGMENT]:
            problems.append(f"{where}: CLIENTSEGMENT_CCODE = «{rating.segment}»")
        if not rating.operations:
            problems.append(f"{where}: пустой OPERATION_NAME")
    return problems


@both_exports
def check_ccode_unique(extract: Extract) -> list[str]:
    """VOC_CCODE — ключ дедупликации в неаддитивных разрезах (§5.2)."""
    counts = Counter(rating.voc_ccode for rating in extract.ratings)
    return [
        f"VOC_CCODE «{code}» встречается {count} раз"
        for code, count in counts.items()
        if count > 1
    ]


@both_exports
def check_mark_range(extract: Extract) -> list[str]:
    problems = []
    for rating in extract.ratings:
        if rating.mark is None:
            continue
        if type(rating.mark) is not int or rating.mark not in MARKS:
            problems.append(f"{rating.sheet}:{rating.row}: MARK1_VALUE = {rating.mark!r}")
    return problems


@both_exports
def check_distribution(extract: Extract) -> list[str]:
    """Доли распределения оценок 1–5 обязаны давать ровно 100 %.

    Знаменатель — заполненные оценки среза, числитель — только оценки 1…5: иначе
    оценка, вышедшая из диапазона, выпала бы из расчёта вместе со своим
    вкладом в 100 %, и нарушение стало бы ненаблюдаемым.
    """
    problems = []
    slices = defaultdict(list)
    for rating in extract.ratings:
        if rating.mark is None:
            continue
        slices[(rating.channel, period_of(rating))].append(rating)
    for (channel, period), rows in sorted(slices.items()):
        counts = Counter(row.mark for row in rows)
        covered = sum(counts[mark] for mark in MARKS)
        total = sum((Fraction(counts[mark], len(rows)) for mark in MARKS), Fraction(0))
        if total != 1:
            problems.append(
                f"{channel} {period}: доли 1–5 дают {float(total) * 100:.2f} % "
                f"({covered} оценок из {len(rows)})"
            )
    return problems


@both_exports
def check_dictionary_join(extract: Extract) -> list[str]:
    """Триггер без пары в справочнике своего канала (`D-12`)."""
    unmapped = set()
    for rating in extract.ratings:
        if rating.mark is None:
            continue
        mapping = extract.dictionaries.get(rating.channel, {})
        for trigger in rating.operations:
            if trigger not in mapping:
                unmapped.add((rating.channel, trigger))
    return [
        f"{channel}: триггер «{trigger}» отсутствует в справочнике"
        for channel, trigger in sorted(unmapped)
    ]


def check_plan_rows(extract: Extract, *, local=False) -> list[str]:
    """Строка плана обязана быть заполнена целиком и осмысленно.

    Выход факта за коридор ошибкой не является — это штатное состояние
    бейджа, поэтому здесь проверяется только сама строка.
    """
    problems = []
    for row in extract.plan:
        if row.period_from is None or row.period_to is None:
            problems.append(f"plan:{row.row}: пустой или нечитаемый период")
            continue
        if row.period_from > row.period_to:
            problems.append(f"plan:{row.row}: период кончается раньше, чем начинается")
        if not isinstance(row.minimum, (int, float)) or not isinstance(row.maximum, (int, float)):
            problems.append(f"plan:{row.row}: min/max не число ({row.minimum!r}, {row.maximum!r})")
            continue
        if row.minimum > row.maximum:
            problems.append(f"plan:{row.row}: min {row.minimum} больше max {row.maximum}")
        if row.version == "":
            problems.append(f"plan:{row.row}: непонятная версия VOC плана")
        if not local and row.segment is not None and row.segment not in SEGMENTS:
            problems.append(f"plan:{row.row}: сегмент «{row.segment}»")
        if row.channel not in extract.channels:
            problems.append(f"plan:{row.row}: канал «{row.channel}» не встречается в оценках")
    return problems


def check_labels(extract: Extract) -> list[str]:
    seen = set()
    problems = []
    for row in extract.labels:
        if not row.dimension or not row.code:
            problems.append(f"labels:{row.row}: пустое измерение или код")
        elif (row.dimension, row.code) in seen:
            problems.append(
                f"labels:{row.row}: подпись для ({row.dimension}, {row.code}) уже задана"
            )
        seen.add((row.dimension, row.code))
    return problems


def check_insight_rows(extract: Extract) -> list[str]:
    """Ответ ложится на строку «Инсайтов» по ключу и значению (`D-51`): с опечаткой он молча пропадёт."""
    problems = []
    seen = set()
    for row in extract.insights:
        where = f"insights:{row.row}"
        if row.date is None:
            problems.append(f"{where}: пустая или нечитаемая дата")
        if row.channel not in extract.channels:
            problems.append(f"{where}: канал «{row.channel}» не встречается в оценках")
        if row.dimension not in INSIGHT_DIMENSIONS.get(row.metric, []):
            problems.append(f"{where}: metric «{row.metric}» с dimension «{row.dimension}» в таблице аномалий не бывает")
        if not row.item:
            problems.append(f"{where}: пустой item")
        if isinstance(row.value, bool) or not isinstance(row.value, (int, float)):
            problems.append(f"{where}: value не число ({row.value!r})")
        if not row.comment:
            problems.append(f"{where}: пустой comment")
        if row.importance not in INSIGHT_IMPORTANCE:
            problems.append(f"{where}: importance «{row.importance}», ожидалось одно из {INSIGHT_IMPORTANCE}")
        key = (row.date, row.channel, row.metric, row.dimension, row.item)
        if key in seen:
            problems.append(f"{where}: ответ на эту аномалию уже есть выше")
        seen.add(key)
    return problems


def event_problems(sheet: str, rows, extract: Extract, value_of, value_name: str, expected: str, *, allow_empty=False) -> list[str]:
    problems = []
    for row in rows:
        where = f"{sheet}:{row.row}"
        if row.date is None:
            problems.append(f"{where}: пустая или нечитаемая дата")
        if row.channel is not None and row.channel not in extract.channels:
            problems.append(f"{where}: канал «{row.channel}» не встречается в оценках")
        raw = getattr(row, value_name)
        if value_of(raw) is None and not (allow_empty and raw is None):
            problems.append(f"{where}: {value_name} = {raw!r}, ожидалось {expected}")
    return problems


def check_rollout_rows(extract: Extract) -> list[str]:
    """Раскатка требует дату и допустимый канал; неизвестное число пинов разрешено (J-22)."""
    return event_problems("rollouts", extract.rollouts, extract, rollout_users, "users", "целое больше нуля или пусто", allow_empty=True)


@both_exports
def check_emotion_class(extract: Extract) -> list[str]:
    """Класс эмоции разметки — из списка (`J-347`): незнакомый класс — ошибка строки, а не молчаливый пропуск."""
    problems = [f"{rating.sheet}:{rating.row}: незнакомый класс эмоции" for rating in extract.ratings if rating.emotion_unknown]
    problems += [f"{rating.sheet}:{rating.row}: разметка эмоции расходится в строках одной оценки"
                 for rating in extract.ratings if rating.emotion_conflict]
    return problems


def check_audience_rows(extract: Extract) -> list[str]:
    """Аудитория и опрос: канал из оценок, сегмент ММБ / СБ / КИБ или весь канал, читаемый месяц, целые счётчики.

    Ошибка — строка с понятной причиной; одна пара «канал, сегмент, месяц» — одна строка листа.
    """
    problems = []
    seen: dict[tuple, int] = {}
    for row in extract.audience:
        where = f"audience:{row.row}"
        if not row.channel or row.channel not in extract.channels:
            problems.append(f"{where}: канал аудитории «{row.channel}» — нужен канал из оценок")
        if row.segment is not None and row.segment not in SEGMENTS:
            problems.append(f"{where}: сегмент аудитории «{row.segment}» — нужен ММБ, СБ, КИБ или пусто")
        if row.month is None:
            problems.append(f"{where}: нечитаемый месяц аудитории")
        counts = {"mau": row.mau, "получили опрос": row.surveyed, "сработал триггер": row.triggered}
        for name, raw in counts.items():
            if raw is not None and str(raw).strip() and audience_count(raw) is None:
                problems.append(f"{where}: счётчик аудитории «{name}» = {raw!r}, ожидалось целое не меньше нуля или пусто")
        if audience_count(row.mau) is None and audience_count(row.surveyed) is None:
            problems.append(f"{where}: пустая строка аудитории — нет ни mau, ни «получили опрос»")
        key = (row.channel, row.segment, row.month)
        if row.month is not None and key in seen:
            problems.append(f"{where}: повтор строки аудитории — канал, сегмент и месяц уже есть в строке {seen[key]}")
        seen.setdefault(key, row.row)
    return problems


def check_firing_rows(extract: Extract) -> list[str]:
    """Срабатывания триггеров: строки, которые не вошли бы в веса VOC 2.1."""
    return list(extract.firing_problems)


def check_feature_rows(extract: Extract) -> list[str]:
    """Вехи раскатки фич: название при заполненной вехе, читаемые даты и признак «не на всех»; порядок вех не проверяется."""
    return [problem for row in extract.features for problem in feature_problems(row)]


def check_incident_rows(extract: Extract) -> list[str]:
    """Авария любого канала: корректная дата, эффект и интервал J-22."""
    return [problem for row in extract.incidents for problem in incident_problems(row)]


# --- обещания сэмпла (data-model §9) ----------------------------------------


def check_voc_anchor(extract: Extract) -> list[str]:
    rows = slice_rows(extract, ANCHOR_CHANNEL, ANCHOR_PERIOD)
    if not rows:
        return [f"нет оценок {ANCHOR_CHANNEL} за {ANCHOR_PERIOD}"]
    problems = []
    if len(rows) != ANCHOR_COUNT:
        problems.append(f"оценок {len(rows)}, ориентир карточки {ANCHOR_COUNT}")
    if shown(voc(rows)) != ANCHOR_VOC:
        problems.append(f"VOC {shown(voc(rows))}, ориентир карточки {ANCHOR_VOC}")
    return problems


def check_distribution_card(extract: Extract) -> list[str]:
    """Распределение, показанное с точностью `D-40`, обязано воспроизводить
    VOC карточки — это и есть содержание `V-22`.

    Целыми процентами это недостижимо: они дают среднее на 0.01–0.02 ниже
    карточки, то есть ровно тот дефект макета, от которого `V-22` уводит.
    """
    problems = []
    for channel in extract.channels:
        for period in (ANCHOR_PERIOD, PREVIOUS_PERIOD):
            rows = slice_rows(extract, channel, period)
            if not rows:
                continue
            counts = Counter(row.mark for row in rows)
            table = shares(counts, len(rows), SHARE_DIGITS)
            if round(sum(table.values()), 6) != 100:
                problems.append(f"{channel} {period}: доли дают {sum(table.values())} %")
            implied = shown(sum(mark * share for mark, share in table.items()) / 100)
            if implied != shown(voc(rows)):
                problems.append(
                    f"{channel} {period}: распределение даёт {implied}, карточка {shown(voc(rows))}"
                )
    return problems


def check_period_coverage(extract: Extract) -> list[str]:
    """Диапазон дат покрывает текущий период и предыдущий аналогичный целиком,
    иначе не проверить сравнение периодов и не построить ось без дыр."""
    problems = []
    covered = defaultdict(set)
    for rating in numeric(extract.ratings):
        covered[(rating.channel, period_of(rating))].add(rating.appeal_date)
    for channel in extract.channels:
        for period in (ANCHOR_PERIOD, PREVIOUS_PERIOD):
            days = covered.get((channel, period), set())
            if not days:
                problems.append(f"{channel}: нет оценок за {period}")
                continue
            year, month = (int(part) for part in period.split("-"))
            length = calendar.monthrange(year, month)[1]
            if len(days) != length:
                problems.append(f"{channel} {period}: заполнено {len(days)} дней из {length}")
    return problems


def check_delta_signs(extract: Extract) -> list[str]:
    """Дельты обязаны быть разными: и по знаку между каналами, и между
    сегментами внутри канала.

    Одинаковая дельта во всех карточках — вид заглушки макета, на котором
    ошибка «рисуем дельту канала в каждой карточке» неотличима от правды.
    """
    problems = []
    channel_deltas = {}
    for channel in extract.channels:
        current = slice_rows(extract, channel, ANCHOR_PERIOD)
        previous = slice_rows(extract, channel, PREVIOUS_PERIOD)
        if not current or not previous:
            continue
        channel_deltas[channel] = shown(voc(current) - voc(previous))

        segment_deltas = {}
        for segment in SEGMENTS:
            here = slice_rows(extract, channel, ANCHOR_PERIOD, segment)
            there = slice_rows(extract, channel, PREVIOUS_PERIOD, segment)
            if here and there:
                segment_deltas[segment] = shown(voc(here) - voc(there))
        values = list(segment_deltas.values())
        if len(values) > 1 and len(set(values)) != len(values):
            problems.append(f"{channel}: дельты сегментов совпадают — {segment_deltas}")
        if any(value == channel_deltas[channel] for value in values):
            problems.append(
                f"{channel}: дельта сегмента равна дельте канала "
                f"{channel_deltas[channel]} — {segment_deltas}"
            )
    if not any(value > 0 for value in channel_deltas.values()):
        problems.append(f"нет канала с ростом VOC — {channel_deltas}")
    if not any(value < 0 for value in channel_deltas.values()):
        problems.append(f"нет канала с падением VOC — {channel_deltas}")
    return problems


def check_delta_consistency(extract: Extract) -> list[str]:
    """Показанная дельта обязана совпадать с разностью показанных значений.

    Иначе на экране `4.83` против `4.88` и подпись `−0,04`: интерфейс
    противоречит сам себе так же, как в `V-15`.
    """
    problems = []
    for channel in extract.channels:
        for segment in [None, *SEGMENTS]:
            current = slice_rows(extract, channel, ANCHOR_PERIOD, segment)
            previous = slice_rows(extract, channel, PREVIOUS_PERIOD, segment)
            if not current or not previous:
                continue
            delta = shown(voc(current) - voc(previous))
            from_shown = shown(shown(voc(current)) - shown(voc(previous)))
            if delta != from_shown:
                problems.append(
                    f"{channel}/{segment or 'канал'}: дельта {delta:+}, "
                    f"а по показанным значениям {from_shown:+}"
                )
    return problems


def month_bounds(period: str):
    year, month = map(int, period.split("-"))
    first = date(year, month, 1)
    return first, date(year, month, calendar.monthrange(year, month)[1])


def plan_record(extract: Extract, channel: str, segment: str | None, period: str):
    """Запись плана среза — как `planFor` в браузере: покрывает период целиком,
    своя у сегмента, иначе канала (`D-42`, `R-32`)."""
    first, last = month_bounds(period)

    def find(seg):
        return next(
            (
                row
                for row in extract.plan
                if row.channel == channel
                and row.version is None
                and row.segment == seg
                and row.period_from is not None
                and row.period_to is not None
                and row.period_from <= first
                and last <= row.period_to
            ),
            None,
        )

    return (segment and find(segment)) or find(None)


def check_plan_states(extract: Extract) -> list[str]:
    """В сэмпле обязаны быть все три состояния бейджа: в плане, выше, ниже —
    и срез без плана (`D-04`). Сегмент без своей записи читается по коридору
    канала (`R-32`). Иначе два состояния из четырёх непроверяемы.
    """
    states = Counter()
    anchor_state = None
    unplanned = []
    periods = sorted({period_of(rating) for rating in extract.ratings if rating.appeal_date})
    for channel in extract.channels:
        for segment in [None, *SEGMENTS]:
            for period in periods:
                rows = slice_rows(extract, channel, period, segment)
                if not rows:
                    continue
                record = plan_record(extract, channel, segment, period)
                if record is None:
                    if period == ANCHOR_PERIOD:
                        unplanned.append((channel, segment))
                    continue
                if not isinstance(record.minimum, (int, float)) or not isinstance(record.maximum, (int, float)):
                    continue
                value = shown(voc(rows))
                state = "выше" if value > record.maximum else "ниже" if value < record.minimum else "в плане"
                states[state] += 1
                if (channel, segment, period) == (ANCHOR_CHANNEL, None, ANCHOR_PERIOD):
                    anchor_state = state

    problems = []
    for state in ("в плане", "выше", "ниже"):
        if not states[state]:
            problems.append(f"нет среза в состоянии «{state}» — {dict(states)}")
    if anchor_state != "в плане":
        problems.append(
            f"срез карточки {ANCHOR_CHANNEL} {ANCHOR_PERIOD} — «{anchor_state}», "
            "а макет показывает «В плане» (V-13)"
        )
    if not unplanned:
        problems.append("нет среза с данными и без плана — D-04 непроверяем")
    return problems


def check_corridor_crossing(extract: Extract) -> list[str]:
    """Дневная линия обязана выходить за коридор в обе стороны — иначе смену
    цвета линии на выходе из коридора не проверить."""
    corridor = plan_record(extract, ANCHOR_CHANNEL, None, ANCHOR_PERIOD)
    if corridor is None:
        return [f"нет коридора для {ANCHOR_CHANNEL} {ANCHOR_PERIOD}"]

    by_day = defaultdict(list)
    for rating in slice_rows(extract, ANCHOR_CHANNEL, ANCHOR_PERIOD):
        by_day[rating.appeal_date].append(rating)
    daily = {day: shown(voc(rows)) for day, rows in by_day.items()}
    above = [day for day, value in daily.items() if value > corridor.maximum]
    below = [day for day, value in daily.items() if value < corridor.minimum]

    problems = []
    if not above:
        problems.append(f"ни один день не выше {corridor.maximum}")
    if not below:
        problems.append(f"ни один день не ниже {corridor.minimum}")
    return problems


def check_dip_day(extract: Extract) -> list[str]:
    """Просадка дня обязана объясняться теми разрезами, что в requirements 3.2:
    `21.05 → VOC ↓ → платежи / выписка / лояльность ↓`.

    Проверяется и порядок, и отрыв: третье место, выигранное третьим знаком,
    в интерфейсе неотличимо от шума.
    """
    rows = slice_rows(extract, ANCHOR_CHANNEL, ANCHOR_PERIOD)
    if not rows:
        return [f"нет оценок {ANCHOR_CHANNEL} за {ANCHOR_PERIOD}"]

    day_rows = [r for r in rows if r.appeal_date.isoformat() == DIP_DAY]
    base_rows = [r for r in rows if r.appeal_date.isoformat() != DIP_DAY]
    if not day_rows:
        return [f"нет оценок за {DIP_DAY}"]

    problems = []
    by_day = defaultdict(list)
    for rating in rows:
        by_day[rating.appeal_date.isoformat()].append(rating)
    worst = min(by_day, key=lambda day: voc(by_day[day]))
    if worst != DIP_DAY:
        problems.append(f"минимум периода {worst}, а просадка размечена на {DIP_DAY}")

    # Вклад взвешен объёмом: без веса разрез из десятка оценок обгоняет
    # платежи на случайной низкой оценке, и «объяснение» становится шумом.
    contributions = {}
    for product in {p for rating in rows for p in products_of(extract, rating)}:
        day_count, day_value = product_voc(extract, day_rows, product)
        _, base_value = product_voc(extract, base_rows, product)
        if day_value is not None and base_value is not None:
            contributions[product] = (base_value - day_value) * day_count / len(day_rows)

    ranked = sorted(contributions, key=lambda product: -contributions[product])
    if ranked[: len(DIP_PRODUCTS)] != DIP_PRODUCTS:
        problems.append(
            f"просадку объясняют {ranked[:4]}, а requirements 3.2 — {DIP_PRODUCTS}"
        )
        return problems
    third, fourth = (contributions[ranked[2]], contributions[ranked[3]])
    if third < DIP_MARGIN or third < 2 * fourth:
        problems.append(
            f"третий разрез «{ranked[2]}» ({third:.3f}) не отрывается от "
            f"четвёртого «{ranked[3]}» ({fourth:.3f}) — порядок держится на шуме"
        )
    return problems


def check_antidriver(extract: Extract) -> list[str]:
    """На дефолтном срезе обязан быть антидрайвер периода: продукт, чей VOC
    упал к предыдущему периоду, и проблема, выросшая в объёме.

    Без этого рейтинг «кто главный антидрайвер и как изменился» (P0 №5)
    наполнять нечем.
    """
    current = slice_rows(extract, ANCHOR_CHANNEL, ANCHOR_PERIOD)
    previous = slice_rows(extract, ANCHOR_CHANNEL, PREVIOUS_PERIOD)
    if not current or not previous:
        return ["нет двух периодов для сравнения"]

    problems = []
    drops = {}
    for product in {p for rating in current for p in products_of(extract, rating)}:
        _, now = product_voc(extract, current, product)
        _, before = product_voc(extract, previous, product)
        if now is not None and before is not None and before - now >= MIN_ANTIDRIVER_DROP:
            drops[product] = round(before - now, 3)
    if not drops:
        problems.append(f"ни один продукт не упал на {MIN_ANTIDRIVER_DROP} и больше")

    now_problems = Counter(rating.problem for rating in current if rating.problem)
    before_problems = Counter(rating.problem for rating in previous if rating.problem)
    if not any(now_problems[key] > before_problems[key] for key in now_problems):
        problems.append("ни одна проблема не выросла в объёме")
    return problems


def check_empty_slice(extract: Extract) -> list[str]:
    """Обязан быть срез с данными в одном периоде и без данных в другом —
    иначе состояние «нет данных за период» (`D-34`) непроверяемо."""
    for channel in extract.channels:
        for segment in SEGMENTS:
            here = slice_rows(extract, channel, ANCHOR_PERIOD, segment)
            there = slice_rows(extract, channel, PREVIOUS_PERIOD, segment)
            if bool(here) != bool(there):
                return []
    return ["нет среза, пустого в одном из периодов"]


def check_small_sample(extract: Extract) -> list[str]:
    """На самом малом срезе индикация недостаточной выборки обязана
    срабатывать (`D-25`, §9).

    Смотрим именно минимальный срез, а не «хоть какой-нибудь»: иначе
    проверку удовлетворит случайный неточный срез, а `КИБ` из единиц оценок
    останется без индикации.
    """
    slices = {}
    for channel in extract.channels:
        for period in (ANCHOR_PERIOD, PREVIOUS_PERIOD):
            for segment in SEGMENTS:
                rows = slice_rows(extract, channel, period, segment)
                if rows:
                    slices[(channel, period, segment)] = rows
    if not slices:
        return ["нет срезов канал × период × сегмент"]

    key = min(slices, key=lambda item: len(slices[item]))
    rows = slices[key]
    if len(rows) >= MIN_RATINGS:
        return [f"минимальный срез {key} — {len(rows)} оценок, не меньше порога {MIN_RATINGS}"]
    return []


def check_dictionaries_differ(extract: Extract) -> list[str]:
    """Справочники каналов обязаны различаться на общем триггере: иначе join
    только по триггеру, без канала, пройдёт незамеченным (§3.2)."""
    channels = sorted(extract.dictionaries)
    if len(channels) < 2:
        return ["меньше двух справочников — различие каналов не проверяется"]
    for left in channels:
        for right in channels:
            if left >= right:
                continue
            shared = set(extract.dictionaries[left]) & set(extract.dictionaries[right])
            if any(
                extract.dictionaries[left][key] != extract.dictionaries[right][key]
                for key in shared
            ):
                return []
    return [f"справочники {channels} совпадают на всех общих триггерах"]


def check_multi_operation(extract: Extract) -> list[str]:
    """Многозначные OPERATION_NAME (§5.2), в том числе сходящиеся в один
    продукт — на них проверяется дедупликация по VOC_CCODE."""
    problems = []
    multi = [rating for rating in extract.ratings if len(rating.operations) > 1]
    share = len(multi) / len(extract.ratings)
    if share < MIN_MULTI_OPERATION_SHARE:
        problems.append(
            f"строк с несколькими триггерами {len(multi)} ({share:.1%}), "
            f"нужно не меньше {MIN_MULTI_OPERATION_SHARE:.0%}"
        )
    if not any(len(products_of(extract, rating)) == 1 for rating in multi):
        problems.append("нет оценок, чьи триггеры сходятся в один продукт")
    return problems


def check_blank_markup(extract: Extract) -> list[str]:
    """Оценки без разметки и с частичной разметкой (§5.3, `D-11`)."""
    problems = []
    blank = [r for r in extract.ratings if not r.problem and not r.domain]
    partial = [r for r in extract.ratings if r.domain and not r.problem]
    share = len(blank) / len(extract.ratings)
    if share < MIN_BLANK_MARKUP_SHARE:
        problems.append(
            f"строк без problem и domain {len(blank)} ({share:.1%}), "
            f"нужно не меньше {MIN_BLANK_MARKUP_SHARE:.0%}"
        )
    if not partial:
        problems.append("нет строк с заполненным domain и пустым problem")
    return problems


def check_label_gaps(extract: Extract) -> list[str]:
    """Обязан быть код без подписи: `D-02` требует показать в этом случае сам
    код, и без такого кода fallback непроверяем."""
    # Измерения здесь канонические: лист приводит их при разборе (D-39).
    labelled = {(row.dimension, row.code) for row in extract.labels if row.label}
    for dimension, codes in (
        ("segment", {rating.segment for rating in extract.ratings}),
        ("problem_type", {r.problem_type for r in extract.ratings if r.problem_type}),
        ("channel", set(extract.channels)),
    ):
        if any((dimension, code) not in labelled for code in codes):
            return []
    return ["у всех кодов есть подпись — fallback D-02 непроверяем"]


def check_agent_sample(extract: Extract) -> list[str]:
    """Без ответа агента на Pages не видно, как его комментарий заменяет правило и как `low` уходит вниз (`D-51`)."""
    problems = []
    if DIP_DAY not in {row.date.isoformat() for row in extract.insights if row.date}:
        problems.append(f"в листе insights нет ответа агента на просадку {DIP_DAY}")
    if not any(row.importance == "low" for row in extract.insights):
        problems.append("в листе insights нет ответа с importance = low")
    return problems


def check_event_sample(extract: Extract) -> list[str]:
    """Без раскатки 10k и аварии канала карточки и событие всех каналов календаря непроверяемы (R-39, R-43)."""
    problems = []
    if not any(row.channel == ANCHOR_CHANNEL and (rollout_users(row.users) or 0) >= 10000 for row in extract.rollouts):
        problems.append(f"в rollouts нет раскатки {ANCHOR_CHANNEL} на 10000 пользователей и больше")
    if not any(row.channel == ANCHOR_CHANNEL and (incident_effect(row.effect) or 0) > 0 for row in extract.incidents):
        problems.append(f"в incidents нет аварии {ANCHOR_CHANNEL} с эффектом")
    for sheet, rows in (("rollouts", extract.rollouts), ("incidents", extract.incidents)):
        if not any(row.channel is None for row in rows):
            problems.append(f"в {sheet} нет строки на все каналы (пустой канал)")
    return problems


def check_verbatim(extract: Extract) -> list[str]:
    """Прямая речь обязана содержать длинный и многострочный комментарий —
    на коротких одинаковых фразах перенос и обрезка не проверяются."""
    comments = [r.client_comment for r in extract.ratings if r.client_comment]
    problems = []
    if not comments:
        problems.append("в сэмпле нет ни одного комментария")
        return problems
    if max(len(comment) for comment in comments) < MIN_LONG_COMMENT:
        problems.append(
            f"самый длинный комментарий — {max(len(c) for c in comments)} символов, "
            f"нужен хотя бы {MIN_LONG_COMMENT}"
        )
    if not any("\n" in comment for comment in comments):
        problems.append("нет комментария с переводом строки")
    return problems


@both_exports
def check_device_os(extract: Extract) -> list[str]:
    """Таблица называет только эти коды; иной показался бы сырым и отдельным значением фильтра по ОС."""
    return [
        f"{rating.sheet}:{rating.row}: device_os = «{rating.device_os}», ожидалось одно из {DEVICE_OS}"
        for rating in extract.ratings
        if rating.device_os is not None and rating.device_os not in DEVICE_OS
    ]


def check_detail_columns(extract: Extract) -> list[str]:
    """Таблица детализации показывает строки с одной экспертизой и столбцы платформы:
    сэмпл без них не проверяет ни правило строки, ни фильтр по ОС."""
    problems = []
    if not any(r.oslk_expertise_name and not r.client_comment for r in extract.ratings):
        problems.append("нет оценки с OSLK_EXPERTISE_NAME без CLIENT_COMMENT")
    if not any(r.client_comment and r.category_group and r.category for r in extract.ratings):
        problems.append("нет комментария с группой и категорией негатива")
    shown_os = {r.device_os for r in extract.ratings if r.client_comment or r.oslk_expertise_name}
    if not set(DEVICE_OS) <= shown_os:
        problems.append(f"в строках с текстом нет всех device_os {DEVICE_OS}")
    if not any(r.device_os and r.app_version for r in extract.ratings):
        problems.append("нет оценки с device_os и app_os_version")
    if not any(r.role for r in extract.ratings) or all(r.role for r in extract.ratings):
        problems.append("нет оценок с ролью и без неё — фильтр «Роли» и пустая роль непроверяемы (R-31)")
    return problems


def check_role_weighted(extract: Extract) -> list[str]:
    """VOC 2.1 плиток ролей собирается целиком: оценки, веса каждого дня, сценарии и свой план в обоих каналах и периодах."""
    problems = []
    if extract.voc21 is None:
        return ["нет листов оценок для VOC 2.1"]
    rated = {(r.channel, r.role, period_of(r)) for r in extract.voc21.ratings if r.mark is not None}
    unscripted = sum(1 for r in extract.voc21.ratings if not r.scenario or r.scenario not in extract.scenarios.get(r.channel, {}).values())
    if unscripted:
        problems.append(f"выгрузка VOC 2.1: оценок без сценария из справочника — {unscripted}")
    fired = {(f.channel, f.role, f.date) for f in extract.firings if f.count > 0}
    for channel in extract.channels:
        scenarios = extract.scenarios.get(channel, {})
        without = [trigger for trigger in extract.dictionaries.get(channel, {}) if not scenarios.get(trigger)]
        if without:
            problems.append(f"{channel}: триггеры без сценария {without}")
        products = defaultdict(set)
        for trigger, (_, product) in extract.dictionaries.get(channel, {}).items():
            products[scenarios.get(trigger)].add(product)
        mixed = [scenario for scenario, found in products.items() if scenario and len(found) > 1]
        if mixed:
            problems.append(f"{channel}: сценарии с разными продуктами {mixed}")
        for period in (ANCHOR_PERIOD, PREVIOUS_PERIOD):
            first, last = month_bounds(period)
            days = [first.replace(day=number) for number in range(1, last.day + 1)]
            for role in SAMPLE_ROLES:
                if (channel, role, period) not in rated:
                    problems.append(f"{channel} 2.1 {period}: нет оценок роли «{role}»")
                empty = [day for day in days if (channel, role, day) not in fired]
                if empty:
                    problems.append(f"{channel} {period}: у роли «{role}» нет срабатываний за {len(empty)} дн.")
            if not any(row.channel == channel and row.version == "2.1" and row.segment is None
                       and row.period_from is not None and row.period_to is not None
                       and row.period_from <= first and last <= row.period_to for row in extract.plan):
                problems.append(f"{channel} {period}: нет плана VOC 2.1")
    return problems


EXTRACT_CHECKS = [
    ("channel-sheet", check_channel_sheets),
    ("required-fields", check_required_fields),
    ("ccode-unique", check_ccode_unique),
    ("mark-range", check_mark_range),
    ("distribution", check_distribution),
    ("unmapped-trigger", check_dictionary_join),
    ("plan-rows", check_plan_rows),
    ("labels", check_labels),
    ("insight-rows", check_insight_rows),
    ("device-os", check_device_os),
    ("rollout-rows", check_rollout_rows),
    ("incident-rows", check_incident_rows),
    ("emotion-class", check_emotion_class),
    ("audience-rows", check_audience_rows),
    ("feature-rows", check_feature_rows),
    ("firing-rows", check_firing_rows),
]

SAMPLE_CHECKS = [
    ("voc-anchor", check_voc_anchor),
    ("distribution-card", check_distribution_card),
    ("period-coverage", check_period_coverage),
    ("delta-signs", check_delta_signs),
    ("delta-consistency", check_delta_consistency),
    ("plan-states", check_plan_states),
    ("corridor-crossing", check_corridor_crossing),
    ("dip-day", check_dip_day),
    ("antidriver", check_antidriver),
    ("empty-slice", check_empty_slice),
    ("small-sample", check_small_sample),
    ("dictionary-differs", check_dictionaries_differ),
    ("multi-operation", check_multi_operation),
    ("blank-markup", check_blank_markup),
    ("label-gaps", check_label_gaps),
    ("verbatim", check_verbatim),
    ("detail-columns", check_detail_columns),
    ("agent-sample", check_agent_sample),
    ("event-sample", check_event_sample),
    ("role-weighted", check_role_weighted),
]

ALL_CHECKS = dict(EXTRACT_CHECKS + SAMPLE_CHECKS)

# Только статический текст: подробные сообщения проверок содержат значения ячеек.
SAFE_HINTS = {
    "channel-sheet": "Имя листа должно совпадать с каналом; нужен справочник канала.",
    "required-fields": "Проверьте VOC_CCODE, APPEAL_DATE, CHANNEL_NAME, CLIENTSEGMENT_CCODE и OPERATION_NAME.",
    "ccode-unique": "Повторяются VOC_CCODE; идентификатор оценки должен быть уникальным.",
    "mark-range": "MARK1_VALUE / mark1 должен быть целым числом 1–5 или пустым.",
    "distribution": "Оценки 1–5 не покрывают все заполненные оценки.",
    "unmapped-trigger": "Есть операции без пары в справочнике своего канала.",
    "plan-rows": "Проверьте канал, сегмент, даты и числовые min/max в plan.",
    "labels": "Проверьте измерения и коды в labels; пары должны быть уникальными.",
    "insight-rows": "Проверьте структуру и ключи ответов в insights.",
    "device-os": "device_os должен быть пустым, and / Android или ios / iOS.",
    "rollout-rows": "Проверьте в rollouts канал и дату; заполненные пины должны быть целым положительным числом.",
    "emotion-class": "Класс эмоции — из списка: Злость, Разочарование, Тревога, Усталость, Растерянность, Недоверие, Удовлетворение, Пожелание, Нет; в строках одной оценки разметка одинакова.",
    "incident-rows": "Проверьте в incidents даты начала и конца (конец не раньше начала) и эффект: доля 0–1 или проценты до 100.",
    "audience-rows": "Проверьте в audience канал, сегмент (ММБ, СБ, КИБ или пусто), месяц и целые mau и «получили опрос».",
    "feature-rows": "Проверьте в rollouts_data название фичи у строк с датой раскатки, даты вех и плана и признак not_planned_for_all (true / false).",
    "firing-rows": "Проверьте в firings канал, дату, роль, триггер и целое число срабатываний; одинаковых строк быть не должно.",
}


def run(extract: Extract, checks: list[tuple[str, object]], *, safe_report=False) -> list[str]:
    """Прогоняет проверки и печатает по строке на каждую.

    Исключение внутри проверки — это её провал, а не конец отчёта: иначе одна
    текстовая ячейка в числовой колонке лишает аналитика остальных диагнозов.
    """
    failed = []
    for code, check in checks:
        try:
            with warnings.catch_warnings():
                if safe_report:
                    warnings.simplefilter("ignore")
                problems = check(extract)
        except Exception as error:  # noqa: BLE001 — диагноз важнее типа ошибки
            problems = [f"проверка не выполнилась: {type(error).__name__}: {error}"]
        if problems:
            failed.append(code)
            print(f"ОШИБКА  {code}")
            if safe_report:
                print(f"        {SAFE_HINTS.get(code, 'Нарушен инвариант сэмпла; см. docs/data-model.md §9.')}")
            else:
                for problem in problems[:10]:
                    print(f"        {problem}")
                if len(problems) > 10:
                    print(f"        … ещё {len(problems) - 10}")
        else:
            print(f"ОК      {code}")
    return failed


def import_warnings(extract: Extract, *, local=False) -> list[str]:
    """Коды предупреждений импорта; в профиле `--local` они не роняют сборку."""
    codes = list(extract.import_warnings)
    # Отрицательный эффект аварии — ошибка источника: сохраняется, сборку не роняет, но о нём сказано
    if any((incident_effect(row.effect) or 0) < 0 for row in extract.incidents):
        codes.append("import-incident-invalid-effect")
    # Эмоция вне списка, накал вне 0–3 или непонятный флаг: значение не учитывается, сборка идёт (`J-347`)
    if any(rating.emotion_invalid for rating in extract.ratings):
        codes.append("import-emotion-invalid")
    if extract.voc21:
        codes += [code for code in import_warnings(extract.voc21, local=local) if code not in codes]
    known = {*extract.channels, *CHANNEL_ALIASES.values()}
    if any(row.channel not in known for row in extract.firings):
        codes.append("import-firings-channel")
    if local:
        for code, check in (("import-extra-segment", lambda e: any(r.segment not in SEGMENTS + ["", NO_SEGMENT] for r in e.ratings)),
                            ("import-extra-os", check_device_os), ("import-unmapped", check_dictionary_join)):
            if check(extract) and code not in codes:
                codes.append(code)
    return codes


def extract_checks(*, local=False) -> list[tuple[str, object]]:
    """Блокирующие проверки выгрузки; профиль `--local` переводит разрезы из данных в предупреждения."""
    if not local:
        return EXTRACT_CHECKS
    return [(code, (lambda e: check_required_fields(e, local=True)) if code == "required-fields"
             else (lambda e: check_plan_rows(e, local=True)) if code == "plan-rows" else check)
            for code, check in EXTRACT_CHECKS if code not in {"unmapped-trigger", "device-os"}]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--local", action="store_true", help="импорт реальной книги: одна оценка с несколькими метками, разрезы из данных")
    parser.add_argument(
        "--safe-report", action="store_true",
        help="печатать только коды и статические подсказки, без значений ячеек",
    )
    parser.add_argument(
        "--sample",
        action="store_true",
        help="дополнительно проверить обещания синтетического сэмпла (data-model §9)",
    )
    parser.add_argument("--cache-dir", type=Path, help="кэш разобранной книги; в нём значения ячеек, каталог только вне git")
    arguments = parser.parse_args()
    if arguments.local and arguments.sample:
        parser.error("--local и --sample взаимоисключающие")

    try:
        with warnings.catch_warnings():
            if arguments.safe_report:
                warnings.simplefilter("ignore")
            extract = load(arguments.source, local=arguments.local, cache_dir=arguments.cache_dir)
    except SchemaError as error:
        print("ОШИБКА  schema")
        print("        Проверьте листы, обязательные колонки и наличие строк оценок."
              if arguments.safe_report else f"        {error}")
        print("\nвыгрузка не соответствует docs/data-model.md §3", file=sys.stderr)
        return 1
    except Exception as error:
        if not arguments.safe_report:
            raise
        print(f"ОШИБКА  load-{type(error).__name__}", file=sys.stderr)
        return 1
    print(f"ОК      schema")
    if not arguments.safe_report:
        print(f"{arguments.source}: {len(extract.ratings)} оценок, каналы {extract.channels}")

    print("\n-- выгрузка --")
    for code in import_warnings(extract, local=arguments.local):
        print(f"ПРЕДУПРЕЖДЕНИЕ  {code}")
    if extract.resolved_conflicts:
        print(f"        кодов с выбранной версией: {extract.resolved_conflicts}")
    checks = extract_checks(local=arguments.local)
    failed = run(extract, checks, safe_report=arguments.safe_report)
    if arguments.sample:
        print("\n-- сэмпл (data-model §9) --")
        failed += run(extract, SAMPLE_CHECKS, safe_report=arguments.safe_report)

    if failed:
        print(
            f"\nнарушено проверок: {len(failed)} — {', '.join(failed)}",
            file=sys.stderr,
        )
        return 1
    print("\nвсе проверки пройдены")
    return 0


if __name__ == "__main__":
    sys.exit(main())
