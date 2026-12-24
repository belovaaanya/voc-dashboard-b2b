"""Проверка pipeline данных с двух сторон.

Зелёная проверка ничего не доказывает, пока не падала на заведомо ломаном
случае, поэтому каждый инвариант `check_data.py` здесь ломают намеренно и
убеждаются, что он срабатывает — и что на корректной выгрузке он молчит.

Проверки берутся из реестра `check_data`, а не перечисляются заново: иначе
инвариант, потерянный при рефакторинге, оставил бы этот прогон зелёным.

Запуск: `python3 tools/test_pipeline.py`.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import traceback
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from dataclasses import replace
from datetime import date, datetime
from pathlib import Path

import check_data as cd
import voc_schema as vs
from openpyxl import load_workbook

TOOLS = Path(__file__).resolve().parent
ROOT = TOOLS.parent


class Run:
    def __init__(self) -> None:
        self.failed = 0

    def expect(self, condition: bool, description: str, detail: str = "") -> None:
        if condition:
            print(f"ОК      {description}")
        else:
            self.failed += 1
            print(f"ПРОВАЛ  {description}")
            if detail:
                print(f"        {detail}")


def run_tool(name: str, *arguments: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(TOOLS / name), *arguments], capture_output=True, text=True
    )


def copy_of(extract: vs.Extract) -> vs.Extract:
    return vs.Extract(
        ratings=list(extract.ratings),
        dictionaries={channel: dict(mapping) for channel, mapping in extract.dictionaries.items()},
        plan=list(extract.plan),
        labels=list(extract.labels),
        insights=list(extract.insights),
        rollouts=list(extract.rollouts),
        incidents=list(extract.incidents),
        features=list(extract.features),
        scenarios={channel: dict(mapping) for channel, mapping in extract.scenarios.items()},
        firings=list(extract.firings),
        voc21=copy_of(extract.voc21) if extract.voc21 else None,
    )


def marks_summing(count: int, total: int) -> list[int]:
    base, rest = divmod(total, count)
    return [base + 1] * rest + [base] * (count - rest)


def mini_extract(slices: dict[tuple[str, str, str], tuple[int, int]]) -> vs.Extract:
    """Крошечная выгрузка с заданными объёмами и суммами оценок.

    Нужна там, где нарушение — свойство арифметики, а не строки: подобрать
    его мутацией 28 тысяч строк дороже, чем задать двумя числами.
    """
    ratings = []
    for (channel, period, segment), (count, total) in slices.items():
        year, month = (int(part) for part in period.split("-"))
        for index, mark in enumerate(marks_summing(count, total)):
            ratings.append(
                vs.Rating(
                    sheet=channel,
                    row=index + 2,
                    voc_ccode=f"{channel}-{period}-{segment}-{index}",
                    appeal_date=date(year, month, 1 + index % 28),
                    answer_date=None,
                    channel=channel,
                    segment=segment,
                    operation_name="Отправка платежа",
                    mark=mark,
                    client_comment=None,
                    oslk_expertise_name=None,
                    domain=None,
                    problem_type=None,
                    problem=None,
                )
            )
    channels = sorted({rating.channel for rating in ratings})
    return vs.Extract(
        ratings=ratings,
        dictionaries={channel: {"Отправка платежа": ("КП", "Платежи")} for channel in channels},
        plan=[],
        labels=[],
    )


ANCHOR = (cd.ANCHOR_CHANNEL, cd.ANCHOR_PERIOD)


def unregistered_checks() -> list[str]:
    """Проверки, написанные, но не попавшие в реестр.

    Реестр — единственный источник и для программы, и для этих тестов, но
    сам факт «функция написана» он не гарантирует: без этой сверки новый
    инвариант мог бы никогда не запускаться.
    """
    registered = set(cd.ALL_CHECKS.values())
    return sorted(
        name
        for name, value in vars(cd).items()
        if name.startswith("check_") and callable(value) and value not in registered
    )


def anchor_indexes(extract: vs.Extract) -> list[int]:
    return [
        index
        for index, rating in enumerate(extract.ratings)
        if (rating.channel, cd.period_of(rating)) == ANCHOR
    ]


# --- поломки свойств любой выгрузки -----------------------------------------


def break_channel_sheet(extract):
    extract.ratings[0] = replace(extract.ratings[0], channel="ДРУГОЙ")


def break_required_fields(extract):
    extract.ratings[5] = replace(extract.ratings[5], segment="НЕИЗВЕСТНЫЙ")


def break_ccode_unique(extract):
    extract.ratings[1] = replace(extract.ratings[1], voc_ccode=extract.ratings[0].voc_ccode)


def break_mark_range(extract):
    extract.ratings[3] = replace(extract.ratings[3], mark=0)


def break_distribution(extract):
    extract.ratings[7] = replace(extract.ratings[7], mark=6)


def break_unmapped_trigger(extract):
    channel = next(iter(extract.dictionaries))
    del extract.dictionaries[channel][next(iter(extract.dictionaries[channel]))]


def break_plan_rows(extract):
    extract.plan[0] = replace(extract.plan[0], minimum=4.95, maximum=4.85)


def break_labels(extract):
    extract.labels.append(replace(extract.labels[0], row=99))


def break_insight_importance(extract):
    extract.insights[0] = replace(extract.insights[0], importance="urgent")


def break_insight_key(extract):
    extract.insights[0] = replace(extract.insights[0], metric="voc", dimension="problem")


def break_insight_duplicate(extract):
    extract.insights.append(replace(extract.insights[0], row=99, comment="Другой вывод"))


def break_insight_value(extract):
    extract.insights[0] = replace(extract.insights[0], value=datetime(2026, 4, 7))


def break_insight_channel(extract):
    extract.insights[0] = replace(extract.insights[0], channel="НЕТ-КАНАЛА")


def break_insight_date(extract):
    extract.insights[0] = replace(extract.insights[0], date=None)


def break_insight_item(extract):
    extract.insights[0] = replace(extract.insights[0], item="")


def break_insight_comment(extract):
    extract.insights[0] = replace(extract.insights[0], comment=None)


def break_emotion_class(extract):
    extract.ratings[0] = replace(extract.ratings[0], emotion_unknown=True)


def break_emotion_conflict(extract):
    extract.ratings[0] = replace(extract.ratings[0], emotion_conflict=True)
def break_audience_month(extract):
    """В сэмпле листа audience нет: поломка добавляет строку с нечитаемым месяцем."""
    extract.audience.append(vs.AudienceRow(row=2, channel=extract.channels[0], segment=None, month=None, mau=10, surveyed=1))


def break_audience_duplicate(extract):
    row = vs.AudienceRow(row=2, channel=extract.channels[0], segment="ММБ", month="2026-05", mau=10, surveyed=1)
    extract.audience.extend([row, replace(row, row=3)])


def break_audience_count(extract):
    extract.audience.append(vs.AudienceRow(row=2, channel=extract.channels[0], segment=None, month="2026-05", mau=-3, surveyed=1.5))


def break_firing_row(extract):
    extract.firing_problems.append("firings:2: нечитаемая дата срабатываний")


def break_feature_milestone(extract):
    """В сэмпле лист rollouts_data есть: поломка делает веху нечитаемой."""
    extract.features[0] = replace(extract.features[0], milestones=("первое августа", None, None))


def break_feature_name(extract):
    extract.features[0] = replace(extract.features[0], name=None)


def break_feature_flag(extract):
    extract.features[0] = replace(extract.features[0], not_planned_all="может быть")


def break_rollout_date(extract):
    extract.rollouts[0] = replace(extract.rollouts[0], date=None)


def break_rollout_channel(extract):
    extract.rollouts[0] = replace(extract.rollouts[0], channel="НЕТ-КАНАЛА")


def break_rollout_users_zero(extract):
    extract.rollouts[0] = replace(extract.rollouts[0], users=0)


def break_rollout_users_fraction(extract):
    extract.rollouts[0] = replace(extract.rollouts[0], users=2.5)


def break_rollout_users_text(extract):
    extract.rollouts[0] = replace(extract.rollouts[0], users="10k")


def break_incident_date(extract):
    extract.incidents[0] = replace(extract.incidents[0], date=None)


def break_incident_missing_start(extract):
    extract.incidents[0] = replace(extract.incidents[0], started_at=None, ended_at=datetime(2026, 5, 21, 10))


def break_incident_missing_end(extract):
    extract.incidents[0] = replace(extract.incidents[0], started_at=datetime(2026, 5, 21, 10), ended_at=None)


def break_incident_reversed_interval(extract):
    extract.incidents[0] = replace(extract.incidents[0], started_at=datetime(2026, 5, 21, 10),
                                   ended_at=datetime(2026, 5, 21, 9))


def break_incident_effect_over(extract):
    extract.incidents[0] = replace(extract.incidents[0], effect=150)


def break_incident_effect_text(extract):
    extract.incidents[0] = replace(extract.incidents[0], effect="12%")


# --- поломки обещаний сэмпла ------------------------------------------------


def break_voc_anchor_mean(extract):
    moved = 0
    for index in anchor_indexes(extract):
        if extract.ratings[index].mark == 5 and moved < 300:
            extract.ratings[index] = replace(extract.ratings[index], mark=3)
            moved += 1


def break_voc_anchor_count(extract):
    for index in reversed(anchor_indexes(extract)[-5:]):
        del extract.ratings[index]


def break_period_coverage(extract):
    hole = date(2026, 5, 15)
    extract.ratings = [rating for rating in extract.ratings if rating.appeal_date != hole]


def break_delta_signs(extract):
    """Остаётся один канал — падения VOC нет ни у кого."""
    extract.ratings = [r for r in extract.ratings if r.channel == cd.ANCHOR_CHANNEL]


def break_delta_signs_segments(extract):
    """Все сегменты двигаются одинаково — вид заглушки макета."""
    extract.ratings = [replace(rating, mark=5) for rating in extract.ratings]


def break_plan_states(extract):
    extract.plan = [replace(row, minimum=1.0, maximum=5.0) for row in extract.plan]


def break_corridor_crossing(extract):
    extract.plan = [
        replace(row, minimum=1.0, maximum=5.0) if row.channel == cd.ANCHOR_CHANNEL else row
        for row in extract.plan
    ]


def break_d04_all_planned(extract):
    """У каждого канала есть план на текущий период — срез без плана (D-04) пропадает."""
    first, last = cd.month_bounds(cd.ANCHOR_PERIOD)
    extract.plan = extract.plan + [
        vs.PlanRow(row=0, channel=channel, segment=None, period_from=first, period_to=last, minimum=1.0, maximum=5.0)
        for channel in extract.channels
    ]


def break_dip_day(extract):
    extract.ratings = [
        replace(rating, mark=5)
        if rating.appeal_date and rating.appeal_date.isoformat() == cd.DIP_DAY
        else rating
        for rating in extract.ratings
    ]


def break_antidriver(extract):
    """Продукт, который просел, поднимается обратно — рейтинг пуст."""
    extract.ratings = [
        replace(rating, mark=5)
        if cd.period_of(rating) == cd.ANCHOR_PERIOD and "Выписки" in cd.products_of(extract, rating)
        else rating
        for rating in extract.ratings
    ]


def break_empty_slice(extract):
    extract.ratings = [rating for rating in extract.ratings if rating.segment != "КИБ"]


def break_small_sample(extract):
    extract.ratings = extract.ratings + [
        replace(rating, voc_ccode=f"{rating.voc_ccode}-copy-{copy}")
        for rating in extract.ratings
        if rating.segment == "КИБ"
        for copy in range(cd.MIN_RATINGS)
    ]


def break_dictionaries_differ(extract):
    left, right = sorted(extract.dictionaries)[:2]
    for trigger, value in extract.dictionaries[left].items():
        if trigger in extract.dictionaries[right]:
            extract.dictionaries[right][trigger] = value


def break_multi_operation(extract):
    extract.ratings = [
        replace(rating, operation_name=rating.operations[0]) for rating in extract.ratings
    ]


def break_blank_markup(extract):
    extract.ratings = [
        replace(rating, domain="Платежи", problem_type="Ошибка", problem="Платёж висит")
        for rating in extract.ratings
    ]


def break_label_gaps(extract):
    extract.labels = extract.labels + [
        vs.LabelRow(row=100 + index, dimension="problem_type", code=code, label=code)
        for index, code in enumerate(
            {rating.problem_type for rating in extract.ratings if rating.problem_type}
        )
    ]


def break_agent_sample(extract):
    extract.insights = [row for row in extract.insights if row.date.isoformat() != cd.DIP_DAY]


def break_agent_sample_low(extract):
    extract.insights = [row for row in extract.insights if row.importance != "low"]


def break_event_sample_rollout(extract):
    extract.rollouts = [row for row in extract.rollouts if (vs.rollout_users(row.users) or 0) < 10000 or row.channel != cd.ANCHOR_CHANNEL]


def break_event_sample_incident(extract):
    extract.incidents = [row for row in extract.incidents if row.channel != cd.ANCHOR_CHANNEL]


def break_event_sample_all_channels(extract):
    extract.rollouts = [row for row in extract.rollouts if row.channel is not None]


def break_verbatim(extract):
    extract.ratings = [
        replace(rating, client_comment="Коротко.") if rating.client_comment else rating
        for rating in extract.ratings
    ]


def break_device_os(extract):
    extract.ratings = [
        replace(rating, device_os="Android") if rating.device_os == "and" else rating
        for rating in extract.ratings
    ]


def break_detail_expertise_only(extract):
    extract.ratings = [
        replace(rating, oslk_expertise_name=None) if not rating.client_comment else rating
        for rating in extract.ratings
    ]


def break_detail_category(extract):
    extract.ratings = [replace(rating, category_group=None) for rating in extract.ratings]


def break_detail_app_version(extract):
    extract.ratings = [replace(rating, app_version=None) for rating in extract.ratings]


def break_detail_role(extract):
    extract.ratings = [replace(rating, role=None) for rating in extract.ratings]


def break_detail_role_everywhere(extract):
    extract.ratings = [replace(rating, role=rating.role or "ЛПР") for rating in extract.ratings]


def break_detail_ios(extract):
    extract.ratings = [
        replace(rating, device_os="and") if rating.device_os == "ios" else rating
        for rating in extract.ratings
    ]


def break_role_ratings(extract):
    """Роль осталась в счётчике и в обычной выгрузке, но в выгрузке VOC 2.1 её оценок нет в одном канале."""
    extract.voc21.ratings = [replace(rating, role=None) if (rating.channel, rating.role) == ("НИБ", "Альфа-Босс") else rating
                             for rating in extract.voc21.ratings]


def break_role_export(extract):
    extract.voc21 = None


def break_role_shared_scenario(extract):
    extract.voc21.ratings = [replace(extract.voc21.ratings[0], scenario="Использование мобильного приложения"), *extract.voc21.ratings[1:]]


def break_role_firings(extract):
    extract.firings = [row for row in extract.firings if (row.channel, row.role, row.date) != ("НИБ", "ЛПР", date(2026, 4, 12))]


def break_role_scenario(extract):
    extract.scenarios = {**extract.scenarios, "АБМ": {**extract.scenarios["АБМ"], "Отправка платежа": None}}


def break_role_scenario_products(extract):
    extract.scenarios = {**extract.scenarios, "АБМ": {**extract.scenarios["АБМ"], "Отправка платежа": "Вход по коду"}}


def break_role_plan(extract):
    """План VOC 1.0 вместо плана VOC 2.1 не подставляется."""
    extract.plan = [replace(row, version=None) if row.channel == "НИБ" else row for row in extract.plan]


CASES = [
    ("channel-sheet", break_channel_sheet),
    ("required-fields", break_required_fields),
    ("ccode-unique", break_ccode_unique),
    ("mark-range", break_mark_range),
    ("distribution", break_distribution),
    ("unmapped-trigger", break_unmapped_trigger),
    ("plan-rows", break_plan_rows),
    ("labels", break_labels),
    ("insight-rows", break_insight_importance),
    ("insight-rows", break_insight_key),
    ("insight-rows", break_insight_duplicate),
    ("insight-rows", break_insight_value),
    ("insight-rows", break_insight_channel),
    ("insight-rows", break_insight_date),
    ("insight-rows", break_insight_item),
    ("insight-rows", break_insight_comment),
    ("device-os", break_device_os),
    ("rollout-rows", break_rollout_date),
    ("rollout-rows", break_rollout_channel),
    ("rollout-rows", break_rollout_users_zero),
    ("rollout-rows", break_rollout_users_fraction),
    ("rollout-rows", break_rollout_users_text),
    ("emotion-class", break_emotion_class),
    ("emotion-class", break_emotion_conflict),
    ("audience-rows", break_audience_month),
    ("audience-rows", break_audience_duplicate),
    ("audience-rows", break_audience_count),
    ("firing-rows", break_firing_row),
    ("feature-rows", break_feature_milestone),
    ("feature-rows", break_feature_name),
    ("feature-rows", break_feature_flag),
    ("incident-rows", break_incident_date),
    ("incident-rows", break_incident_missing_start),
    ("incident-rows", break_incident_missing_end),
    ("incident-rows", break_incident_reversed_interval),
    ("incident-rows", break_incident_effect_over),
    ("incident-rows", break_incident_effect_text),
    ("voc-anchor", break_voc_anchor_mean),
    ("voc-anchor", break_voc_anchor_count),
    ("period-coverage", break_period_coverage),
    ("delta-signs", break_delta_signs),
    ("delta-signs", break_delta_signs_segments),
    ("plan-states", break_plan_states),
    ("plan-states", break_d04_all_planned),
    ("corridor-crossing", break_corridor_crossing),
    ("dip-day", break_dip_day),
    ("antidriver", break_antidriver),
    ("empty-slice", break_empty_slice),
    ("small-sample", break_small_sample),
    ("dictionary-differs", break_dictionaries_differ),
    ("multi-operation", break_multi_operation),
    ("blank-markup", break_blank_markup),
    ("label-gaps", break_label_gaps),
    ("verbatim", break_verbatim),
    ("detail-columns", break_detail_expertise_only),
    ("detail-columns", break_detail_ios),
    ("detail-columns", break_detail_role),
    ("detail-columns", break_detail_role_everywhere),
    ("detail-columns", break_detail_category),
    ("detail-columns", break_detail_app_version),
    ("agent-sample", break_agent_sample),
    ("agent-sample", break_agent_sample_low),
    ("event-sample", break_event_sample_rollout),
    ("event-sample", break_event_sample_incident),
    ("event-sample", break_event_sample_all_channels),
    ("role-weighted", break_role_ratings),
    ("role-weighted", break_role_export),
    ("role-weighted", break_role_shared_scenario),
    ("role-weighted", break_role_firings),
    ("role-weighted", break_role_scenario),
    ("role-weighted", break_role_scenario_products),
    ("role-weighted", break_role_plan),
]


def check_plan_record_cases(run: Run, extract: vs.Extract) -> None:
    """Запись плана в проверке выбирается как `planFor` в браузере (R-32)."""
    first, last = cd.month_bounds(cd.ANCHOR_PERIOD)
    channel_row = cd.plan_record(extract, cd.ANCHOR_CHANNEL, None, cd.ANCHOR_PERIOD)
    run.expect(
        channel_row is not None and cd.plan_record(extract, cd.ANCHOR_CHANNEL, "ММБ", cd.ANCHOR_PERIOD) is channel_row,
        "сегмент без своей записи читается по коридору канала",
    )
    own = vs.PlanRow(row=0, channel=cd.ANCHOR_CHANNEL, segment="ММБ", period_from=first, period_to=last, minimum=1.0, maximum=5.0)
    with_own = replace(extract, plan=[*extract.plan, own])
    run.expect(cd.plan_record(with_own, cd.ANCHOR_CHANNEL, "ММБ", cd.ANCHOR_PERIOD) is own, "своя запись сегмента главнее канальной")
    spanning = vs.PlanRow(row=0, channel="НИБ", segment=None, period_from=date(first.year, first.month - 1, 1), period_to=last, minimum=1.0, maximum=5.0)
    partial = vs.PlanRow(row=0, channel="НИБ", segment=None, period_from=date(first.year, first.month, 10), period_to=last, minimum=1.0, maximum=5.0)
    run.expect(cd.plan_record(replace(extract, plan=[spanning]), "НИБ", None, cd.ANCHOR_PERIOD) is spanning, "запись на два месяца покрывает каждый из них")
    run.expect(cd.plan_record(replace(extract, plan=[partial]), "НИБ", None, cd.ANCHOR_PERIOD) is None, "запись на часть месяца период не покрывает")


def check_arithmetic_cases(run: Run) -> None:
    """Инварианты, нарушение которых — свойство чисел, а не строки."""
    inconsistent = mini_extract(
        {
            (cd.ANCHOR_CHANNEL, cd.ANCHOR_PERIOD, "ММБ"): (8, 37),
            (cd.ANCHOR_CHANNEL, cd.PREVIOUS_PERIOD, "ММБ"): (8, 38),
        }
    )
    run.expect(
        bool(cd.check_delta_consistency(inconsistent)),
        "delta-consistency падает, когда дельта не совпадает с показанными значениями",
        f"4.625 → 4.62 и 4.75: дельта −0.12, а по показанным −0.13",
    )
    run.expect(
        not cd.check_delta_consistency(
            mini_extract(
                {
                    (cd.ANCHOR_CHANNEL, cd.ANCHOR_PERIOD, "ММБ"): (100, 490),
                    (cd.ANCHOR_CHANNEL, cd.PREVIOUS_PERIOD, "ММБ"): (100, 486),
                }
            )
        ),
        "delta-consistency молчит на согласованных значениях",
    )


def check_share_digits(run: Run, extract: vs.Extract) -> None:
    """Целые проценты не воспроизводят VOC карточки — это и есть `D-40`."""
    digits = cd.SHARE_DIGITS
    try:
        cd.SHARE_DIGITS = 0
        problems = cd.check_distribution_card(extract)
    finally:
        cd.SHARE_DIGITS = digits
    run.expect(
        bool(problems),
        "distribution-card падает на целых процентах (контроль D-40)",
        str(problems[:2]),
    )


def check_event_values(run: Run, extract: vs.Extract) -> None:
    """Корректные формы раскаток и аварий проходят: эффект долей и процентами, пустой канал (R-39)."""
    run.expect(
        [vs.incident_effect(value) for value in (0, 0.12, 1, 12, 100, 12.5, -0.1, -15, -100, -150, 150)] == [0.0, 0.12, 1.0, 0.12, 1.0, 0.125, -0.1, -0.15, -1.0, None, None],
        "эффект аварии: доля 0…1 остаётся долей, проценты >1…100 приводятся к доле, отрицательный остаётся отрицательным — ошибка источника",
    )
    run.expect(
        [vs.rollout_users(value) for value in (1, 10000, 10000.0)] == [1, 10000, 10000]
        and all(vs.rollout_users(value) is None for value in (0, -5, 2.5, True, "10000", None)),
        "пользователей раскатки: целое больше нуля, без bool и текста",
    )
    accepted = replace(
        extract,
        rollouts=[replace(row, channel=None, users=None) for row in extract.rollouts],
        incidents=[replace(row, channel=None, effect=12) for row in extract.incidents],
    )
    run.expect(
        not cd.check_rollout_rows(accepted) and not cd.check_incident_rows(accepted),
        "пустой канал — событие всех каналов, неизвестные пины и эффект в процентах проходят проверку",
    )
    external = replace(extract, incidents=[replace(row, channel="Внешний канал") for row in extract.incidents])
    run.expect(not cd.check_incident_rows(external), "аварии каналов без оценок проходят проверку (J-22)")
    empty = replace(extract, rollouts=[], incidents=[])
    run.expect(
        not cd.check_rollout_rows(empty) and not cd.check_incident_rows(empty),
        "без листов rollouts и incidents проверки молчат: листы необязательны",
    )


def section_program(sample: Path, workspace: Path, run: Run) -> None:
    """Программа check_data печатает каждую проверку реестра."""
    print("\n== программа проверки ==")
    full = run_tool("check_data.py", "--source", str(sample), "--sample")
    run.expect(full.returncode == 0, "check_data проходит на корректной выгрузке", full.stdout[-600:])
    missing = [code for code in cd.ALL_CHECKS if f"      {code}\n" not in full.stdout]
    run.expect(
        not missing,
        "программа печатает каждую проверку из реестра",
        f"нет в отчёте: {missing}",
    )
    extract_only = run_tool("check_data.py", "--source", str(sample))
    leaked = [code for code, _ in cd.SAMPLE_CHECKS if f"      {code}\n" in extract_only.stdout]
    run.expect(
        not leaked,
        "без --sample проверки сэмпла не запускаются",
        f"просочились: {leaked}",
    )


def section_invariants(sample: Path, workspace: Path, run: Run) -> None:
    """Каждый инвариант молчит на корректной выгрузке и падает на намеренной поломке."""
    print("\n== на корректной выгрузке молчат все ==")
    base = vs.load(sample)
    for code, check in cd.ALL_CHECKS.items():
        problems = check(base)
        run.expect(not problems, f"{code} молчит", str(problems[:2])[:200])

    print("\n== каждый инвариант ломается намеренно ==")
    for code, mutation in CASES:
        broken = copy_of(base)
        mutation(broken)
        run.expect(bool(cd.ALL_CHECKS[code](broken)), f"{code} падает после «{mutation.__name__}»")
    check_arithmetic_cases(run)
    check_plan_record_cases(run, vs.load(sample))
    check_share_digits(run, base)
    check_event_values(run, base)

    covered = {code for code, _ in CASES} | {"delta-consistency", "distribution-card"}
    run.expect(
        not (set(cd.ALL_CHECKS) - covered),
        "у каждой проверки есть намеренная поломка",
        f"без поломки: {sorted(set(cd.ALL_CHECKS) - covered)}",
    )
    run.expect(
        not unregistered_checks(),
        "каждая написанная проверка попала в реестр",
        f"вне реестра: {unregistered_checks()}",
    )
    cd.check_never_registered = lambda extract: []
    try:
        run.expect(
            unregistered_checks() == ["check_never_registered"],
            "проверка вне реестра обнаруживается (контроль механизма)",
            f"нашлось: {unregistered_checks()}",
        )
    finally:
        del cd.check_never_registered


def section_schema(sample: Path, workspace: Path, run: Run) -> None:
    """Схема выгрузки: переименованные, удалённые и переставленные колонки."""
    out = workspace / "site-data"
    print("\n== схема выгрузки ==")

    renamed = workspace / "renamed-column.xlsx"
    workbook = load_workbook(sample)
    workbook[cd.ANCHOR_CHANNEL].cell(row=1, column=7).value = "MARK"
    workbook.save(renamed)
    schema = run_tool("check_data.py", "--source", str(renamed))
    run.expect(
        schema.returncode != 0 and "ОШИБКА  schema" in schema.stdout,
        "переименованная колонка ловится как schema",
        schema.stdout[-300:],
    )

    no_role = workspace / "no-role-column.xlsx"
    workbook = load_workbook(sample)
    for sheet in workbook.worksheets:
        header = [cell.value for cell in sheet[1]]
        if vs.ROLE_COLUMN in header:
            sheet.delete_cols(header.index(vs.ROLE_COLUMN) + 1)
    workbook.save(no_role)
    without_role = vs.load(no_role)
    run.expect(
        all(rating.role is None for rating in without_role.ratings) and any(rating.role for rating in vs.load(sample).ratings),
        "выгрузка без role_name собирается, роль пуста (R-31)",
    )
    converted = run_tool("xlsx_to_json.py", "--source", str(no_role), "--out", str(workspace / "no-role-site"))
    run.expect(
        converted.returncode == 0 and "фильтр «Роли» скрыт" in converted.stdout,
        "выгрузка без role_name объявляет, что фильтр «Роли» скрыт (R-31)",
        converted.stdout[-300:] + converted.stderr[-300:],
    )

    moved_role = workspace / "moved-role-column.xlsx"
    workbook = load_workbook(sample)
    for sheet in workbook.worksheets:
        header = [cell.value for cell in sheet[1]]
        if vs.ROLE_COLUMN in header:
            role_at = header.index(vs.ROLE_COLUMN) + 1
            sheet.insert_cols(role_at)
            sheet.cell(row=1, column=role_at, value="extra_column")
            sheet.cell(row=1, column=role_at + 1, value=" ROLE_NAME ")
    workbook.save(moved_role)
    run.expect(
        [rating.role for rating in vs.load(moved_role).ratings] == [rating.role for rating in vs.load(sample).ratings],
        "колонка роли находится по имени без учёта регистра и после лишних колонок (R-31)",
    )

    no_detail = workspace / "no-detail-column.xlsx"
    workbook = load_workbook(sample)
    workbook[cd.ANCHOR_CHANNEL].delete_cols(len(vs.RATING_COLUMNS))
    workbook.save(no_detail)
    schema = run_tool("check_data.py", "--source", str(no_detail))
    run.expect(
        schema.returncode != 0 and "app_os_version" in schema.stdout,
        "лист оценок без признака детализации называет недостающую колонку",
        schema.stdout[-300:],
    )

    text_mark = workspace / "text-mark.xlsx"
    workbook = load_workbook(sample)
    workbook[cd.ANCHOR_CHANNEL].cell(row=2, column=7).value = "5"
    workbook.save(text_mark)
    report = run_tool("check_data.py", "--source", str(text_mark))
    run.expect(
        report.returncode != 0
        and "ОШИБКА  mark-range" in report.stdout
        and "Traceback" not in report.stderr
        and "labels" in report.stdout,
        "текст в MARK1_VALUE даёт код проверки, а не traceback, и отчёт доходит до конца",
        report.stderr[-300:],
    )

    broken_mark = run_tool("xlsx_to_json.py", "--source", str(text_mark), "--out", str(out))
    run.expect(
        broken_mark.returncode != 0 and "MARK1_VALUE" in broken_mark.stderr,
        "конвертер сам отказывается писать нечисловую оценку",
        broken_mark.stderr[-200:],
    )


def section_converter(sample: Path, workspace: Path, run: Run) -> None:
    """Вывод конвертера на корректной выгрузке."""
    out = workspace / "site-data"
    print("\n== конвертер ==")
    base = vs.load(sample)
    convert = run_tool("xlsx_to_json.py", "--source", str(sample), "--out", str(out))
    run.expect(convert.returncode == 0, "конвертер проходит", convert.stderr)

    manifest = json.loads((out / "manifest.json").read_text())
    by_role = {file["role"]: file for file in manifest["files"]}
    ratings = json.loads((out / by_role["ratings"]["name"]).read_text())
    verbatim = json.loads((out / by_role["verbatim"]["name"]).read_text())
    reference = json.loads((out / by_role["reference"]["name"]).read_text())

    run.expect(
        all(type(row.get("has_feedback")) is bool for row in ratings),
        "каждый факт ratings содержит Boolean has_feedback без lazy-зависимости",
    )
    run.expect(
        all("client_comment" not in row and "oslk_expertise_name" not in row for row in ratings),
        "тексты ОС не попадают в ratings",
    )
    run.expect(all("answer_date" not in row for row in ratings), "ANSWER_DATE не попадает (D-06)")
    run.expect(
        any(len(row["operations"]) > 1 for row in ratings),
        "OPERATION_NAME развёрнут конвертером (§7)",
    )
    run.expect(
        any(row["problem"] is None and row["domain"] is None for row in ratings),
        "оценки без разметки сохранены как null (D-11)",
    )
    run.expect(
        all("role" in row for row in ratings)
        and any(row["role"] for row in ratings)
        and any(row["role"] is None for row in ratings),
        "ratings несёт роль: есть оценки с ролью и без неё (R-31)",
    )
    run.expect(
        all("device_os" in row and "category" in row for row in ratings)
        and {row["device_os"] for row in ratings} == {"and", "ios", None}
        and any(row["category"] for row in ratings) and any(row["category"] is None for row in ratings),
        "ratings несёт device_os и категорию негатива, пустые — null (R-38)",
    )
    run.expect(
        all(
            ratings_row["device_os"] == item["device_os"] and ratings_row["category"] == item["category"]
            and ratings_row.get("category_group") == item["category_group"]
            for ratings_row in ratings
            for item in [verbatim["items"].get(ratings_row["voc_ccode"])]
            if item
        ),
        "device_os и категория в ratings совпадают с lazy-файлом verbatim (R-38)",
    )
    run.expect(
        any(row.get("app_version") for row in ratings)
        and not any("app_version" in row and not row["app_version"] for row in ratings)
        and any("app_version" not in row for row in ratings)
        and all(
            ratings_row.get("app_version") == item["app_version"]
            for ratings_row in ratings
            for item in [verbatim["items"].get(ratings_row["voc_ccode"])]
            if item
        ),
        "ratings несёт непустую версию и совпадает с verbatim; пустая версия ключа не занимает (J-112)",
    )
    run.expect(
        reference["rollouts"]
        and all(set(row) == {"channel", "date", "users", "feature"} for row in reference["rollouts"])
        and any(row["channel"] == cd.ANCHOR_CHANNEL and row["users"] == 10000 for row in reference["rollouts"])
        and any(row["channel"] is None for row in reference["rollouts"]),
        "reference несёт раскатки: канал, дата, пользователи, фича; пустой канал — null (R-39)",
        str(reference.get("rollouts"))[:300],
    )
    # J-?: синтетика размечена по эмоциям только за май — апрель без разметки: null, не накал 0
    unlabelled = [row for row in ratings if row["appeal_date"] < "2026-05-01"]
    run.expect(
        reference.get("emotions", {}).get("labelled_from") == {channel: "2026-05" for channel in reference["channels"]}
        and unlabelled and not any("emotion" in row or "emotion_intensity" in row for row in unlabelled)
        and any(row.get("emotion_intensity") == 0 for row in ratings),
        "месяц без разметки — null (ключа нет), не накал 0; reference.emotions.labelled_from — первый размеченный месяц канала",
        str(reference.get("emotions"))[:200],
    )
    run.expect(
        reference["incidents"]
        and all(set(row) == {"channel", "date", "effect", "description"} for row in reference["incidents"])
        and all(0 <= row["effect"] <= 1 for row in reference["incidents"])
        and any(row["effect"] == 0.05 for row in reference["incidents"]),
        "reference несёт аварии, эффект в процентах приведён к доле (R-39)",
        str(reference.get("incidents"))[:300],
    )
    detail = list(verbatim["items"].values())
    run.expect(
        any(item["oslk_expertise_name"] and not item["client_comment"] for item in detail)
        and any(item["device_os"] and item["app_version"] for item in detail)
        and any(item["category_group"] and item["category"] for item in detail),
        "verbatim несёт экспертизу и признаки детализации (D-05, D-17)",
    )
    run.expect(
        isinstance(manifest["files"], list) and set(by_role) == {"ratings", "verbatim", "reference", "pins", "firings", "ratings-21", "verbatim-21"},
        "files — массив, файл ищется по role (D-38)",
    )
    pins = json.loads((out / by_role["pins"]["name"]).read_text())["items"]
    run.expect(
        any(code not in verbatim["items"] for code in pins)
        and {tuple(pair) for pair in pins.values()} != {(None, None)}
        and all("legalclientid" not in row for row in ratings),
        "pins несёт и оценки без текста, в ratings пинов нет (J-349)",
    )
    run.expect(
        all(
            file["name"].startswith(file["role"] + ".") and len(file["name"].split(".")) == 3
            for file in manifest["files"]
        ),
        "имена файлов содержат хэш содержимого (D-36)",
    )
    run.expect(
        manifest["period"]
        == {
            "from": "2026-04-01",
            "to": "2026-05-31",
            "current": cd.ANCHOR_PERIOD,
            "previous": cd.PREVIOUS_PERIOD,
        }
        and manifest["generated_at"].endswith("+00:00"),
        "manifest несёт период выгрузки, период по умолчанию и время сборки (D-35, D-41)",
        str(manifest["period"]),
    )
    run.expect(
        set(reference["labels"]) <= set(vs.LABEL_DIMENSIONS.values()),
        "измерения labels приведены к каноническим id (D-39)",
        str(list(reference["labels"])),
    )
    run.expect(
        reference["operations"]["АБМ"]["Отправка платежа"]
        != reference["operations"]["НИБ"]["Отправка платежа"],
        "справочник переносится с разбивкой по каналам (§3.2)",
    )
    run.expect(
        by_role["ratings"]["rows"] == len(ratings) == len(base.ratings),
        "число строк в манифесте совпадает с выгрузкой",
    )

    foreign = out / "site-config.json"
    foreign.write_text("{}")
    stale = out / "ratings.000000000000.json"
    stale.write_text("[]")
    run_tool("xlsx_to_json.py", "--source", str(sample), "--out", str(out))
    run.expect(not stale.exists(), "прежние версии своих файлов удаляются")
    run.expect(foreign.exists(), "чужой файл в каталоге вывода не трогается")


def section_refusals(sample: Path, workspace: Path, run: Run) -> None:
    """Конвертер отказывается писать некорректные ответы агента; листы событий необязательны."""
    print("\n== конвертер: отказы ==")
    out = workspace / "site-data"
    dated_value = workspace / "dated-insight-value.xlsx"
    workbook = load_workbook(sample)
    workbook[vs.INSIGHTS_SHEET].cell(row=2, column=vs.INSIGHT_COLUMNS.index("value") + 1).value = datetime(2026, 4, 7)
    workbook.save(dated_value)
    dated = run_tool("xlsx_to_json.py", "--source", str(dated_value), "--out", str(out))
    run.expect(
        dated.returncode != 0 and f"{vs.INSIGHTS_SHEET}:2: нечисловой value" in dated.stderr and "2026-04-07" not in dated.stderr and "Traceback" not in dated.stderr,
        "конвертер отказывается писать дату вместо значения ответа агента, без traceback",
        dated.stderr[-300:],
    )

    undated = workspace / "undated-insight.xlsx"
    workbook = load_workbook(sample)
    workbook[vs.INSIGHTS_SHEET].cell(row=2, column=vs.INSIGHT_COLUMNS.index("date") + 1).value = None
    workbook.save(undated)
    no_date = run_tool("xlsx_to_json.py", "--source", str(undated), "--out", str(out))
    run.expect(
        no_date.returncode != 0 and f"{vs.INSIGHTS_SHEET}:2: пустая" in no_date.stderr and "Traceback" not in no_date.stderr,
        "конвертер отказывается писать ответ агента без даты",
        no_date.stderr[-300:],
    )

    no_events = workspace / "no-event-sheets.xlsx"
    workbook = load_workbook(sample)
    del workbook[vs.ROLLOUTS_SHEET]
    del workbook[vs.INCIDENTS_SHEET]
    workbook.save(no_events)
    without_events = run_tool("xlsx_to_json.py", "--source", str(no_events), "--out", str(workspace / "no-events-site"))
    events_manifest = json.loads((workspace / "no-events-site" / "manifest.json").read_text())
    events_reference = json.loads(
        (workspace / "no-events-site" / next(f["name"] for f in events_manifest["files"] if f["role"] == "reference")).read_text()
    )
    run.expect(
        without_events.returncode == 0 and events_reference["rollouts"] == [] and events_reference["incidents"] == [],
        "без листов rollouts и incidents сборка проходит, массивы пусты (R-39)",
        without_events.stderr[-300:],
    )


def section_events(sample: Path, workspace: Path, run: Run) -> None:
    """Недопустимые значения и колонки листов событий."""
    print("\n== листы событий ==")
    out = workspace / "site-data"
    for sheet_name, column, bad, code in (
        (vs.ROLLOUTS_SHEET, "пользователей", "10k", "users"),
        (vs.INCIDENTS_SHEET, "эффект", 150, "effect"),
        (vs.INCIDENTS_SHEET, "дата", "31.02.2026", "дата"),
        (vs.ROLLOUTS_SHEET, "канал", "SYNTH-CHANNEL", "канал"),
    ):
        broken_event = workspace / f"broken-{sheet_name}-{code}.xlsx"
        workbook = load_workbook(sample)
        columns = vs.ROLLOUT_COLUMNS if sheet_name == vs.ROLLOUTS_SHEET else vs.INCIDENT_COLUMNS
        workbook[sheet_name].cell(row=2, column=columns.index(column) + 1).value = bad
        workbook.save(broken_event)
        built = run_tool("xlsx_to_json.py", "--source", str(broken_event), "--out", str(out))
        checked_event = run_tool("check_data.py", "--source", str(broken_event), "--safe-report")
        expected_code = "rollout-rows" if sheet_name == vs.ROLLOUTS_SHEET else "incident-rows"
        run.expect(
            built.returncode != 0 and f"{sheet_name}:2:" in built.stderr and "Traceback" not in built.stderr
            and checked_event.returncode != 0 and f"ОШИБКА  {expected_code}" in checked_event.stdout
            and str(bad) not in checked_event.stdout and str(bad) not in built.stderr,
            f"{sheet_name}: «{column}» с недопустимым значением роняет конвертер и check_data, safe-report без значения",
            (built.stderr + checked_event.stdout)[-300:],
        )

    renamed_event = workspace / "renamed-event-column.xlsx"
    workbook = load_workbook(sample)
    workbook[vs.ROLLOUTS_SHEET].cell(row=1, column=3).value = "users"
    workbook.save(renamed_event)
    renamed_check = run_tool("check_data.py", "--source", str(renamed_event))
    run.expect(
        renamed_check.returncode != 0 and "ОШИБКА  schema" in renamed_check.stdout,
        "переименованная колонка листа rollouts ловится как schema: каждый лист опознан или разбор падает",
        renamed_check.stdout[-300:],
    )


def section_intervals(sample: Path, workspace: Path, run: Run) -> None:
    """Интервалы аварий внешнего канала."""
    print("\n== интервалы аварий ==")
    for index, (start, end, valid) in enumerate((
        (datetime(2026, 5, 21, 23, 59, 50), datetime(2026, 5, 22, 0, 0, 15), True),
        (None, datetime(2026, 5, 22, 0, 0, 15), False),
        (datetime(2026, 5, 21, 23, 59, 50), None, False),
        (None, None, False),
        (datetime(2026, 5, 22, 0, 0, 15), datetime(2026, 5, 21, 23, 59, 50), False),
    )):
        interval_source = workspace / f"interval-incident-{index}.xlsx"
        workbook = load_workbook(sample)
        del workbook[vs.INCIDENTS_SHEET]
        sheet = workbook.create_sheet(vs.INCIDENTS_SHEET)
        sheet.append(vs.INCIDENT_INTERVAL_COLUMNS)
        sheet.append(["SENSITIVE-EXTERNAL-CHANNEL", start, end, 12, "SENSITIVE-DESCRIPTION"])
        workbook.save(interval_source)
        workbook.close()
        interval_out = workspace / f"interval-site-{index}"
        built = run_tool("xlsx_to_json.py", "--source", str(interval_source), "--out", str(interval_out))
        checked_event = run_tool("check_data.py", "--source", str(interval_source), "--safe-report")
        if valid:
            reference_files = list(interval_out.glob("reference*.json"))
            interval_rows = json.loads(reference_files[0].read_text())["incidents"] if reference_files else []
            run.expect(
                built.returncode == 0 and checked_event.returncode == 0 and len(interval_rows) == 1
                and interval_rows[0]["date"] == "2026-05-21"
                and interval_rows[0]["started_at"] == "2026-05-21T23:59:50"
                and interval_rows[0]["ended_at"] == "2026-05-22T00:00:15"
                and interval_rows[0]["duration_seconds"] == 25,
                "интервал аварии внешнего канала сохраняет время и длительность через полночь (J-22)",
            )
        else:
            run.expect(
                built.returncode != 0 and checked_event.returncode != 0
                and "incidents:2:" in built.stderr and "ОШИБКА  incident-rows" in checked_event.stdout
                and "Traceback" not in built.stderr
                and "SENSITIVE" not in built.stderr + checked_event.stdout,
                f"сломанный интервал аварии {index} роняет конвертер и check_data без исходных значений",
            )


def section_unmapped(sample: Path, workspace: Path, run: Run) -> None:
    """Несопоставленный триггер (D-12)."""
    out = workspace / "site-data"
    print("\n== несопоставленный триггер (D-12) ==")
    trimmed = workspace / "trimmed-dictionary.xlsx"
    workbook = load_workbook(sample)
    sheet = workbook[vs.DICTIONARY_SHEET_PREFIX + cd.ANCHOR_CHANNEL]
    dropped = sheet.cell(row=2, column=1).value
    sheet.delete_rows(2)
    workbook.save(trimmed)

    strict = run_tool("xlsx_to_json.py", "--source", str(trimmed), "--out", str(out))
    run.expect(
        strict.returncode != 0 and dropped in strict.stderr,
        "конвертер падает и печатает несопоставленные значения",
        strict.stderr[-300:],
    )
    relaxed = run_tool(
        "xlsx_to_json.py", "--source", str(trimmed), "--out", str(out), "--allow-unmapped"
    )
    run.expect(relaxed.returncode == 0, "--allow-unmapped не роняет сборку", relaxed.stderr)
    manifest = json.loads((out / "manifest.json").read_text())
    reference = json.loads(
        (out / next(f["name"] for f in manifest["files"] if f["role"] == "reference")).read_text()
    )
    run.expect(
        reference["operations"][cd.ANCHOR_CHANNEL][dropped]["product"] == "Без сопоставления"
        and any(item["operation"] == dropped for item in manifest["unmapped_operations"]),
        "несопоставленный триггер попадает в группу «Без сопоставления»",
    )
    checked = run_tool("check_data.py", "--source", str(trimmed))
    run.expect(
        "ОШИБКА  unmapped-trigger" in checked.stdout,
        "check_data тоже ловит отставший справочник",
        checked.stdout[-300:],
    )


def section_normalization(sample: Path, workspace: Path, run: Run) -> None:
    """Нормализация измерений (D-39)."""
    out = workspace / "site-data"
    print("\n== нормализация измерений (D-39) ==")
    typo = workspace / "typo-dimension.xlsx"
    workbook = load_workbook(sample)
    sheet = workbook[vs.LABELS_SHEET]
    written = sheet.cell(row=2, column=1).value
    sheet.cell(row=2, column=1).value = f"{written}л"
    workbook.save(typo)

    broken = run_tool("xlsx_to_json.py", "--source", str(typo), "--out", str(out))
    run.expect(
        broken.returncode != 0 and f"{written}л" in broken.stderr,
        "опечатка в измерении роняет конвертер и печатает написанное значение",
        broken.stderr[-300:],
    )
    checked_labels = run_tool("check_data.py", "--source", str(typo))
    run.expect(
        checked_labels.returncode != 0,
        "check_data тоже ловит опечатку в измерении",
        (checked_labels.stdout + checked_labels.stderr)[-300:],
    )


def section_threshold(sample: Path, workspace: Path, run: Run) -> None:
    """Порог объёма (D-37)."""
    out = workspace / "site-data"
    print("\n== порог объёма (D-37) ==")
    over = run_tool(
        "xlsx_to_json.py", "--source", str(sample), "--out", str(out), "--max-gzip-mb", "0.01"
    )
    run.expect(
        "ВНИМАНИЕ" in over.stderr and "предагрегировать" in over.stderr,
        "превышение порога gzip даёт предупреждение",
        over.stderr[-200:],
    )
    under = run_tool("xlsx_to_json.py", "--source", str(sample), "--out", str(out))
    run.expect("ВНИМАНИЕ" not in under.stderr, "в пределах порога предупреждения нет")


SECTIONS = (section_program, section_invariants, section_schema, section_converter, section_refusals, section_events, section_intervals, section_unmapped, section_normalization, section_threshold)


def run_section(name: str, sample: Path, workspace: Path) -> tuple[str, int]:
    """Раздел в своём процессе: свой каталог, свой вывод; исключение — провал раздела, а не всего прогона."""
    section = next(s for s in SECTIONS if s.__name__ == name)
    run, buffer, started = Run(), io.StringIO(), time.monotonic()
    folder = workspace / name
    folder.mkdir()
    with contextlib.redirect_stdout(buffer):
        try:
            section(sample, folder, run)
        except Exception:  # noqa: BLE001
            run.failed += 1
            print(f"ПРОВАЛ  раздел {name} упал\n{traceback.format_exc()}")
        print(f"        {name}: {time.monotonic() - started:.1f} с")
    return buffer.getvalue(), run.failed


def main() -> int:
    run = Run()
    workspace = Path(tempfile.mkdtemp(prefix="voc-pipeline-"))
    sample = workspace / "voc-dashboard.xlsx"
    twin = workspace / "twin.xlsx"

    print("== генератор ==")
    with ThreadPoolExecutor(max_workers=2) as pool:
        first, _ = pool.map(lambda target: run_tool("make_sample_data.py", "--out", str(target)), (sample, twin))
    run.expect(first.returncode == 0, "генератор проходит", first.stderr)
    run.expect(
        sample.read_bytes() == twin.read_bytes(),
        "два прогона дают байт-в-байт одинаковый файл",
    )
    committed = ROOT / "data" / "voc-dashboard.xlsx"
    if committed.exists():
        run.expect(
            committed.read_bytes() == sample.read_bytes(),
            "закоммиченный xlsx совпадает со свежей генерацией",
            "перегенерируйте data/voc-dashboard.xlsx",
        )

    # Разделы независимы: каждый грузит книгу и зовёт конвертер сам, поэтому идут параллельно.
    with ProcessPoolExecutor(max_workers=min(len(SECTIONS), os.cpu_count() or 1)) as pool:
        futures = [pool.submit(run_section, s.__name__, sample, workspace) for s in SECTIONS]
        for future in futures:
            output, failed = future.result()
            print(output, end="")
            run.failed += failed

    print()
    if run.failed:
        print(f"провалено проверок: {run.failed}", file=sys.stderr)
        return 1
    print(f"все проверки пройдены, рабочая копия: {workspace}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
