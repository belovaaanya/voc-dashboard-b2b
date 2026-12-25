"""Схема выгрузки VOC: имена листов и колонок, чтение xlsx.

Один источник имён для генератора, проверки и конвертера: разъехавшиеся
константы в трёх скриптах проявились бы уже в браузере.
"""

from __future__ import annotations

import functools
import gc
import hashlib
import os
import pickle
import re
import sys
import tempfile
from collections.abc import Callable
from dataclasses import dataclass, field, fields, replace
from datetime import date, datetime
from pathlib import Path
from urllib.parse import unquote

CORE_RATING_COLUMNS = [
    "VOC_CCODE",
    "APPEAL_DATE",
    "ANSWER_DATE",
    "CHANNEL_NAME",
    "CLIENTSEGMENT_CCODE",
    "OPERATION_NAME",
    "MARK1_VALUE",
    "CLIENT_COMMENT",
    "OSLK_EXPERTISE_NAME",
    "domain",
    "problem_type",
    "problem",
]
# Признаки детализации приходят вместе; старый формат не содержит ни одного из них.
DETAIL_COLUMNS = [
    "categorygroup_main_name",
    "categoryname_main_name",
    "device_os",
    "app_os_version",
]
RATING_COLUMNS = CORE_RATING_COLUMNS + DETAIL_COLUMNS
# Роль клиента: колонка необязательна и ищется по имени — выгрузка без неё собирается, фильтр «Роли» не показывается (R-31).
ROLE_COLUMN = "role_name"

RATING_ALIASES = {
    "VOC_CCODE": "vocid", "APPEAL_DATE": "appealtime", "ANSWER_DATE": "answertime1",
    "CHANNEL_NAME": "channelname", "CLIENTSEGMENT_CCODE": "customersegment",
    "OPERATION_NAME": "operation", "MARK1_VALUE": "mark1",
    "CLIENT_COMMENT": "result_client_comment", "OSLK_EXPERTISE_NAME": "result_oslk_expertise_name",
    "problem": "suggested_replacement", "app_os_version": "device_application_version",
    ROLE_COLUMN: "role_name_10",
}
# Дополненная выгрузка сохраняет исходные поля рядом с обработанными: эти четыре поля
# допускают пару «исходное имя + новое», остальные повторы — ошибка.
RATING_COLUMN_PAIRS = {
    name: RATING_ALIASES[name]
    for name in ("CLIENT_COMMENT", "OSLK_EXPERTISE_NAME", "problem", ROLE_COLUMN)
}
# Какую колонку пары читать. Проблематика — исходная `problem`: `suggested_replacement` пуст без строгого
# совпадения со справочником, и оценка оставалась без проблематики и прямой речи.
PREFERRED_RATING_COLUMNS = RATING_COLUMN_PAIRS | {"problem": "problem"}
# Пустое значение выбранной колонки берётся из второй колонки пары только у роли и проблематики;
# пустая `role_name_10` без этого уводила оценку в «без роли» вразрез с отчётом по ролям.
FALLBACK_RATING_COLUMNS = {ROLE_COLUMN: "role_name__source", "problem": "problem__source"}
# J-30: пары нового НИБ; канал задаётся листом, экспертиза — обработанным полем.
NIB_RATING_PAIRS = {
    "CHANNEL_NAME": ("channelname", "channel_name"),
    "OSLK_EXPERTISE_NAME": ("oslk_expertise_name", "expertise_name"),
}
NIB_COLUMN_NAMES = {preferred: name for name, (_, preferred) in NIB_RATING_PAIRS.items()}
COLUMN_NAMES = {name.casefold(): name for name in RATING_COLUMNS + [ROLE_COLUMN]}
COLUMN_NAMES.update({alias.casefold(): name for name, alias in RATING_ALIASES.items()})
COLUMN_NAMES["тип проблемы"] = "problem_type"
COLUMN_NAMES.update({name: name for name in ("oslk_negative_category", "oslk_categorygroup")})
# J-151: перекрёстная группа ДКО («Сбои / тех. проблемы», «Сashback»…) — необязательна, для «ДКО: стабильность» дайджеста
COLUMN_NAMES.update({"categorygroup_cross_name": "categorygroup_cross_name"})
# Ключ проблематики справочника, её название и область, цитата строки разметки и её источник — необязательны:
# старые выгрузки без них собираются, «Топ проблем» группирует по `problem` и `domain`
MARKUP_COLUMNS = ("problem_id", "problem_final", "domain_final", "quote", "quote_source")
COLUMN_NAMES.update({name: name for name in MARKUP_COLUMNS})
# Метка — одна строка разметки факта: поля в порядке кортежа Rating.annotations
ANNOTATION_FIELDS = ("domain", "problem_type", "problem") + MARKUP_COLUMNS
# Эмоция отзыва (J-347, неделя 16–22.11): необязательные колонки разметки листа оценок, пока только за ноябрь.
# Пустая ячейка — «нет данных» (None), не 0 и не «Нет»; у оценки без комментария — всегда None.
# Классы по знаку: негатив, позитив, нейтральные (неделя 16–22.11 добавлено «Разочарование»)
EMOTION_GROUPS = {
    "негатив": ("Злость", "Разочарование", "Тревога", "Усталость", "Растерянность", "Недоверие"),
    "позитив": ("Удовлетворение",),
    "нейтральные": ("Пожелание", "Нет"),
}
EMOTIONS = tuple(name for names in EMOTION_GROUPS.values() for name in names)
EMOTION_FLAGS = ("churn_threat", "repeat_issue", "money_at_risk", "sarcasm")
EMOTION_FIELDS = ("emotion", "emotion_intensity", *EMOTION_FLAGS, "emotion_quote")
EMOTION_INTENSITY = range(0, 4)
COLUMN_NAMES.update({name: name for name in EMOTION_FIELDS})
# Пины клиента (`J-349`): U-pin — legalclientid, X-pin — legclientauthorizedpersonid. Персональные
# данные: только в lazy-файлах verbatim (таблица и её Excel) и pins (страница «Сравнение выборок») — не в ratings, URL, ссылке среза, данных для LLM и логах.
# Копии с суффиксом расширенной выгрузки (legalclientid_3, …) не читаются, как vocid_2.
PIN_FIELDS = ("legalclientid", "legclientauthorizedpersonid")
COLUMN_NAMES.update({name: name for name in PIN_FIELDS})
# Экран, на котором клиент получил опрос: у приложения — имя экрана, у интернет-банка — путь страницы; обе необязательны
SCREEN_COLUMN = "device_screen_name"
PAGE_COLUMN = "page_urlpath_full"
COLUMN_NAMES.update({name: name for name in (SCREEN_COLUMN, PAGE_COLUMN)})
# Сценарий ДКО оценки (VOC 2.1, calc-core §9); необязательна
SCENARIO_COLUMN = "dialogschemename"
COLUMN_NAMES[SCENARIO_COLUMN] = SCENARIO_COLUMN
QUOTE_AT = ANNOTATION_FIELDS.index("quote")
CHANNEL_ALIASES = {
    "ЮЛ: Мобильное приложение (АБМ)": "АБМ", "ЮЛ: Интернет-банк": "НИБ",
}
# Опечатки разметки в типе проблемы → тип из перечня; похожесть строк не используется: она склеила бы разные типы
PROBLEM_TYPE_ALIASES = {
    "без категория": "без категории",
    "навязчивость / избытивность": "навязчивость / избыточность",
    "навязчивость / избычивность": "навязчивость / избыточность",
}
# Подписи ролей — с прописной, как все подписи из справочников (J-43). ЛПР и Альфа-Босс — разные роли
ROLE_ALIASES = {
    "БУХГАЛТЕР": "Бухгалтер", "ACCOUNTANT": "Бухгалтер",
    "LPR": "ЛПР", "ЛПР": "ЛПР",
    "ALFA_BOSS": "Альфа-Босс", "АЛЬФА-БОСС": "Альфа-Босс",
    "ALFA_STANDARD": "Фин.эксперт", "ФИН.ЭКСПЕРТ": "Фин.эксперт",
    "ENTREPRENEUR": "Предприниматель", "ПРЕДПРИНИМАТЕЛЬ": "Предприниматель",
}

# Платформа мобильного приложения: заполнена только у канала АБМ.
DEVICE_OS = ["and", "ios"]

DICTIONARY_SHEET_PREFIX = "Справочник "
DICTIONARY_COLUMNS = ["триггер", "КП", "продукт"]
# Необязательный сценарий ДКО (триггер → сценарий → продукт): ключ групп VOC 2.1, по имени колонки в любом формате.
DICTIONARY_SCENARIO_COLUMNS = ("сценарий", "scenario")
# Общий справочник каналов: канал — колонкой, КП в нём нет.
DICTIONARY_SHEET = "Справочник"
DICTIONARY_CHANNEL_COLUMNS = ("channelname", "channel")
DICTIONARY_CHANNEL_CODES = {"nib": "НИБ", "abm": "АБМ"}

PLAN_SHEET = "plan"
PLAN_COLUMNS = ["канал", "сегмент", "период с", "период по", "min", "max"]
# У VOC 1.0 и VOC 2.1 планы разные. Колонка необязательна, по имени; пусто — план VOC 1.0
PLAN_VERSION_COLUMN = "voc"
PLAN_VERSIONS = {"1": None, "1.0": None, "2": "2.1", "2.0": "2.1", "2.1": "2.1"}

LABELS_SHEET = "labels"
LABELS_COLUMNS = ["измерение", "код", "подпись"]
# Измерение убрано, но строки могли остаться в загруженном листе — импорт их пропускает
RETIRED_LABEL_DIMENSIONS = frozenset({"действие"})

# Аналитик пишет измерение по-русски (D-02), интерфейс знает канонические id.
# Словарь живёт здесь, а не в браузере (D-39), и общий для конвертера и проверки.
LABEL_DIMENSIONS = {
    "канал": "channel",
    "сегмент": "segment",
    "триггер": "trigger",
    "кп": "cp",
    "продукт": "product",
    "область": "domain",
    "роль": "role",
    "тип проблемы": "problem_type",
    "проблема": "problem",
    "экран": "screen",
}

