"""Конвертер data/*.xlsx → site/data/*.json (docs/data-model.md §7).

Разбор xlsx вынесен в deploy: parser для `.xlsx` весит больше, чем все данные
дашборда, а сами данные меняются редко и одинаковы для всех.

Что делает конвертер, а не браузер:
- разворачивает многозначный `OPERATION_NAME` в массив `operations` (§5.2);
- проверяет join (канал, триггер) по справочнику и падает на несопоставленных
  значениях (`D-12`), если не передан `--allow-unmapped`;
- выбрасывает `ANSWER_DATE` (`D-06`);
- разносит факты и тексты по разным файлам, чтобы страница не тянула
  комментарии при открытии (§7).
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import re
import sys
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from voc_schema import (
    ANNOTATION_FIELDS,
    AUDIENCE_SHEET, EMOTION_FIELDS, INSIGHTS_SHEET, MARKS, PIN_FIELDS, ROLE_COLUMN, ROLLOUTS_SHEET, Extract, FeatureRow,
    SchemaError, audience_count, feature_date, feature_flag, feature_os, feature_problems, feature_title, feature_version, incident_effect,
    incident_problems, load, rollout_users,
)

DEFAULT_SOURCE = Path("data/voc-dashboard.xlsx")
DEFAULT_OUTPUT = Path("site/data")

# Порог объёма (D-37): за ним следующий шаг — не «оптимизировать JSON», а
# предагрегация в источнике.
DEFAULT_MAX_GZIP_MB = 5.0

# Файл ищется по role, не по позиции (D-38).
ROLES = ["ratings", "verbatim", "reference"]
# Пины всех оценок — только если они есть в выгрузке; грузит их одна страница «Сравнение выборок»
PINS_ROLE = "pins"
# Срабатывания триггеров — только если лист загружен: веса VOC 2.1
FIRINGS_ROLE = "firings"
# Оценки и тексты выгрузки VOC 2.1 — только если она загружена. Пинов у неё нет: «Сравнение выборок» считает VOC 1.0
RATINGS21_ROLE = "ratings-21"
VERBATIM21_ROLE = "verbatim-21"

UNMAPPED_LABEL = "Без сопоставления"

class ConversionError(Exception):
    """Выгрузку нельзя сконвертировать без потери или искажения данных."""


def reject_unrepresentable(extract: Extract) -> None:
    """Строка, которую нельзя записать в JSON без искажения, роняет сборку.

    Полный контракт выгрузки проверяет `check_data.py`; здесь — минимум, без
    которого конвертер молча отдал бы `"mark": "5"` вместо числа.
    """
    problems = []
    for rating in extract.ratings:
        where = f"{rating.sheet}:{rating.row}"
        if rating.mark is not None and (type(rating.mark) is not int or rating.mark not in MARKS):
            problems.append(f"{where}: недопустимый MARK1_VALUE")
        if rating.appeal_date is None:
            problems.append(f"{where}: пустой или нечитаемый APPEAL_DATE")
        if not rating.voc_ccode:
            problems.append(f"{where}: пустой VOC_CCODE")
    for answer in extract.insights:
        where = f"{INSIGHTS_SHEET}:{answer.row}"
        if isinstance(answer.value, bool) or not isinstance(answer.value, (int, float)):
            problems.append(f"{where}: нечисловой value")
        if answer.date is None:
            problems.append(f"{where}: пустая или нечитаемая date")
    channels = set(extract.channels)
    for row in extract.rollouts:
        if row.date is None:
            problems.append(f"{ROLLOUTS_SHEET}:{row.row}: пустая или нечитаемая дата")
        if row.users is not None and rollout_users(row.users) is None:
            problems.append(f"{ROLLOUTS_SHEET}:{row.row}: недопустимый users")
        if row.channel is not None and row.channel not in channels:
            problems.append(f"{ROLLOUTS_SHEET}:{row.row}: канал без оценок")
    problems.extend(problem for row in extract.incidents for problem in incident_problems(row))
    problems.extend(problem for row in extract.features for problem in feature_problems(row))
    # Аудитория: без месяца или с дробным счётчиком строка в JSON исказилась бы — канал и сегмент проверяет check_data
    for row in extract.audience:
        if row.month is None:
            problems.append(f"{AUDIENCE_SHEET}:{row.row}: нечитаемый месяц аудитории")
        for name, raw in (("mau", row.mau), ("получили опрос", row.surveyed), ("сработал триггер", row.triggered)):
            if raw is not None and str(raw).strip() and audience_count(raw) is None:
                problems.append(f"{AUDIENCE_SHEET}:{row.row}: счётчик аудитории «{name}» не целое число")
    if problems:
        raise ConversionError(
            f"строк, которые нельзя сконвертировать: {len(problems)}\n"
            + "\n".join(f"  {problem}" for problem in problems[:10])
            + ("\n  …" if len(problems) > 10 else "")
            + "\nполный разбор — python3 tools/check_data.py"
        )
    if extract.voc21:
        reject_unrepresentable(extract.voc21)
    if not any(rating.mark is not None for rating in extract.ratings):
        raise ConversionError("в выгрузке нет заполненных оценок MARK1_VALUE / mark1")


def problem_markup(fields: dict) -> dict:
    """Ключ проблематики справочника, её название и область — только у разметки с `problem_id`.

    Название и область пишутся, когда отличаются от `problem` и `domain`: совпадают — первая загрузка не несёт
    их дважды. Цитата — в lazy `verbatim`.
    """
    if not fields.get("problem_id"):
        return {}
    return {
        "problem_id": fields["problem_id"],
        **({"problem_final": fields["problem_final"]} if fields.get("problem_final") and fields["problem_final"] != fields.get("problem") else {}),
        **({"domain_final": fields["domain_final"]} if fields.get("domain_final") and fields["domain_final"] != fields.get("domain") else {}),
    }


def annotation_json(annotation: tuple) -> dict:
    fields = dict(zip(ANNOTATION_FIELDS, annotation))
    return {name: fields[name] for name in ("domain", "problem_type", "problem")} | problem_markup(fields)


EXPERTISE_SOURCE = "экспертиза"


def quotes_of(rating) -> dict:
    """Цитата каждой проблематики факта: первая непустая строка разметки с этим `problem_id`; источник — только quote_source."""
    quotes = {}
    for annotation in rating.annotations or (rating.annotation,):
        fields = dict(zip(ANNOTATION_FIELDS, annotation))
        if not fields["problem_id"] or not fields["quote"] or fields["problem_id"] in quotes:
            continue
        expertise = " ".join((fields["quote_source"] or "").casefold().split()) == EXPERTISE_SOURCE
        quotes[fields["problem_id"]] = {"text": fields["quote"], **({"expertise": True} if expertise else {})}
    return quotes


EMOTION_ROW_FIELDS = tuple(name for name in EMOTION_FIELDS if name != "emotion_quote")


def build_ratings(extract: Extract) -> list[dict]:
    return [
        {
            "voc_ccode": rating.voc_ccode,
            "appeal_date": rating.appeal_date.isoformat() if rating.appeal_date else None,
            "channel": rating.channel,
            "segment": rating.segment,
            "mark": rating.mark,
            "has_feedback": rating.has_feedback,
            "domain": rating.domain,
            "role": rating.role,
            "device_os": rating.device_os,
            "category": rating.category,
            # J-121: группа негатива — у факта оценки, чтобы «Топ проблем» группировал ДКО и по жалобам без текста;
            # пустая группа не занимает место в первой загрузке.
            **({"category_group": rating.category_group} if rating.category_group else {}),
            # J-151: перекрёстная группа ДКО — для урона стабильности в дайджесте; пустая не занимает место
            **({"category_cross": rating.category_cross} if rating.category_cross else {}),
            "dko_category": rating.dko_category,
            "problem_type": rating.problem_type,
            "problem": rating.problem,
            # Ключ группировки «Топ проблем» по справочнику проблематик — только у новой разметки
            **problem_markup(dict(zip(ANNOTATION_FIELDS, rating.annotation))),
            "operations": rating.operations,
            # Разрез версий антидрайверов (J-112): пустая версия не занимает место в первой загрузке.
            **({"app_version": rating.app_version} if rating.app_version else {}),
            # Экран перед оценкой — «Путь до оценки»; пустое не занимает место
            **({"screen": rating.screen} if rating.screen else {}),
            **({"annotations": [annotation_json(annotation)
                                for annotation in rating.annotations]} if len(rating.annotations) > 1 else {}),
            # Эмоция отзыва (`J-347`): для счёта и сортировки — в строке среза; нет ключа — нет данных (null)
            **{name: getattr(rating, name) for name in EMOTION_ROW_FIELDS if getattr(rating, name) is not None},
        }
        for rating in extract.ratings
        if rating.mark is not None
    ]


# Поля нужны только таблице детализации, а её строка — оценка с текстом (D-05):
# в lazy-файле они не утяжеляют первую загрузку.
def build_verbatim(extract: Extract) -> dict:
    items = {}
    for rating in extract.ratings:
        if rating.mark is None:
            continue
        if rating.client_comment or rating.oslk_expertise_name:
            items[rating.voc_ccode] = {
                "client_comment": rating.client_comment,
                "oslk_expertise_name": rating.oslk_expertise_name,
                "category_group": rating.category_group,
                "category": rating.category,
                "device_os": rating.device_os,
                "app_version": rating.app_version,
                # Время опроса — только у цитат «Топ проблем»; ячейка без времени ключа не даёт
                **({"appeal_time": rating.appeal_time} if rating.appeal_time else {}),
                # Цитата строки разметки по `problem_id`: лента «Топ проблем» показывает её, а не комментарий обращения
                **({"quotes": quotes} if (quotes := quotes_of(rating)) else {}),
                # Цитата эмоции — текст клиента, поэтому в lazy-файле, а не в строке среза
                **({"emotion_quote": rating.emotion_quote} if rating.emotion_quote else {}),
                # Пины клиента (`J-349`) — только здесь: таблица «Прямая речь», её Excel и цитаты «Топ проблем»; в ratings их нет
                **{name: getattr(rating, name) for name in PIN_FIELDS if getattr(rating, name)},
            }
    return {"items": items}


def build_pins(extract: Extract) -> dict:
    """`VOC_CCODE` → [U-pin, X-pin] у каждой оценки: в `verbatim` пины есть лишь у оценок с текстом, и VOC раскатки по ним смещён."""
    return {"items": {
        rating.voc_ccode: [getattr(rating, name) for name in PIN_FIELDS]
        for rating in extract.ratings
        if rating.mark is not None and any(getattr(rating, name) for name in PIN_FIELDS)
    }}


def export_scenarios(ratings) -> dict[str, dict[str, str]]:
    """Канал → триггер → сценарий ДКО по `dialogschemename` заполненных оценок; при расхождении — самый частый."""
    counts: dict[str, dict[str, Counter]] = {}
    for rating in ratings:
        if rating.scenario and rating.mark is not None:
            for trigger in rating.operations:
                counts.setdefault(rating.channel, {}).setdefault(trigger, Counter())[rating.scenario] += 1
    return _most_frequent(counts)


def firing_scenarios(firings) -> dict[str, dict[str, str]]:
    """Канал → триггер → сценарий ДКО счётчика; при расхождении — с наибольшим числом срабатываний."""
    counts: dict[str, dict[str, Counter]] = {}
    for row in firings:
        if row.trigger and row.scenario:
            counts.setdefault(row.channel, {}).setdefault(row.trigger, Counter())[row.scenario] += row.count
    return _most_frequent(counts)


def _most_frequent(counts: dict[str, dict[str, Counter]]) -> dict[str, dict[str, str]]:
    return {
        channel: {trigger: min(found, key=lambda name: (-found[name], name)) for trigger, found in triggers.items()}
        for channel, triggers in counts.items()
    }


def build_reference(extract: Extract, unmapped: set[tuple[str, str]], plan_history: dict | None = None) -> dict:
    operations = {
        channel: {
            trigger: {"kp": kp, "product": product}
            for trigger, (kp, product) in sorted(mapping.items())
        }
        for channel, mapping in sorted(extract.dictionaries.items())
    }
    for channel, trigger in sorted(unmapped):
        operations.setdefault(channel, {})[trigger] = {
            "kp": UNMAPPED_LABEL,
            "product": UNMAPPED_LABEL,
        }
    # Оценки — только выгрузки VOC 2.1: в выгрузке VOC 1.0 сценарий у канала один, и веса не работали бы
    sources = (extract.scenarios, export_scenarios(extract.voc21.ratings if extract.voc21 else ()), firing_scenarios(extract.firings))
    scenarios: dict[str, dict[str, str | None]] = {}
    for source in sources:
        for channel, mapping in source.items():
            scenarios.setdefault(channel, {}).update(mapping)
    for channel, mapping in operations.items():
        if channel in scenarios:
            for trigger, entry in mapping.items():
                entry["scenario"] = scenarios[channel].get(trigger)

    # Измерения приходят уже каноническими: приведение и падение на
    # неизвестном делает разбор листа (D-39).
    labels: dict[str, dict[str, str]] = {}
    for row in extract.labels:
        if row.label:
            labels.setdefault(row.dimension, {})[row.code] = row.label

    plan = [
        {
            "channel": row.channel,
            "segment": row.segment,
            "period_from": row.period_from.isoformat() if row.period_from else None,
            "period_to": row.period_to.isoformat() if row.period_to else None,
            "min": row.minimum,
            "max": row.maximum,
            **({"voc": row.version} if row.version else {}),
        }
        for row in extract.plan
    ]
    insights = [
        {
            "date": row.date.isoformat() if row.date else None,
            "channel": row.channel,
            "metric": row.metric,
            "dimension": row.dimension,
            "item": row.item,
            "value": row.value,
            "comment": row.comment,
            "importance": row.importance,
        }
        for row in extract.insights
    ]
    rollouts = [
        {"channel": row.channel, "date": row.date.isoformat(), "users": rollout_users(row.users), "feature": row.feature,
         **({"app_version": row.app_version} if row.app_version else {}), **({"os": row.os} if row.os else {})}
        for row in extract.rollouts
    ]
    # Аудитория и опрос: канал × сегмент (null — весь канал) × месяц; пустой счётчик — null, «—» в воронке
    audience = sorted(
        ({"channel": row.channel, "segment": row.segment, "month": row.month, "mau": audience_count(row.mau),
          "surveyed": audience_count(row.surveyed), "triggered": audience_count(row.triggered)}
         for row in extract.audience),
        key=lambda item: (item["channel"], item["segment"] or "", item["month"] or ""),
    )
    incidents = [
        {"channel": row.channel, "date": row.date.isoformat(), "effect": incident_effect(row.effect),
         "description": row.description, **({"product": row.product} if row.product else {}),
         **({"started_at": row.started_at.isoformat(), "ended_at": row.ended_at.isoformat(),
             "duration_seconds": (row.ended_at - row.started_at).total_seconds()}
            if row.started_at is not None and row.ended_at is not None else {})}
        for row in extract.incidents
    ]
    return {
        "channels": extract.channels,
        "operations": operations,
        "plan": plan,
        "labels": labels,
        "insights": insights,
        "rollouts": rollouts,
        "incidents": incidents,
        "audience": audience,
        "features": build_features(extract.features, plan_history),
        "emotions": {"labelled_from": emotions_labelled_from(extract.ratings),
                     **({"labelled_from_21": emotions_labelled_from(extract.voc21.ratings)} if extract.voc21 else {})},
    }


def emotions_labelled_from(ratings) -> dict[str, str]:
    """J-?: с какого месяца канал размечен по эмоциям — блоки подписывают «эмоции размечены с сентября»,
    если период шире; канала без разметки в словаре нет."""
    labelled_from: dict[str, str] = {}
    for rating in ratings:
        # Те же оценки, что попадут в ratings (с баллом); разметкой считается класс или накал
        if (rating.emotion is not None or rating.emotion_intensity is not None) and rating.appeal_date is not None and rating.mark is not None:
            month = rating.appeal_date.strftime("%Y-%m")
            if month < labelled_from.get(rating.channel, "9999-99"):
                labelled_from[rating.channel] = month
    return dict(sorted(labelled_from.items()))


def _iso_day(value: object) -> str | None:
    day = feature_date(value)
    return day.isoformat() if day else None


def plan_key(row: FeatureRow) -> str:
    """Фича и платформа: одно название у строк iOS и Android не должно смешивать их планы."""
    return f"{row.name} · {feature_os(row.name, row.platform) or '—'}"


def remember_plans(history: dict, rows: list[FeatureRow]) -> dict:
    """История плана «на всех» по фиче и платформе (data-model §3.7): новая дата дописывается, прежние остаются."""
    remembered = {key: list(dates) for key, dates in history.items()}
    for row in rows:
        planned = _iso_day(row.planned_all)
        if row.name and planned and remembered.get(plan_key(row), [None])[-1] != planned:
            remembered.setdefault(plan_key(row), []).append(planned)
    return remembered


def build_features(rows: list[FeatureRow], plan_history: dict | None = None) -> list[dict]:
    """Вехи раскатки фич (data-model §3.7): только строки хотя бы с одной вехой."""
    iso = _iso_day
    history = plan_history or {}

    features = []
    for row in rows:
        milestones = [iso(raw) for raw in row.milestones]
        if not any(milestones):
            continue
        features.append({
            "name": row.name, "title": feature_title(row.name), "os": feature_os(row.name, row.platform),
            "version": feature_version(row.version), "status": row.status, "platform": row.platform,
            "team": row.team, "area": row.area, "description": row.description,
            "rollout_10k": milestones[0], "rollout_100k": milestones[1], "rollout_all": milestones[2],
            "planned_all": iso(row.planned_all), "not_planned_all": bool(feature_flag(row.not_planned_all)),
            "planned_was": list(dict.fromkeys(day for day in history.get(plan_key(row), ()) if day != iso(row.planned_all))),
        })
    features.sort(key=lambda item: (min(filter(None, (item["rollout_10k"], item["rollout_100k"], item["rollout_all"]))),
                                    item["name"] or ""))
    # Сортировка устойчива: внутри версии остаётся порядок вех. 12.10 выше 12.9, 12.3.1 выше 12.3, без версии — в конце
    features.sort(key=lambda item: (item["version"] is not None, tuple(map(int, (item["version"] or "0").split(".")))),
                  reverse=True)
    return features


def build_firings(extract: Extract) -> dict:
    """Срабатывания по дням: `counts[i]` — за `dates[i]`. Роли без оценок VOC 2.1 в канале не пишутся: взвешивать в них нечего."""
    rated = {(rating.channel, rating.role) for rating in (extract.voc21.ratings if extract.voc21 else ()) if rating.mark is not None and rating.role}
    rows = [row for row in extract.firings if (row.channel, row.role) in rated]
    dates = sorted({row.date for row in rows})
    index = {day: position for position, day in enumerate(dates)}
    series: dict[tuple, list[int]] = {}
    for row in rows:
        series.setdefault((row.channel, row.role, row.trigger or "", row.scenario or ""), [0] * len(dates))[index[row.date]] += row.count
    return {
        "dates": [day.isoformat() for day in dates],
        "items": [{"channel": channel, "role": role, "trigger": trigger or None, **({"scenario": scenario} if scenario else {}), "counts": counts}
                  for (channel, role, trigger, scenario), counts in sorted(series.items())],
    }


def find_unmapped(extract: Extract) -> set[tuple[str, str]]:
    unmapped = find_unmapped(extract.voc21) if extract.voc21 else set()
    for rating in extract.ratings:
        if rating.mark is None:
            continue
        mapping = extract.dictionaries.get(rating.channel, {})
        for trigger in rating.operations:
            if trigger not in mapping:
                unmapped.add((rating.channel, trigger))
    return unmapped


def default_periods(last: date) -> dict[str, str]:
    """Период по умолчанию — календарный месяц последней оценки, и предыдущий
    аналогичный (`D-41`).

    Считается здесь, а не в браузере: иначе период по умолчанию выводился бы
    из часов пользователя и на фиксированных датах сэмпла давал бы пустой
    дашборд.
    """
    previous = date(last.year, last.month, 1) - timedelta(days=1)
    return {"current": f"{last:%Y-%m}", "previous": f"{previous:%Y-%m}"}


def export_period(ratings) -> dict[str, str]:
    dates = sorted(rating.appeal_date for rating in ratings if rating.mark is not None)
    return {"from": dates[0].isoformat(), "to": dates[-1].isoformat(), **default_periods(dates[-1])}


def dump(payload: object) -> bytes:
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def write_hashed(directory: Path, role: str, payload: object) -> dict:
    """Имя файла содержит хэш содержимого (D-36): без этого после обновления
    выгрузки браузер отдаст закэшированные старые данные."""
    body = dump(payload)
    digest = hashlib.sha256(body).hexdigest()[:12]
    name = f"{role}.{digest}.json"
    (directory / name).write_bytes(body)
    return {
        "role": role,
        "name": name,
        "bytes": len(body),
        "gzip_bytes": len(gzip.compress(body, mtime=0)),
    }


def clean_stale(directory: Path, roles: list[str], keep: set[str]) -> list[str]:
    """Удаляет прежние версии своих файлов, и только их: безусловный обход по
    `*.json` вынес бы из каталога чужой файл при опечатке в `--out`."""
    removed = []
    for role in roles:
        for path in sorted(directory.glob(f"{role}.*.json")):
            if path.name not in keep and re.fullmatch(rf"{role}\.[0-9a-f]{{12}}\.json", path.name):
                path.unlink()
                removed.append(path.name)
    return removed


def write_pins(out: Path, pins: dict) -> dict:
    return {**write_hashed(out, PINS_ROLE, pins), "rows": len(pins["items"])}


def write_manifest(out: Path, manifest: dict) -> None:
    # manifest.json без хэша в имени: по нему страница узнаёт имена остальных
    # файлов и дату актуальности данных (D-35, D-36).
    # Через временный файл: страница не прочтёт манифест, записанный наполовину.
    (out / "manifest.json.tmp").write_bytes(dump(manifest))
    os.replace(out / "manifest.json.tmp", out / "manifest.json")


def read_manifest(out: Path) -> dict:
    return json.loads((out / "manifest.json").read_text(encoding="utf-8"))


def add_pins(pins: dict, out: Path) -> None:
    """Файл пинов к готовым данным: остальные файлы, их имена и дата актуальности прежние."""
    manifest = read_manifest(out)
    files = [file for file in manifest["files"] if file["role"] != PINS_ROLE] + [write_pins(out, pins)]
    write_manifest(out, {**manifest, "files": files})
    clean_stale(out, [PINS_ROLE], {file["name"] for file in files})


def write_data(extract: Extract, unmapped: set[tuple[str, str]], out: Path, source_name: str, *, local=False,
               plan_history: dict | None = None):
    """JSON сайта и манифест в `out`; прежние версии своих файлов удаляются. Общий для CLI и приложения."""
    out.mkdir(parents=True, exist_ok=True)
    ratings = build_ratings(extract)
    verbatim = build_verbatim(extract)
    reference = build_reference(extract, unmapped, plan_history)

    files = [
        write_hashed(out, "ratings", ratings),
        write_hashed(out, "verbatim", verbatim),
        write_hashed(out, "reference", reference),
    ]
    assert [file["role"] for file in files] == ROLES
    files[0]["rows"] = len(ratings)
    files[1]["rows"] = len(verbatim["items"])
    files[2]["rows"] = sum(len(mapping) for mapping in reference["operations"].values())
    if (firings := build_firings(extract))["items"]:
        files.append({**write_hashed(out, FIRINGS_ROLE, firings), "rows": len(firings["items"])})
    # Пины — последними, как их дописывает add_pins
    if (pins := build_pins(extract))["items"]:
        files.append(write_pins(out, pins))

    if extract.voc21:
        ratings21, verbatim21 = build_ratings(extract.voc21), build_verbatim(extract.voc21)
        files += [{**write_hashed(out, RATINGS21_ROLE, ratings21), "rows": len(ratings21)},
                  {**write_hashed(out, VERBATIM21_ROLE, verbatim21), "rows": len(verbatim21["items"])}]

    manifest = {
        "generated_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "source": source_name,
        "period": export_period(extract.ratings),
        **({"period_21": export_period(extract.voc21.ratings)} if extract.voc21 else {}),
        "channels": extract.channels,
        **({"import_profile": "local", "import_warnings": extract.import_warnings,
            "import_resolved_conflicts": extract.resolved_conflicts} if local else {}),
        "unmapped_operations": [
            {"channel": channel, "operation": trigger} for channel, trigger in sorted(unmapped)
        ],
        "files": files,
    }
    write_manifest(out, manifest)
    return files, clean_stale(out, [*ROLES, PINS_ROLE, FIRINGS_ROLE, RATINGS21_ROLE, VERBATIM21_ROLE], {file["name"] for file in files})


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--local", action="store_true", help="импорт реальной книги с сохранением нескольких меток одной оценки")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument(
        "--allow-unmapped",
        action="store_true",
        help=f"несопоставленные триггеры не роняют сборку, а попадают в группу «{UNMAPPED_LABEL}» (D-12)",
    )
    parser.add_argument("--max-gzip-mb", type=float, default=DEFAULT_MAX_GZIP_MB)
    parser.add_argument("--cache-dir", type=Path, help="кэш разобранной книги; в нём значения ячеек, каталог только вне git")
    arguments = parser.parse_args()

    try:
        extract = load(arguments.source, local=arguments.local, cache_dir=arguments.cache_dir)
        reject_unrepresentable(extract)
    except SchemaError as error:
        print(f"выгрузка не соответствует docs/data-model.md §3: {error}", file=sys.stderr)
        return 1
    except ConversionError as error:
        print(str(error), file=sys.stderr)
        return 1

    unmapped = find_unmapped(extract)
    if unmapped:
        listing = "\n".join(f"  {channel}: «{trigger}»" for channel, trigger in sorted(unmapped))
        if not (arguments.allow_unmapped or arguments.local):
            print(
                f"триггеры без пары в справочнике своего канала ({len(unmapped)}):\n{listing}\n"
                "справочник отстал от выгрузки. Тихо выбросить эти строки нельзя — "
                "VOC в разрезе разойдётся с карточкой (D-12).\n"
                f"Перевести их в группу «{UNMAPPED_LABEL}»: --allow-unmapped",
                file=sys.stderr,
            )
            return 1
        if arguments.local:
            print("ПРЕДУПРЕЖДЕНИЕ  import-unmapped")
        else:
            print(f"несопоставленных триггеров: {len(unmapped)} → группа «{UNMAPPED_LABEL}»\n{listing}")

    if not any(rating.role for rating in extract.ratings):
        print(f"роль: в листах оценок нет значений {ROLE_COLUMN} — фильтр «Роли» скрыт (R-31)")

    try:
        files, stale = write_data(extract, unmapped, arguments.out, arguments.source.name, local=arguments.local)
    except ConversionError as error:
        print(str(error), file=sys.stderr)
        return 1
    if stale:
        print(f"удалены прежние версии: {', '.join(stale)}")

    print(f"{arguments.out}/")
    for file in files:
        print(
            f"  {file['name']}: {file['rows']} строк, "
            f"{file['bytes'] / 1024:.0f} КБ, gzip {file['gzip_bytes'] / 1024:.0f} КБ"
        )
    total_gzip = sum(file["gzip_bytes"] for file in files)
    limit = arguments.max_gzip_mb * 1024 * 1024
    print(f"  итого gzip: {total_gzip / 1024 / 1024:.2f} МБ из {arguments.max_gzip_mb} МБ")
    if total_gzip > limit:
        print(
            f"ВНИМАНИЕ: {total_gzip / 1024 / 1024:.2f} МБ gzip превышает порог "
            f"{arguments.max_gzip_mb} МБ. Следующий шаг — не оптимизировать JSON, "
            "а предагрегировать в источнике (D-37).",
            file=sys.stderr,
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