# Ответ агента инсайтов: ключ и значение копируются из таблицы аномалий (docs/anomaly-table.md).
INSIGHTS_SHEET = "insights"
INSIGHT_COLUMNS = ["date", "channel", "metric", "dimension", "item", "value", "comment", "importance"]
INSIGHT_DIMENSIONS = {
    "voc": ["channel", "segment", "trigger", "product", "os"],
    "frequency": ["channel", "segment", "trigger", "product", "os", "problem_type", "problem", "category"],
}
INSIGHT_IMPORTANCE = ["high", "medium", "low"]

# События календаря (R-39): пустой канал — событие всех каналов.
ROLLOUTS_SHEET = "rollouts"
ROLLOUT_COLUMNS = ["канал", "дата", "пользователей", "фича"]
ROLLOUT_OPTIONAL_COLUMNS = ["версия приложения", "ос"]
INCIDENTS_SHEET = "incidents"
INCIDENT_COLUMNS = ["канал", "дата", "эффект", "описание"]
INCIDENT_INTERVAL_COLUMNS = ["канал", "дата начала", "дата конца", "эффект", "описание"]
INCIDENT_OPTIONAL_COLUMNS = ["продукт"]
# Колонки выгрузки аварий; остальные её колонки не читаются.
INCIDENT_ALIASES = {
    "brief_name": "канал", "brief_description": "описание", "real_beginning": "дата начала",
    "real_end": "дата конца", "процент_влияния": "эффект",
}
# Аудитория и опрос (неделя 16–22.11) — источник воронки «Конверсия опроса в оценку»: канал × сегмент × месяц.
# Лист необязателен; колонки читаются по имени, «сработал триггер» — резерв, в расчётах пока не участвует.
AUDIENCE_SHEET = "audience"
AUDIENCE_COLUMNS = ["канал", "сегмент", "месяц", "mau", "получили опрос"]
AUDIENCE_OPTIONAL_COLUMNS = ["сработал триггер"]
# Сегмент «весь канал»: пустая ячейка или одно из слов
AUDIENCE_ALL_SEGMENTS = frozenset({"все", "все сегменты", "весь канал"})
# Вехи раскатки фич АБМ под feature flag: дата охвата 10 тыс., 100 тыс. и всех клиентов. Лист необязателен,
# колонки по имени; остальные колонки выгрузки не читаются.
FEATURES_SHEET = "rollouts_data"
FEATURE_COLUMNS = ["feature_name", "version", "rollout_10k", "rollout_100k", "rollout_active_all"]
FEATURE_OPTIONAL_COLUMNS = ["status", "platform", "team", "functional_area", "description", "planned_active_all",
                            "not_planned_for_all"]
FEATURE_MILESTONES = ("rollout_10k", "rollout_100k", "rollout_active_all")
FEATURE_FLAG_TRUE = frozenset({"true", "да", "1", "yes"})
FEATURE_FLAG_FALSE = frozenset({"false", "нет", "0", "no"})
# Счётчик срабатываний триггеров опроса — веса VOC 2.1 (data-model §3.8). Лист необязателен, колонки — по имени:
# свои или выгрузки хранилища; остальные колонки (сегмент, ОС, событие) не читаются, их строки складываются.
FIRINGS_SHEET = "firings"
FIRING_COLUMNS = {
    "канал": "channel", "product_channel_type": "channel",
    "дата": "date", "create_date": "date",
    "роль": "role", "person": "role",
    "триггер": "trigger", "operation": "trigger",
    "срабатываний": "count", "cnt_trigger": "count",
    "сценарий": "scenario", "dialogschemename": "scenario",
}
FIRING_REQUIRED = {"channel": "канал", "date": "дата", "role": "роль", "trigger": "триггер", "count": "срабатываний"}
# Счётчики в повтор строки не входят: одинаковый разрез с другим числом — тоже повтор
FIRING_COUNTERS = frozenset({"срабатываний", "cnt_trigger", "cnt_xpin"})
# «1,000» и «1.000» — тысяча или единица: по локали не угадать
AMBIGUOUS_COUNT = re.compile(r"\s*\d{1,3}(?:[.,]\d{3})+\s*")
FIRING_EXPORT_COLUMNS = frozenset({"product_channel_type", "create_date", "person", "operation", "cnt_trigger"})
# Аварии каналов АМ на дашборде не показываются. Обе раскладки: буквы выглядят одинаково.
HIDDEN_INCIDENT_CHANNEL = re.compile(r"\s*[АA][МM]")

OPERATION_SEPARATOR = ";"
QUOTES = re.compile("['\"«»„“”‟‘’‚`]")

SEGMENTS = ["ММБ", "СБ", "КИБ"]
NO_SEGMENT = "Без сегмента"
# J-85: один сегмент называется СБ; «нет пина» в выгрузке — оценки без сегмента.
# «NA» — так выгрузка тоже пишет оценку без пина (продакт 20.11); в других полях «NA» не заглушка
SEGMENT_ALIASES = {"скб": "СБ", "нет пина": NO_SEGMENT, "na": NO_SEGMENT}
# Заглушка вместо значения — пустая ячейка, записанная словом: выгрузка пишет «N/A», Excel — «#N/A» и «Н/Д»,
# pandas — «nan» и «None». Целая ячейка-заглушка читается как пусто во всех текстовых полях, чтобы лента и
# фильтры не показывали мусор; внутри текста не правится. Заглушка в сегменте — оценка без пина (J-206).
PLACEHOLDERS = frozenset({"n/a", "#n/a", "н/д", "#н/д", "null", "none", "nan", "-", "—", "–"})
MARKS = [1, 2, 3, 4, 5]


class SchemaError(Exception):
    """Выгрузка не соответствует docs/data-model.md §3."""


# J-134: недозвон или отказ без комментария — не обратная связь. В выгрузке пишут и «выявить», и «выяснить»
NO_REASON_EXPERTISE = re.compile(r"(выявить|выяснить) причину снижения не удалось")


@dataclass(frozen=True)
class Rating:
    sheet: str
    row: int
    voc_ccode: str
    appeal_date: date | None
    answer_date: date | None
    channel: str
    segment: str
    operation_name: str
    mark: object
    client_comment: str | None
    oslk_expertise_name: str | None
    domain: str | None
    problem_type: str | None
    problem: str | None
    category_group: str | None = None
    # J-151: перекрёстная группа ДКО; «Не применимо» — пусто
    category_cross: str | None = None
    category: str | None = None
    device_os: str | None = None
    app_version: str | None = None
    role: str | None = None
    dko_category: str | None = None
    problem_id: str | None = None
    problem_final: str | None = None
    domain_final: str | None = None
    quote: str | None = None
    quote_source: str | None = None
    # Несколько строк разметки одного факта: кортежи полей ANNOTATION_FIELDS.
    annotations: tuple[tuple[str | None, ...], ...] = ()
    # Эмоция отзыва (EMOTION_FIELDS); None — нет данных. emotion_invalid — в строке было значение вне списка
    emotion: str | None = None
    emotion_intensity: int | None = None
    churn_threat: bool | None = None
    repeat_issue: bool | None = None
    money_at_risk: bool | None = None
    sarcasm: bool | None = None
    emotion_quote: str | None = None
    emotion_invalid: bool = False
    # Класс эмоции не из списка — ошибка импорта (emotion-class), а не пропуск
    emotion_unknown: bool = False
    # Разметка эмоции расходится в строках одного VOC_CCODE — ошибка импорта (emotion-conflict)
    emotion_conflict: bool = False
    # Время опроса «ЧЧ:ММ» из той же ячейки, что дата; None — в ячейке только дата
    appeal_time: str | None = None
    # Пины клиента строкой, ведущие нули сохраняются; None — нет значения
    legalclientid: str | None = None
    legclientauthorizedpersonid: str | None = None
    screen: str | None = None
    scenario: str | None = None

    @property
    def annotation(self) -> tuple[str | None, ...]:
        """Разметка этой строки — одна метка в порядке ANNOTATION_FIELDS."""
        return tuple(getattr(self, name) for name in ANNOTATION_FIELDS)

    @property
    def has_feedback(self) -> bool:
        """ОС есть по тексту клиента или содержательной экспертизе, независимо от оценки."""
        if self.client_comment and self.client_comment.strip():
            return True
        expertise = " ".join((self.oslk_expertise_name or "").casefold().split())
        return bool(expertise) and not NO_REASON_EXPERTISE.search(expertise)

    @property
    def operations(self) -> list[str]:
        return split_operations(self.operation_name)


@dataclass(frozen=True)
class PlanRow:
    row: int
    channel: str
    segment: str | None
    period_from: date | None
    period_to: date | None
    minimum: object
    maximum: object
    # None — план VOC 1.0, «2.1» — план VOC 2.1, пустая строка — нечитаемая версия
    version: str | None = None


@dataclass(frozen=True)
class LabelRow:
    row: int
    dimension: str
    code: str
    label: str | None


@dataclass(frozen=True)
class InsightRow:
    row: int
    date: date | None
    channel: str
    metric: str
    dimension: str
    item: str
    value: object
    comment: str | None
    importance: str | None


@dataclass(frozen=True)
class RolloutRow:
    row: int
    channel: str | None
    date: date | None
    users: object
    feature: str | None
    app_version: str | None = None
    os: str | None = None


@dataclass(frozen=True)
class IncidentRow:
    row: int
    channel: str | None
    date: date | None
    effect: object
    description: str | None
    product: str | None = None
    started_at: datetime | None = None
    ended_at: datetime | None = None


@dataclass(frozen=True)
class AudienceRow:
    """Строка листа audience: `segment` None — весь канал; `month` — «ГГГГ-ММ» или None, если не читается."""
    row: int
    channel: str
    segment: str | None
    month: str | None
    mau: object
    surveyed: object
    triggered: object = None


@dataclass(frozen=True)
class FeatureRow:
    """Строка листа rollouts_data: даты и признак — как в ячейке, разбирают `feature_date` и `feature_flag`."""
    row: int
    name: str | None
    version: object
    milestones: tuple[object, object, object]
    planned_all: object = None
    not_planned_all: object = None
    status: str | None = None
    platform: str | None = None
    team: str | None = None
    area: str | None = None
    description: str | None = None


@dataclass(frozen=True)
class FiringRow:
    """Срабатывания триггера за день в канале и роли: сумма строк листа firings по остальным разрезам."""
    channel: str
    date: date
    role: str
    trigger: str | None
    scenario: str | None
    count: int


@dataclass
class Extract:
    ratings: list[Rating]
    dictionaries: dict[str, dict[str, tuple[str, str]]]
    plan: list[PlanRow]
    labels: list[LabelRow]
    insights: list[InsightRow] = field(default_factory=list)
    import_warnings: list[str] = field(default_factory=list)
    rollouts: list[RolloutRow] = field(default_factory=list)
    incidents: list[IncidentRow] = field(default_factory=list)
    resolved_conflicts: int = 0
    # Позиции листов-фрагментов, у которых более новые заменили все заполненные оценки.
    dropped_fragments: list[int] = field(default_factory=list)
    audience: list[AudienceRow] = field(default_factory=list)
    # Позиция фрагмента → оценки прежних фрагментов его дат, которых в нём нет (`_missing_from`).
    missing_from_fragments: dict[int, dict] = field(default_factory=dict)
    features: list[FeatureRow] = field(default_factory=list)
    # Сценарий ДКО триггера (None — пусто); канала нет — в его справочнике нет колонки сценария.
    scenarios: dict[str, dict[str, str | None]] = field(default_factory=dict)
    firings: list[FiringRow] = field(default_factory=list)
    firing_problems: list[str] = field(default_factory=list)
    # Оценки выгрузки VOC 2.1 со справочниками книги; остальные листы — только у основной. None — не загружена
    voc21: Extract | None = None

    @property
    def channels(self) -> list[str]:
        seen: list[str] = []
        for rating in (*self.ratings, *(self.voc21.ratings if self.voc21 else ())):
            if rating.channel not in seen:
                seen.append(rating.channel)
        return seen


# Оценки для VOC 2.1 — отдельная выгрузка с теми же колонками: листы «АБМ 2.1» и «НИБ 2.1» (data-model §3.9)
VOC21_SUFFIX = " 2.1"
# Сценарий выгрузки VOC 1.0 — один на канал; в выгрузке VOC 2.1 у оценок сценарии ДКО
SHARED_SCENARIO = re.compile(r"использование\s+(мобильного\s+приложения|интернет[\s‑–-]*банка)\b", re.I)


def is_voc21_sheet(name: str) -> bool:
    return is_rating_sheet(name) and name.endswith(VOC21_SUFFIX)


def sheet_channel(name: str) -> str:
    """Канал листа оценок: у «АБМ 2.1» — АБМ."""
    return name.removesuffix(VOC21_SUFFIX)


def _check_scenarios(name: str, rows: list[Rating]) -> None:
    """Выгрузки двух версий различаются только сценариями: перепутанный файл молча исказил бы обе."""
    shared = sum(1 for row in rows if row.scenario and SHARED_SCENARIO.match(row.scenario))
    own = sum(1 for row in rows if row.scenario) - shared
    if is_voc21_sheet(name) and rows and own <= shared:
        raise SchemaError(f"лист «{name}»: нет сценариев ДКО для VOC 2.1")
    if not is_voc21_sheet(name) and own > shared:
        raise SchemaError(f"лист «{name}»: сценарии ДКО от VOC 2.1")


def is_rating_sheet(name: str) -> bool:
    return name not in (PLAN_SHEET, LABELS_SHEET, INSIGHTS_SHEET, ROLLOUTS_SHEET, INCIDENTS_SHEET, AUDIENCE_SHEET, FEATURES_SHEET,
                        FIRINGS_SHEET, DICTIONARY_SHEET) \
        and not name.startswith(DICTIONARY_SHEET_PREFIX)


def has_fragments(name: str) -> bool:
    """Лист копится частями, а не заменяется целиком: оценки и счётчик срабатываний приходят по месяцам."""
    return name == FIRINGS_SHEET or is_rating_sheet(name)


def is_firings_export(header) -> bool:
    """Счётчик из хранилища узнаётся по колонкам: имя файла у него своё."""
    return FIRING_EXPORT_COLUMNS <= {str(name or "").strip().casefold() for name in header}


def split_operations(value: object) -> list[str]:
    """Многозначный OPERATION_NAME → список триггеров (data-model §5.2)."""
    if value is None:
        return []
    result: list[str] = []
    for part in str(value).split(OPERATION_SEPARATOR):
        trigger = as_text(part)
        if trigger and trigger not in result:
            result.append(trigger)
    return result


def _quote_key(trigger: str) -> str:
    return QUOTES.sub('"', trigger)


def _dictionary_spelling(dictionaries: dict[str, dict]) -> Callable[[str, str], str]:
    """Триггер → его написание в справочнике канала, если отличаются только кавычки; несколько похожих — без догадок."""
    spellings: dict[str, dict[str, list[str]]] = {}
    for channel, mapping in dictionaries.items():
        for trigger in mapping:
            spellings.setdefault(channel, {}).setdefault(_quote_key(trigger), []).append(trigger)

    def spelling(channel: str, trigger: str) -> str:
        if trigger in dictionaries.get(channel, {}):
            return trigger
        found = spellings.get(channel, {}).get(_quote_key(trigger), [])
        return found[0] if len(found) == 1 else trigger
    return spelling


def canonical_ratings(ratings: list[Rating], dictionaries: dict[str, dict]) -> list[Rating]:
    spelling = _dictionary_spelling(dictionaries)
    written: dict[tuple[str, str], str] = {}
    result = []
    for rating in ratings:
        key = (rating.channel, rating.operation_name)
        if key not in written:
            triggers = split_operations(rating.operation_name)
            renamed = [spelling(rating.channel, trigger) for trigger in triggers]
            written[key] = rating.operation_name if renamed == triggers else OPERATION_SEPARATOR.join(renamed)
        name = written[key]
        result.append(rating if name == rating.operation_name else replace(rating, operation_name=name))
    return result


def canonical_firings(firings: list[FiringRow], dictionaries: dict[str, dict]) -> list[FiringRow]:
    spelling = _dictionary_spelling(dictionaries)
    return [replace(row, trigger=spelling(row.channel, row.trigger)) if row.trigger else row for row in firings]


def canonical_labels(labels: list[LabelRow], dictionaries: dict[str, dict]) -> list[LabelRow]:
    """В подписях канала нет: написание меняется, только если оно одно на все справочники и своей подписи у него нет."""
    spelling = _dictionary_spelling({"": {trigger: None for mapping in dictionaries.values() for trigger in mapping}})
    taken = {row.code for row in labels if row.dimension == "trigger"}
    result = []
    for row in labels:
        code = spelling("", row.code) if row.dimension == "trigger" else row.code
        if code != row.code and code not in taken:
            taken.add(code)
            row = replace(row, code=code)
        result.append(row)
    return result


def canonical_insights(insights: list[InsightRow], dictionaries: dict[str, dict]) -> list[InsightRow]:
    """Ответ агента по таблице аномалий прежней сборки остаётся при своём триггере; занятое написание не повторяется."""
    spelling = _dictionary_spelling(dictionaries)
    taken = {(row.date, row.channel, row.metric, row.item) for row in insights if row.dimension == "trigger"}
    result = []
    for row in insights:
        item = spelling(row.channel, row.item) if row.dimension == "trigger" else row.item
        key = (row.date, row.channel, row.metric, item)
        if item != row.item and key not in taken:
            taken.add(key)
            row = replace(row, item=item)
        result.append(row)
    return result


def is_placeholder(value: object) -> bool:
    return value is not None and str(value).strip().casefold() in PLACEHOLDERS


def as_text(value: object) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return None if not text or text.casefold() in PLACEHOLDERS else text


def as_date(value: object) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = as_text(value)
    if text is None:
        return None
    for parser in (date.fromisoformat, datetime.fromisoformat):
        try:
            parsed = parser(text)
            return parsed.date() if isinstance(parsed, datetime) else parsed
        except ValueError:
            pass
    for pattern in ("%d.%m.%Y %H:%M:%S", "%d.%m.%Y %H:%M", "%d.%m.%Y"):
        try:
            return datetime.strptime(" ".join(text.split()), pattern).date()
        except ValueError:
            pass
    return None


# J-126: название канала из выгрузки — без учёта регистра: «ЮЛ: Интернет-Банк» и «ЮЛ: Интернет-банк» один канал
_CHANNEL_ALIASES_FOLDED = {name.casefold(): channel for name, channel in CHANNEL_ALIASES.items()}


def as_channel(value: object) -> str:
    text = as_text(value) or ""
    return _CHANNEL_ALIASES_FOLDED.get(text.casefold(), text)


def as_clock(value: object) -> str | None:
    """Время ячейки даты «ЧЧ:ММ»; ровно полночь — ячейка-дата без времени, а не время опроса."""
    if isinstance(value, date) and not isinstance(value, datetime):
        return None
    moment = as_datetime(value)
    clock = None if moment is None else f"{moment:%H:%M}"
    return None if clock == "00:00" else clock


def as_datetime(value: object) -> datetime | None:
    """Время источника без перевода часового пояса, включая ISO с offset."""
    if isinstance(value, datetime):
        return value.replace(tzinfo=None)
    if isinstance(value, date):
        return datetime.combine(value, datetime.min.time())
    text = as_text(value)
    if text is None:
        return None
    text = " ".join(text.split())
    try:
        return datetime.fromisoformat(text).replace(tzinfo=None)
    except ValueError:
        pass
    # Дата без времени — полночь, как ячейка-дата xlsx (CSV пишет её `дд.мм.гггг`).
    for pattern in ("%d.%m.%Y %H:%M:%S.%f", "%d.%m.%Y %H:%M:%S", "%d.%m.%Y %H:%M", "%d.%m.%Y"):
        try:
            return datetime.strptime(text, pattern)
        except ValueError:
            pass
    return None


def as_segment(value: object) -> str | None:
    if is_placeholder(value):
        return NO_SEGMENT
    text = as_text(value)
    return SEGMENT_ALIASES.get(text.casefold(), text) if text else None


_EMOTIONS_FOLDED = {name.casefold(): name for name in EMOTIONS}
_TRUE = frozenset({"1", "да", "true", "yes", "y", "д"})
_FALSE = frozenset({"0", "нет", "false", "no", "n", "н"})


def as_flag(value: object) -> tuple[bool | None, bool]:
    """Флаг эмоции: 1/0, да/нет, true/false → bool; пусто → None. Второе — значение было, но непонятное."""
    if isinstance(value, bool):
        return value, False
    if isinstance(value, (int, float)) and value in (0, 1):
        return bool(value), False
    text = as_text(value)
    if text is None:
        return None, False
    folded = re.sub(r"^([01])[.,]0+$", r"\1", text.casefold())
    if folded in _TRUE:
        return True, False
    if folded in _FALSE:
        return False, False
    return None, True


def emotion_values(cells: dict, client_comment: str | None) -> dict:
    """Поля EMOTION_FIELDS строки оценки. Без комментария — всё None: «Нет»/0 у такой оценки — не данные о накале."""
    empty = {name: None for name in EMOTION_FIELDS}
    if not any(cells.get(name) is not None for name in EMOTION_FIELDS):
        return {**empty, "emotion_invalid": False, "emotion_unknown": False}
    # J-?: без класса и накала оценка не размечена (месяц без разметки) — всё «нет данных», если и флаги пусты или 0,
    # и цитаты нет: иначе неразмеченный месяц читался бы как «накал 0, угроз ухода нет». Флаг «да» или цитата без
    # класса — неполная разметка: значения остаются, импорт предупреждает (import-emotion-invalid)
    partial = False
    if as_text(cells.get("emotion")) is None and as_text(cells.get("emotion_intensity")) is None:
        parsed = [as_flag(cells.get(name)) for name in EMOTION_FLAGS]
        if not any(value or odd for value, odd in parsed) and as_text(cells.get("emotion_quote")) is None:
            return {**empty, "emotion_invalid": False, "emotion_unknown": False}
        partial = True
    invalid = partial
    emotion_text = as_text(cells.get("emotion"))
    emotion = _EMOTIONS_FOLDED.get(emotion_text.casefold()) if emotion_text else None
    unknown = bool(emotion_text) and emotion is None
    raw_intensity = cells.get("emotion_intensity")
    intensity = None
    if as_text(raw_intensity) is not None:
        text = str(raw_intensity).strip()
        match = re.fullmatch(r"([0-9])(?:[.,]0+)?", text) if not isinstance(raw_intensity, bool) else None
        intensity = int(match.group(1)) if match and int(match.group(1)) in EMOTION_INTENSITY else None
        invalid |= intensity is None
    flags = {}
    for name in EMOTION_FLAGS:
        flags[name], odd = as_flag(cells.get(name))
        invalid |= odd
    values = {"emotion": emotion, "emotion_intensity": intensity, **flags, "emotion_quote": as_text(cells.get("emotion_quote"))}
    if not (client_comment and client_comment.strip()):
        values = empty
    return {**values, "emotion_invalid": invalid, "emotion_unknown": unknown}


def as_pin(value: object) -> str | None:
    """Пин клиента — строка как есть: «00123» остаётся «00123». Число из Excel — без «.0»."""
    if isinstance(value, bool):
        return None
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, int):
        return str(value)
    text = as_text(value)
    # «4567.0» из CSV (pandas пишет так числовую колонку с пропусками) — тот же пин, что 4567.0 из Excel
    match = re.fullmatch(r"([0-9]+)\.0+", text) if text else None
    return match.group(1) if match else text


def as_month(value: object) -> str | None:
    """Месяц листа audience: дата любого дня месяца, «ГГГГ-ММ» или «ММ.ГГГГ» → «ГГГГ-ММ»."""
    day = as_date(value)
    if day is not None:
        return f"{day:%Y-%m}"
    text = as_text(value)
    if text is None:
        return None
    for pattern in ("%Y-%m", "%m.%Y"):
        try:
            return f"{datetime.strptime(text, pattern):%Y-%m}"
        except ValueError:
            pass
    return None


def audience_count(value: object) -> int | None:
    """Целое не меньше нуля; 1234.0 из Excel — тоже целое. Пусто или иное — None."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, str):
        # Разделители тысяч: пробел, неразрывный и узкий неразрывный; «1234.0» / «1234,0» из CSV — тоже целое
        text = re.sub(r"[ \u00a0\u202f]", "", value.strip())
        match = re.fullmatch(r"([0-9]+)(?:[.,]0+)?", text)
        return int(match.group(1)) if match else None
    if isinstance(value, (int, float)) and float(value).is_integer() and value >= 0:
        return int(value)
    return None


def as_role(value: object) -> str | None:
    text = as_text(value)
    return ROLE_ALIASES.get(text.upper(), text) if text else None


def as_problem_type(value: object) -> str | None:
    text = as_text(value)
    return PROBLEM_TYPE_ALIASES.get(" ".join(text.split()).casefold(), text) if text else None


def as_screen(value: object) -> str | None:
    """Экран приложения: «demoScreen_s» и «demoScreen» — один экран."""
    text = as_text(value)
    return (text.removesuffix("_s") or text) if text else None


# id клиента и документа не должны попасть в ratings и ссылку: почта, UUID, токен без дефисов, номер файла, от 7 цифр
_PAGE_ID = re.compile(r".*@.*|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|(?=.*\d)[\w~=+]{16,}|\d+\.\w{1,5}|(?:.*\d){7,}.*|.*\d{6,}.*", re.IGNORECASE)


def _is_page_id(part: str) -> bool:
    """Часть пути из одних цифр и знаков — тоже номер; «demo-page-v2» и «tax-declaration-2025» — названия."""
    has_digit = any(char.isdigit() for char in part)
    return (has_digit and not any(char.isalpha() for char in part)) or bool(_PAGE_ID.fullmatch(part))


def as_page(value: object) -> str | None:
    """Путь страницы без домена, параметров и id: «/statement» и «/statement/» — одна страница, id — «*»."""
    text = as_text(value)
    if text is None:
        return None
    path = re.split(r"[?#;]", re.sub(r"^[a-z]+://[^/?#]*", "", text, flags=re.IGNORECASE), maxsplit=1)[0]
    parts = [unquote(part).strip().casefold() for part in path.split("/") if part.strip()]
    return "/" + "/".join("*" if _is_page_id(part) else part for part in parts)


def as_device_os(value: object) -> str | None:
    text = as_text(value)
    return {"android": "and", "and": "and", "ios": "ios"}.get(text.casefold(), text) if text else None


def as_mark(value: object) -> object:
    """Оценка как есть, но целое в дробной записи — целым (J-127).

    CSV, сохранённый скриптом или pandas, пишет оценку «5.0»: значение то же, а проверка
    `mark-range` ждёт целое и отклонила бы каждую строку. Дробная оценка вроде «4,5» не
    округляется — она остаётся числом и по-прежнему не проходит проверку.
    """
    if as_text(value) is None:
        return None
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _is_number(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def rollout_users(value: object) -> int | None:
    """Число пользователей раскатки — целое больше нуля, иначе None."""
    if not _is_number(value) or value <= 0 or (isinstance(value, float) and not value.is_integer()):
        return None
    return int(value)


def incident_effect(value: object) -> float | None:
    """Эффект аварии как доля: `0…1` — уже доля, `>1…100` — проценты; иначе None.

    Отрицательный эффект сохраняется отрицательным по тому же правилу доли и процентов (меньше −100 — невалиден,
    как больше 100): это ошибка источника, импорт предупреждает `import-incident-invalid-effect`, экран пишет «доля
    некорректна в источнике», а не «0 %». Раньше он считался нулём (`J-84`) и выглядел как авария без затронутых.
    """
    if not _is_number(value) or value > 100 or value < -100:
        return None
    if value < 0:
        return float(value) if value >= -1 else value / 100
    return float(value) if value <= 1 else value / 100


_VERSION_NUMBER = re.compile(r"\d+(?:\.\d+)+")


def feature_version(value: object) -> str | None:
    """Первый номер вида 12.3 / 12.3.1 в тексте ячейки, как записан: «12.30» не становится «12.3»."""
    text = as_text(value)
    found = _VERSION_NUMBER.search(text) if text else None
    return found.group(0) if found else None


# Платформа фичи записана в названии: одна фича АБМ — строка на iOS и строка на Android
_FEATURE_OS = (("iOS", re.compile(r"(?i)\b(?:ios|айос)\b")), ("Android", re.compile(r"(?i)\b(?:android|андроид)\b")))
_FEATURE_OS_WORD = re.compile(r"(?i)[\s\-–—_/:(\[]*\b(?:ios|айос|android|андроид)\b[\s)\]]*")


def feature_os(name: object, platform: object = None) -> str | None:
    """iOS или Android из колонки platform, иначе из названия; обе или ни одной — None."""
    for text in (as_text(platform), as_text(name)):
        found = [os for os, pattern in _FEATURE_OS if text and pattern.search(text)]
        if len(found) == 1:
            return found[0]
    return None


def feature_title(name: object) -> str | None:
    """Название без слова платформы: по нему строки iOS и Android собираются в одну фичу."""
    text = as_text(name)
    if text is None or feature_os(text) is None:
        return text
    title = " ".join(_FEATURE_OS_WORD.sub(" ", text).split()).strip(" -–—_:/.,")
    return title or text


def feature_date(value: object) -> date | None:
    return as_date(value)


def feature_flag(value: object) -> bool | None:
    """not_planned_for_all: пусто — False; нераспознанное — None."""
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)) and value in (0, 1):
        return bool(value)
    text = as_text(value)
    if text is None:
        return False
    folded = text.casefold()
    if folded in FEATURE_FLAG_TRUE:
        return True
    if folded in FEATURE_FLAG_FALSE:
        return False
    return None


def feature_problems(row: FeatureRow) -> list[str]:
    """Общий контракт строки rollouts_data для проверки и конвертера: только номер строки, без значений."""
    codes = []
    filled = [raw for raw in row.milestones if as_text(raw) is not None]
    if filled and not row.name:
        codes.append("feature-missing-name")
    if any(feature_date(raw) is None for raw in filled):
        codes.append("feature-invalid-milestone")
    if as_text(row.planned_all) is not None and feature_date(row.planned_all) is None:
        codes.append("feature-invalid-planned")
    if feature_flag(row.not_planned_all) is None:
        codes.append("feature-invalid-not-planned")
    return [f"{FEATURES_SHEET}:{row.row}: {code}" for code in codes]


def incident_problems(row: IncidentRow) -> list[str]:
    """Общий безопасный контракт аварии для проверки и конвертера."""
    codes = []
    if not isinstance(row.date, date):
        codes.append("incident-invalid-date")
    if incident_effect(row.effect) is None:
        codes.append("incident-invalid-effect")
    if row.started_at is not None or row.ended_at is not None:
        if not isinstance(row.started_at, datetime) or not isinstance(row.ended_at, datetime):
            codes.append("incident-invalid-interval")
        elif row.started_at.tzinfo is not None or row.ended_at.tzinfo is not None:
            codes.append("incident-invalid-interval")
        elif row.ended_at < row.started_at:
            codes.append("incident-end-before-start")
        elif row.date != row.started_at.date():
            codes.append("incident-date-mismatch")
    return [f"incidents:{row.row}: {code}" for code in codes]


def _header(sheet) -> list[str | None]:
    for row in sheet.iter_rows(min_row=1, max_row=1, values_only=True):
        return [as_text(cell) for cell in row]
    return []


def load(path: str | Path, *, local=False, cache_dir: str | Path | None = None) -> Extract:
    """Разбор книги; с `cache_dir` один разбор на книгу, а не на каждый запуск скрипта.

    Сборщик мусора на время разбора выключен: миллионы новых объектов запускают
    его впустую (циклов здесь нет), без него разбор на 20% быстрее.
    """
    key = _cache_key(path, local) if cache_dir else None
    collecting = gc.isenabled()
    gc.disable()
    try:
        cached = _read_cache(cache_dir, key) if key else None
        if cached is not None:
            return cached
        workbook = _open_workbook(path)
        try:
            extract = read_extract(workbook, local=local)
        finally:
            workbook.close()
    except Exception:
        if cache_dir:
            _drop_cache(cache_dir)
        raise
    finally:
        if collecting:
            gc.enable()
    # Книгу подменили во время разбора: результат не под её ключом.
    if key and _cache_key(path, local) == key:
        _write_cache(cache_dir, key, extract)
    return extract


def _open_workbook(path: str | Path):
    """Файл — книга xlsx, каталог — CSV по листам и фрагментам."""
    if Path(path).is_dir():
        from csv_workbook import CsvWorkbook
        return CsvWorkbook.from_directory(path)
    from openpyxl import load_workbook
    return load_workbook(path, read_only=True, data_only=True)


# Кэш разобранной книги: в файле значения ячеек, каталог обязан быть вне git (data/local/).
# Один файл на каталог: новая книга вытесняет прежнюю копию, а не копится рядом с ней.
# Только успешный разбор: отказ повторяется при каждом запуске с тем же кодом ошибки,
# а прежняя копия удаляется: пустую или удалённую книгу кэш не должен переживать.
CACHE_FILE = "extract.pickle"


def _drop_cache(cache_dir: str | Path) -> None:
    try:
        (Path(cache_dir) / CACHE_FILE).unlink(missing_ok=True)
    except OSError:
        pass


def _cache_key(path: str | Path, local: bool) -> str | None:
    """Содержимое книги, профиль и всё, от чего зависит результат разбора; нечитаемый файл — без кэша."""
    from openpyxl import __version__ as openpyxl_version

    digest = hashlib.sha256(repr((sys.version_info[:3], openpyxl_version, local)).encode())
    digest.update(Path(__file__).read_bytes())
    digest.update(Path(__file__).with_name("csv_workbook.py").read_bytes())
    try:
        folder = Path(path).is_dir()
        for item in sorted(item for item in Path(path).iterdir() if item.is_file()) if folder else [Path(path)]:
            # Имя фрагмента задаёт порядок «новее — старее», поэтому входит в ключ.
            digest.update(item.name.encode() if folder else b"")
            with item.open("rb") as source:
                while block := source.read(1 << 20):
                    digest.update(block)
    except OSError:
        return None
    return digest.hexdigest()


def _read_cache(cache_dir: str | Path, key: str) -> Extract | None:
    """Битый или чужой файл кэша — обычный промах: книга разбирается заново."""
    try:
        with open(Path(cache_dir) / CACHE_FILE, "rb") as file:
            if pickle.load(file) != key:
                return None
            extract = pickle.load(file)
    except Exception:  # noqa: BLE001 — unpickling битого файла бросает что угодно
        return None
    return extract if isinstance(extract, Extract) else None


def _write_cache(cache_dir: str | Path, key: str, extract: Extract) -> None:
    """Запись через временный файл с правами 0600; сбой записи не мешает сборке."""
    temporary = None
    try:
        folder = Path(cache_dir)
        folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        descriptor, temporary = tempfile.mkstemp(dir=folder, prefix=f"{CACHE_FILE}.")
        with os.fdopen(descriptor, "wb") as file:
            pickle.dump(key, file, protocol=pickle.HIGHEST_PROTOCOL)
            pickle.dump(extract, file, protocol=pickle.HIGHEST_PROTOCOL)
        os.replace(temporary, folder / CACHE_FILE)
    except Exception:  # noqa: BLE001 — кэш только ускоряет, без него результат тот же
        pass
    finally:
        # В том числе при Ctrl+C: во временном файле те же значения ячеек.
        if temporary:
            Path(temporary).unlink(missing_ok=True)


def read_extract(workbook, *, local=False) -> Extract:
    """Книга — всё, у чего есть `worksheets` с `title` и `iter_rows` как у openpyxl (xlsx или CSV по листам)."""
    ratings: list[Rating] = []
    dictionaries: dict[str, dict[str, tuple[str, str]]] = {}
    plan: list[PlanRow] = []
    labels: list[LabelRow] = []
    insights: list[InsightRow] = []
    events = {ROLLOUTS_SHEET: [], INCIDENTS_SHEET: [], AUDIENCE_SHEET: [], FEATURES_SHEET: [], FIRINGS_SHEET: []}

    scenarios: dict[str, dict[str, str | None]] = {}
    dropped, overlap, missing = _read_workbook(workbook, ratings, dictionaries, plan, labels, insights, events, scenarios)
    firings, problems, replaced = _join_firings(events[FIRINGS_SHEET])
    dropped += replaced
    ratings = canonical_ratings(ratings, dictionaries)
    ratings21 = [rating for rating in ratings if is_voc21_sheet(rating.sheet)]
    ratings = [rating for rating in ratings if not is_voc21_sheet(rating.sheet)]
    if not ratings:
        raise SchemaError("в выгрузке нет ни одного листа оценок")
    firings = canonical_firings(firings, dictionaries)
    labels = canonical_labels(labels, dictionaries)
    insights = canonical_insights(insights, dictionaries)
    extract = Extract(ratings, dictionaries, plan, labels, insights,
                      import_warnings=["import-fragments-overlap"] if overlap else [],
                      rollouts=events[ROLLOUTS_SHEET], incidents=events[INCIDENTS_SHEET],
                      dropped_fragments=dropped, audience=events[AUDIENCE_SHEET], missing_from_fragments=missing,
                      features=events[FEATURES_SHEET], scenarios=scenarios,
                      firings=firings, firing_problems=problems,
                      voc21=Extract(ratings21, dictionaries, [], []) if ratings21 else None)
    return prepare_import(extract, local=local)


def read_voc21_sheets(workbook) -> Extract:
    """Оценки VOC 2.1 без обычных: выгрузка ждёт их, но строки проверяются сразу."""
    ratings: list[Rating] = []
    _read_workbook(workbook, ratings, {}, [], [], [], {})
    return Extract(ratings, {}, [], [])


def read_service_sheets(workbook) -> list[str]:
    """Формат листов и ошибки строк счётчика; связи с оценками проверит сборка, когда оценки появятся."""
    events = {ROLLOUTS_SHEET: [], INCIDENTS_SHEET: [], AUDIENCE_SHEET: [], FEATURES_SHEET: [], FIRINGS_SHEET: []}
    _read_workbook(workbook, [], {}, [], [], [], events)
    return _join_firings(events[FIRINGS_SHEET])[1]


# Расхождение здесь — сломанная выгрузка, а не повтор с другим разрезом: такой код не исключается.
FACT_CORE_FIELDS = {"sheet", "channel", "appeal_date", "mark", "operation_name"}


def _pick_version(rows: list[Rating]) -> Rating:
    """Случайная версия без случайности между сборками: одна книга даёт одни и те же метрики."""
    digest = hashlib.sha256(rows[0].voc_ccode.encode()).digest()
    return rows[int.from_bytes(digest[:8], "big") % len(rows)]


def prepare_local(extract: Extract) -> Extract:
    return prepare_import(extract, local=True)


def prepare_import(extract: Extract, *, local=False) -> Extract:
    """Один VOC_CCODE — один факт; разные метки сохраняются без выбора версии.

    Числа, идентичность факта и тексты обязаны совпадать. Конфликт этих полей
    нельзя разрешить порядком строк; исходную книгу функция не изменяет.
    В профиле local у кода, где расходятся только разрезы и тексты, берётся одна
    версия, псевдослучайная, но стабильная между сборками, и считается в
    `resolved_conflicts`; расхождение ядра факта блокирует всегда.
    """
    groups: dict[str, list[Rating]] = {}
    for rating in extract.ratings:
        if not local or rating.mark is not None:
            groups.setdefault(rating.voc_ccode, []).append(rating)
    if local and not groups:
        raise SchemaError("no-filled-ratings: в выгрузке нет заполненных оценок")
    compare = [item.name for item in fields(Rating)
               if item.name not in {"row", "annotations", "answer_date", "appeal_time", *ANNOTATION_FIELDS, *EMOTION_FIELDS, "emotion_invalid", "emotion_unknown", "emotion_conflict", "screen", "scenario", *PIN_FIELDS}]
    ratings = []
    notices = list(extract.import_warnings)
    resolved = extract.resolved_conflicts
    for rows in groups.values():
        first = rows[0]
        differing = {name for row in rows[1:] for name in compare if getattr(row, name) != getattr(first, name)}
        if any(type(row.mark) is not type(first.mark) for row in rows[1:]) or differing & FACT_CORE_FIELDS or (differing and not local):
            raise SchemaError("duplicate-fact-conflict: повтор VOC_CCODE содержит разные факты или тексты")
        if differing:
            resolved += 1
            first = _pick_version(rows)
        # Строки одной метки, которые отличаются только цитатой, — одна метка с первой непустой цитатой
        merged: dict[tuple, tuple] = {}
        for annotation in (annotation for row in rows for annotation in (row.annotations or (row.annotation,))):
            if not any(annotation):
                continue
            key = annotation[:QUOTE_AT]
            if key not in merged or (not merged[key][QUOTE_AT] and annotation[QUOTE_AT]):
                merged[key] = annotation
        annotations = tuple(merged.values())
        if len(rows) > 1 and "import-deduplicated" not in notices:
            notices.append("import-deduplicated")
        if len(annotations) > 1 and "import-multiple-annotations" not in notices:
            notices.append("import-multiple-annotations")
        # Скаляры совместимы со старым JSON; расчёты читают все annotations.
        primary = annotations[0] if annotations else (None,) * len(ANNOTATION_FIELDS)
        # Эмоция — одна на оценку: строки разметки одного кода повторяют её, берётся первая заполненная. Только из строк
        # с тем же комментарием, что у выбранной версии (в --local версия выбирается): без комментария — нет данных
        same = [row for row in rows if row.client_comment == first.client_comment]
        emotion = {name: next((getattr(row, name) for row in same if getattr(row, name) is not None), None) for name in EMOTION_FIELDS}
        if not (first.client_comment and first.client_comment.strip()):
            emotion = dict.fromkeys(EMOTION_FIELDS)
        # Значения эмоции одинаковы во всех строках одного кода; расхождение заполненных — ошибка импорта, не выбор
        conflict = any(len({getattr(row, name) for row in same if getattr(row, name) is not None}) > 1 for name in EMOTION_FIELDS)
        # Пины — атрибут клиента, не факта: строка разметки может их не нести. Берётся первый заполненный
        # из всех строк кода; разные заполненные — предупреждение import-pins-differ, импорт не останавливается
        pins = {name: next((getattr(row, name) for row in rows if getattr(row, name)), None) for name in PIN_FIELDS}
        if "import-pins-differ" not in notices and any(
                len({getattr(row, name) for row in rows if getattr(row, name)}) > 1 for name in PIN_FIELDS):
            notices.append("import-pins-differ")
        # Экран — признак оценки, а не строки разметки: первое заполненное, в сверку факта не входит
        screen = next((row.screen for row in rows if row.screen), None)
        appeal_time = next((row.appeal_time for row in rows if row.appeal_time), None)
        scenario = next((row.scenario for row in rows if row.scenario), None)
        ratings.append(replace(first, **dict(zip(ANNOTATION_FIELDS, primary)), annotations=annotations, **emotion, **pins, screen=screen,
                               appeal_time=appeal_time,
                               scenario=scenario,
                               emotion_invalid=any(row.emotion_invalid for row in rows),
                               emotion_unknown=any(row.emotion_unknown for row in rows), emotion_conflict=conflict))
    if resolved and "import-conflicts-resolved" not in notices:
        notices.append("import-conflicts-resolved")
    voc21 = prepare_import(extract.voc21, local=local) if extract.voc21 else None
    if voc21:
        notices += [code for code in voc21.import_warnings if code not in notices]
        resolved += voc21.resolved_conflicts
    channels = {rating.channel for rating in (*ratings, *(voc21.ratings if voc21 else ()))}
    plan = [row for row in extract.plan if not local or row.channel in channels]
    if len(plan) != len(extract.plan):
        notices.append("import-unused-plan")
    return Extract(ratings, extract.dictionaries, plan, extract.labels, extract.insights, notices,
                   extract.rollouts, extract.incidents, resolved, extract.dropped_fragments, extract.audience,
                   extract.missing_from_fragments, extract.features, extract.scenarios, extract.firings, extract.firing_problems, voc21)


def _replace_older(fragments: list[tuple[int, list[Rating]]], rows: list[Rating]) -> bool:
    """Заполненная оценка нового фрагмента заменяет все строки этого кода в прежних, и только она.

    Пустая оценка фактом не считается и заполненную не затирает. Строка без кода не сопоставима
    ни с чем и остаётся: её отклонит проверка обязательных полей.
    """
    fresh = {row.voc_ccode for row in rows if row.voc_ccode and row.mark is not None}
    overlap = False
    for _, earlier in fragments:
        overlap = overlap or any(row.mark is not None and row.voc_ccode in fresh for row in earlier)
        earlier[:] = [row for row in earlier if row.voc_ccode not in fresh]
    return overlap


def _missing_from(fragments: list[tuple[int, list[Rating]]], rows: list[Rating]) -> dict | None:
    """Оценки прежних фрагментов в диапазоне дат нового, которых в нём нет: кандидаты в удалённые в источнике.

    Сборка их не убирает: файл-правка тоже «не содержит» остальных оценок своих дат. Убирает их подтверждение
    в приложении (`SheetStore.prune_missing`), записывая коды в `excluded` прежних фрагментов.
    """
    present = {row.voc_ccode for row in rows if row.voc_ccode}
    dates = [row.appeal_date for row in rows if row.appeal_date]
    if not dates:
        return None
    first, last = min(dates), max(dates)
    codes = {position: sorted({row.voc_ccode for row in earlier if row.mark is not None and row.voc_ccode
                               and row.voc_ccode not in present and row.appeal_date and first <= row.appeal_date <= last})
             for position, earlier in fragments}
    codes = {position: found for position, found in codes.items() if found}
    return {"from": first, "to": last, "codes": codes} if codes else None


def _read_workbook(workbook, ratings, dictionaries, plan, labels, insights, events, scenarios=None):
    """Несколько листов оценок с одним именем — фрагменты от старого к новому (в xlsx имена уникальны)."""
    fragments: dict[str, list[tuple[int, list[Rating]]]] = {}
    missing: dict[int, dict] = {}
    overlap = False
    shared: dict[str, dict[str, tuple[str, str]]] = {}
    scenarios = {} if scenarios is None else scenarios
    shared_scenarios: dict[str, dict[str, str | None]] = {}
    for position, sheet in enumerate(workbook.worksheets):
        header = _header(sheet)
        name = FIRINGS_SHEET if is_firings_export(header) else sheet.title
        if name == PLAN_SHEET:
            _require_header(name, header, PLAN_COLUMNS)
            plan.extend(_read_plan(sheet, header))
        elif name == LABELS_SHEET:
            _require_header(name, header, LABELS_COLUMNS)
            labels.extend(_read_labels(sheet))
        elif name == INSIGHTS_SHEET:
            _require_header(name, header, INSIGHT_COLUMNS)
            insights.extend(_read_insights(sheet))
        elif name == ROLLOUTS_SHEET:
            _require_header(name, header, ROLLOUT_COLUMNS)
            events[name].extend(RolloutRow(number, *cells) for number, cells in _read_events(sheet, ROLLOUT_OPTIONAL_COLUMNS))
        elif name == INCIDENTS_SHEET:
            events[name].extend(_read_incidents(sheet, header))
        elif name == AUDIENCE_SHEET:
            events[name].extend(_read_audience(sheet, header))
        elif name == FEATURES_SHEET:
            events[name].extend(_read_features(sheet, header))
        elif name == FIRINGS_SHEET:
            events[name].append((position, *_read_firings(sheet, header)))
        elif name == DICTIONARY_SHEET or name.startswith(DICTIONARY_SHEET_PREFIX):
            _read_dictionary_sheet(sheet, header, dictionaries, shared, scenarios, shared_scenarios)
        else:
            excluded = getattr(sheet, "excluded_codes", ())
            rows = [row for row in _read_ratings(sheet, _rating_positions(name, header)) if row.voc_ccode not in excluded]
            # Принятый раньше лист не отклоняется: иначе новая проверка закрыла бы уже собранный дашборд
            if not getattr(sheet, "accepted", False):
                _check_scenarios(name, rows)
            if found := _missing_from(fragments.setdefault(name, []), rows):
                missing[position] = found
            overlap = _replace_older(fragments[name], rows) or overlap
            fragments[name].append((position, rows))
    # Общий справочник главнее отдельного: отдельный мог остаться от прежних загрузок.
    dictionaries.update(shared)
    for channel in shared:
        scenarios.pop(channel, None)
    scenarios.update(shared_scenarios)
    dropped = []
    for group in fragments.values():
        for position, rows in group:
            ratings.extend(rows)
            if position != group[-1][0] and all(row.mark is None for row in rows):
                dropped.append(position)
    return dropped, overlap, missing


def _require_header(sheet_name: str, header: list[str | None], expected: list[str]) -> None:
    if header[: len(expected)] != expected:
        raise SchemaError(
            # Без самой шапки: в первой строке файла могут оказаться данные.
            f"лист «{sheet_name}»: нужны колонки {expected}"
        )


def _rating_positions(sheet_name, header) -> dict[str, int]:
    candidates = {}
    for index, written in enumerate(header):
        canonical = COLUMN_NAMES.get(written.casefold()) if written else None
        if canonical is None and sheet_channel(sheet_name) == "НИБ" and written:
            canonical = NIB_COLUMN_NAMES.get(written.casefold())
        if canonical is None:
            continue
        candidates.setdefault(canonical, []).append(index)
    positions = {}
    for canonical, indices in candidates.items():
        if len(indices) == 1:
            positions[canonical] = indices[0]
            continue
        pair = RATING_COLUMN_PAIRS.get(canonical)
        preferred = PREFERRED_RATING_COLUMNS.get(canonical)
        names = {header[index].casefold() for index in indices}
        nib_pair = NIB_RATING_PAIRS.get(canonical) if sheet_channel(sheet_name) == "НИБ" else None
        if len(indices) == 2 and nib_pair and names == set(nib_pair):
            positions[canonical] = next(index for index in indices if header[index].casefold() == nib_pair[1])
            continue
        if len(indices) == 2 and pair and names == {canonical.casefold(), pair.casefold()}:
            positions[canonical] = next(index for index in indices if header[index].casefold() == preferred.casefold())
            if canonical in FALLBACK_RATING_COLUMNS:
                positions[FALLBACK_RATING_COLUMNS[canonical]] = next(
                    index for index in indices if header[index].casefold() != preferred.casefold())
            continue
        raise SchemaError(f"лист «{sheet_name}»: повтор колонки {canonical!r} ({header[indices[-1]]!r})")
    required = set(CORE_RATING_COLUMNS)
    if set(DETAIL_COLUMNS).intersection(positions):
        required.update(DETAIL_COLUMNS)
    missing = required - positions.keys()
    if missing:
        raise SchemaError(f"лист «{sheet_name}»: нет обязательных колонок {sorted(missing)}")
    return positions


TECHNICAL_GROUPS = frozenset({
    "технические категории - оценка не исключается",
    "технические категории - оценка исключается",
})


def _technical_group(value) -> bool:
    text = as_text(value)
    return bool(text) and " ".join(text.split()).casefold() in TECHNICAL_GROUPS


def _dko_category(cells):
    if _technical_group(cells.get("categorygroup_main_name")):
        return None
    raw = as_text(cells.get("oslk_negative_category"))
    if raw and " ".join(raw.split()).casefold() == "нет категории":
        group = cells.get("oslk_categorygroup")
        return None if _technical_group(group) else as_text(group)
    return as_text(cells.get("categoryname_main_name"))


def _cross_group(value):
    """J-151: «Не применимо» — не группа, а отсутствие пересечения."""
    text = as_text(value)
    return None if not text or " ".join(text.split()).casefold() == "не применимо" else text


def _read_ratings(sheet, positions):
    is_nib = sheet_channel(sheet.title) == "НИБ"
    for number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if row is None or all(cell is None for cell in row):
            continue
        cells = {name: row[index] if index < len(row) else None for name, index in positions.items()}
        yield Rating(
            sheet=sheet.title,
            row=number,
            voc_ccode=as_text(cells["VOC_CCODE"]) or "",
            appeal_date=as_date(cells["APPEAL_DATE"]),
            appeal_time=as_clock(cells["APPEAL_DATE"]),
            answer_date=as_date(cells["ANSWER_DATE"]),
            channel="НИБ" if is_nib else as_channel(cells["CHANNEL_NAME"]),
            segment=as_segment(cells["CLIENTSEGMENT_CCODE"]) or "",
            operation_name=as_text(cells["OPERATION_NAME"]) or "",
            mark=as_mark(cells["MARK1_VALUE"]),
            client_comment=as_text(cells["CLIENT_COMMENT"]),
            oslk_expertise_name=as_text(cells["OSLK_EXPERTISE_NAME"]),
            domain=as_text(cells["domain"]),
            problem_type=as_problem_type(cells["problem_type"]),
            problem=as_text(cells["problem"]) or as_text(cells.get(FALLBACK_RATING_COLUMNS["problem"])),
            category_group=as_text(cells.get("categorygroup_main_name")),
            category_cross=_cross_group(cells.get("categorygroup_cross_name")),
            category=as_text(cells.get("categoryname_main_name")),
            device_os=as_device_os(cells.get("device_os")),
            app_version=as_text(cells.get("app_os_version")),
            role=as_role(cells.get(ROLE_COLUMN)) or as_role(cells.get(FALLBACK_RATING_COLUMNS[ROLE_COLUMN])),
            dko_category=_dko_category(cells),
            **{name: as_text(cells.get(name)) for name in MARKUP_COLUMNS},
            **emotion_values(cells, as_text(cells["CLIENT_COMMENT"])),
            **{name: as_pin(cells.get(name)) for name in PIN_FIELDS},
            screen=as_page(cells.get(PAGE_COLUMN)) if is_nib else as_screen(cells.get(SCREEN_COLUMN)),
            scenario=as_text(cells.get(SCENARIO_COLUMN)),
        )


def _read_dictionary(sheet, scenario_at: int | None) -> tuple[dict[str, tuple[str, str]], dict[str, str | None]]:
    mapping: dict[str, tuple[str, str]] = {}
    scenarios: dict[str, str | None] = {}
    width = max(len(DICTIONARY_COLUMNS), (scenario_at or 0) + 1)
    for row in sheet.iter_rows(min_row=2, values_only=True):
        cells = list(row or ()) + [None] * (width - len(row or ()))
        trigger = as_text(cells[0])
        if trigger is None:
            continue
        mapping[trigger] = (as_text(cells[1]) or "", as_text(cells[2]) or "")
        if scenario_at is not None:
            scenarios[trigger] = as_text(cells[scenario_at])
    return mapping, scenarios


def _scenario_position(name: str, header: list[str | None]) -> int | None:
    found = [index for index, written in enumerate(header) if written and written.strip().casefold() in DICTIONARY_SCENARIO_COLUMNS]
    if len(found) > 1:
        raise SchemaError(f"лист «{name}»: повтор колонки сценария")
    return found[0] if found else None


def _read_dictionary_sheet(sheet, header, dictionaries, shared, scenarios, shared_scenarios) -> None:
    """Общий формат узнаётся по колонкам (`channelname` или `channel`, `product`, `operation`), прежний — по шапке."""
    name = sheet.title
    positions: dict[str, int] = {}
    for index, written in enumerate(header):
        key = written.casefold() if written else None
        if key in DICTIONARY_CHANNEL_COLUMNS or key in ("product", "operation"):
            key = "channel" if key in DICTIONARY_CHANNEL_COLUMNS else key
            if key in positions:
                raise SchemaError(f"лист «{name}»: повтор колонки {written!r}")
            positions[key] = index
    channel = name[len(DICTIONARY_SHEET_PREFIX):].strip()
    if not {"product", "operation"} <= positions.keys() or (not channel and "channel" not in positions):
        if not channel:
            raise SchemaError(f"лист «{name}»: нужны колонки channelname или channel, product, operation")
        _require_header(name, header, DICTIONARY_COLUMNS)
        scenario_at = _scenario_position(name, header)
        dictionaries[channel], found = _read_dictionary(sheet, scenario_at)
        if scenario_at is None:
            scenarios.pop(channel, None)
        else:
            scenarios[channel] = found
        return
    scenario_at = _scenario_position(name, header)
    target = shared if "channel" in positions else dictionaries
    target_scenarios = shared_scenarios if "channel" in positions else scenarios
    if "channel" not in positions:
        dictionaries.setdefault(channel, {})
        if scenario_at is not None:
            scenarios.setdefault(channel, {})
    for row in sheet.iter_rows(min_row=2, values_only=True):
        cells = list(row or ()) + [None] * len(header)
        operation = as_text(cells[positions["operation"]])
        written = as_text(cells[positions["channel"]]) if "channel" in positions else channel
        if operation is None or not written:
            continue
        owner = DICTIONARY_CHANNEL_CODES.get(written.casefold(), as_channel(written))
        target.setdefault(owner, {})[operation] = ("", as_text(cells[positions["product"]]) or "")
        if scenario_at is not None:
            target_scenarios.setdefault(owner, {})[operation] = as_text(cells[scenario_at])
        else:
            # Лист без колонки сценария перезаписал продукт триггера: сценарий прежнего листа к нему больше не относится
            target_scenarios.get(owner, {}).pop(operation, None)


def _plan_version(value: object) -> str | None:
    text = as_text(value)
    if text is None:
        return None
    return PLAN_VERSIONS.get(text.casefold().removeprefix("voc").strip().replace(",", "."), "")


def _read_plan(sheet, header):
    version_at = next((index for index, name in enumerate(header) if name and name.casefold() == PLAN_VERSION_COLUMN), None)
    for number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if row is None or all(cell is None for cell in row):
            continue
        cells = list(row) + [None] * (len(PLAN_COLUMNS) - len(row))
        yield PlanRow(
            row=number,
            channel=as_channel(cells[0]),
            segment=as_segment(cells[1]),
            period_from=as_date(cells[2]),
            period_to=as_date(cells[3]),
            minimum=cells[4],
            maximum=cells[5],
            version=_plan_version(cells[version_at]) if version_at is not None and version_at < len(cells) else None,
        )


def _read_labels(sheet):
    """Подпись написанного кода главнее подписи кода, сведённого к нему (`СКБ` → `СБ`): иначе их двое на один код."""
    rows = list(_label_rows(sheet))
    exact = {row.code for row, aliased in rows if row.dimension == "segment" and not aliased}
    return [row for row, aliased in rows if not (aliased and row.code in exact)]


def _label_rows(sheet):
    for number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if row is None or all(cell is None for cell in row):
            continue
        cells = list(row) + [None] * (len(LABELS_COLUMNS) - len(row))
        written = as_text(cells[0]) or ""
        if written.strip().lower() in RETIRED_LABEL_DIMENSIONS:
            continue
        dimension = LABEL_DIMENSIONS.get(written.strip().lower())
        if dimension is None:
            known = ", ".join(sorted(LABEL_DIMENSIONS))
            raise SchemaError(
                f"лист {LABELS_SHEET!r}, строка {number}: неизвестное измерение "
                f"{written!r}. Известные: {known}. Опечатка здесь молча лишила бы "
                f"интерфейс подписей, поэтому разбор остановлен (D-39)"
            )
        written_code = as_text(cells[1]) or ""
        code = (as_segment(written_code) or "") if dimension == "segment" else written_code
        yield LabelRow(row=number, dimension=dimension, code=code, label=as_text(cells[2])), code != written_code


def _read_insights(sheet):
    for number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if row is None or all(cell is None for cell in row):
            continue
        cells = list(row) + [None] * (len(INSIGHT_COLUMNS) - len(row))
        yield InsightRow(
            row=number,
            date=as_date(cells[0]),
            channel=as_text(cells[1]) or "",
            metric=as_text(cells[2]) or "",
            dimension=as_text(cells[3]) or "",
            item=(as_segment(cells[4]) if as_text(cells[3]) == "segment" else as_text(cells[4])) or "",
            value=cells[5],
            comment=as_text(cells[6]),
            importance=as_text(cells[7]),
        )


def _read_events(sheet, optional_columns):
    """Первые четыре поля прежние; необязательные атрибуты J-20 — по имени."""
    header = _header(sheet)
    positions = {}
    for index, name in enumerate(header[4:], start=4):
        key = name.casefold() if name else None
        if key not in optional_columns:
            continue
        if key in positions:
            raise SchemaError("event-duplicate-column: повтор необязательной колонки события")
        positions[key] = index
    for number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if row is None or all(cell is None for cell in row):
            continue
        cells = list(row) + [None] * (4 - len(row))
        channel = as_channel(cells[0]) or None
        extra = tuple(as_text(row[positions[key]]) if key in positions and positions[key] < len(row) else None
                      for key in optional_columns)
        yield number, (channel, as_date(cells[1]), cells[2], as_text(cells[3]), *extra)


def _read_audience(sheet, header):
    """Аудитория и опрос: колонки по имени, в любом порядке; значения проверяет check_data (audience-rows)."""
    positions = {}
    for index, written in enumerate(header):
        key = written.casefold() if written else None
        if key not in AUDIENCE_COLUMNS and key not in AUDIENCE_OPTIONAL_COLUMNS:
            continue
        if key in positions:
            raise SchemaError(f"лист «{AUDIENCE_SHEET}»: повтор колонки '{written}'")
        positions[key] = index
    missing = [name for name in AUDIENCE_COLUMNS if name not in positions]
    if missing:
        raise SchemaError(f"лист «{AUDIENCE_SHEET}»: нет обязательных колонок {missing}")

    def cell(row, name):
        index = positions.get(name)
        return row[index] if index is not None and index < len(row) else None

    for number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if row is None or all(cell_value is None or as_text(cell_value) is None for cell_value in row):
            continue
        raw_segment = cell(row, "сегмент")
        segment_text = as_text(raw_segment)
        # Заглушка («н/д», «—») — не «весь канал»: это «Без сегмента», его отклонит audience-rows
        if is_placeholder(raw_segment):
            segment = NO_SEGMENT
        elif segment_text is None or segment_text.casefold() in AUDIENCE_ALL_SEGMENTS:
            segment = None
        else:
            segment = as_segment(segment_text)
        raw_month = cell(row, "месяц")
        yield AudienceRow(
            row=number,
            channel=as_channel(cell(row, "канал")),
            segment=segment,
            month=as_month(raw_month),
            mau=cell(row, "mau"),
            surveyed=cell(row, "получили опрос"),
            triggered=cell(row, "сработал триггер"),
        )


def _firing_positions(header) -> dict[str, int]:
    positions = {}
    for index, written in enumerate(header):
        key = FIRING_COLUMNS.get(written.casefold()) if written else None
        if key is None:
            continue
        if key in positions:
            raise SchemaError(f"лист «{FIRINGS_SHEET}»: повтор колонки '{written}'")
        positions[key] = index
    missing = [name for key, name in FIRING_REQUIRED.items() if key not in positions]
    if missing:
        raise SchemaError(f"лист «{FIRINGS_SHEET}»: нет обязательных колонок {missing}")
    return positions


def _firing_count(value: object) -> int | None:
    written = getattr(value, "text", value)
    return None if isinstance(written, str) and AMBIGUOUS_COUNT.fullmatch(written) else audience_count(value)


def _read_firings(sheet, header) -> tuple[dict[tuple, int], list[str]]:
    """Суммы по (канал, день, роль, триггер, сценарий) и ошибки строк — номер и причина, без значений ячеек."""
    positions = _firing_positions(header)
    source = getattr(sheet, "source", None) or sheet.title
    counters = {index for index, written in enumerate(header) if written and written.casefold() in FIRING_COUNTERS}
    by_os = next((index for index, written in enumerate(header) if written and written.casefold() == "ос"), None)
    dates = functools.lru_cache(maxsize=None)(as_date)
    totals: dict[tuple, int] = {}
    with_os: dict[tuple, bool] = {}
    problems: list[str] = []
    seen: set[tuple] = set()
    for number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if row is None or all(value is None for value in row):
            continue
        row = tuple(row) + (None,) * (len(header) - len(row))
        channel = as_channel(row[positions["channel"]])
        day, role = dates(row[positions["date"]]), as_role(row[positions["role"]])
        trigger = as_text(row[positions["trigger"]])
        scenario = as_text(row[positions["scenario"]]) if "scenario" in positions else None
        count = _firing_count(row[positions["count"]])
        key = (channel, day, role, trigger, scenario)
        cut = tuple(value for index, value in enumerate(row) if index not in counters)
        split = by_os is not None and as_text(row[by_os]) is not None
        reason = ("не указан канал срабатываний" if not channel
                  else "нечитаемая дата срабатываний" if day is None
                  else "пустая роль срабатываний" if not role
                  # Триггер хранилища бывает пустым: вес всё равно известен по сценарию
                  else "пустой триггер и сценарий срабатываний" if not trigger and not scenario
                  else "число срабатываний не целое" if count is None
                  else "повтор строки срабатываний" if cut in seen
                  else "смешаны срабатывания с ОС и без" if with_os.setdefault(key, split) != split
                  else None)
        if reason:
            problems.append(f"{source}:{number}: {reason}")
            continue
        seen.add(cut)
        totals[key] = totals.get(key, 0) + count
    return totals, problems


def _join_firings(parts: list[tuple[int, dict[tuple, int], list[str]]]) -> tuple[list[FiringRow], list[str], list[int]]:
    """Новая часть заменяет дни своих каналов в прежних: повторная выгрузка месяца не удваивает веса."""
    joined: dict[tuple, tuple[int, int]] = {}
    for position, totals, _ in parts:
        fresh = {key[:2] for key in totals}
        joined = {key: value for key, value in joined.items() if key[:2] not in fresh}
        joined.update((key, (position, count)) for key, count in totals.items())
    used = {position for position, _ in joined.values()} | {position for position, _, _ in parts[-1:]}
    return ([FiringRow(*key, count) for key, (_, count) in joined.items()],
            # Часть заменена целиком — её ошибки на веса уже не влияют
            [problem for position, totals, problems in parts if position in used or not totals for problem in problems],
            [position for position, _, _ in parts if position not in used])


def _read_features(sheet, header):
    """Вехи раскатки фич: колонки по имени без учёта регистра, в любом порядке; значения проверяет feature-rows."""
    positions = {}
    for index, written in enumerate(header):
        key = written.casefold() if written else None
        if key not in FEATURE_COLUMNS and key not in FEATURE_OPTIONAL_COLUMNS:
            continue
        if key in positions:
            raise SchemaError(f"лист «{FEATURES_SHEET}»: повтор колонки '{written}'")
        positions[key] = index
    missing = [name for name in FEATURE_COLUMNS if name not in positions]
    if missing:
        raise SchemaError(f"лист «{FEATURES_SHEET}»: нет обязательных колонок {missing}")

    def cell(row, name):
        index = positions.get(name)
        return row[index] if index is not None and index < len(row) else None

    for number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if row is None or all(cell_value is None or as_text(cell_value) is None for cell_value in row):
            continue
        yield FeatureRow(
            row=number,
            name=as_text(cell(row, "feature_name")),
            version=cell(row, "version"),
            milestones=tuple(cell(row, name) for name in FEATURE_MILESTONES),
            planned_all=cell(row, "planned_active_all"),
            not_planned_all=cell(row, "not_planned_for_all"),
            status=as_text(cell(row, "status")),
            platform=as_text(cell(row, "platform")),
            team=as_text(cell(row, "team")),
            area=as_text(cell(row, "functional_area")),
            description=as_text(cell(row, "description")),
        )


def _read_incidents(sheet, header):
    """Аварии J-22: новые интервалы по именам, прежняя дата совместима."""
    known = set(INCIDENT_COLUMNS + INCIDENT_INTERVAL_COLUMNS + INCIDENT_OPTIONAL_COLUMNS)
    positions = {}
    for index, written in enumerate(header):
        key = written.casefold() if written else None
        key = "дата конца" if key == "дата завершения" else INCIDENT_ALIASES.get(key, key)
        if key not in known:
            continue
        if key in positions:
            raise SchemaError("incidents:1: event-duplicate-column")
        positions[key] = index
    interval = bool({"дата начала", "дата конца"}.intersection(positions))
    required = INCIDENT_INTERVAL_COLUMNS if interval else INCIDENT_COLUMNS
    if set(required) - positions.keys():
        raise SchemaError("incidents:1: event-missing-column")
    if interval and "дата" in positions:
        raise SchemaError("incidents:1: event-conflicting-date-columns")
    for number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if row is None or all(cell is None for cell in row):
            continue
        cells = {key: row[index] if index < len(row) else None for key, index in positions.items()}
        if HIDDEN_INCIDENT_CHANNEL.match(as_text(cells["канал"]) or ""):
            continue
        start = as_datetime(cells.get("дата начала")) if interval else None
        end = as_datetime(cells.get("дата конца")) if interval else None
        yield IncidentRow(
            row=number, channel=as_channel(cells["канал"]) or None,
            date=start.date() if start else (None if interval else as_date(cells["дата"])),
            effect=cells["эффект"], description=as_text(cells["описание"]),
            product=as_text(cells.get("продукт")), started_at=start, ended_at=end,
        )
