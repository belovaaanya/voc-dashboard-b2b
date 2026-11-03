"""Схема выгрузки VOC: имена листов и колонок, чтение xlsx.

Один источник имён для генератора, проверки и конвертера: разъехавшиеся
константы в трёх скриптах проявились бы уже в браузере.
"""

from __future__ import annotations

from dataclasses import dataclass, field, fields, replace
from datetime import date, datetime
from pathlib import Path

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
# Дополненная выгрузка сохраняет исходные поля рядом с обработанными.
# Источник этих четырёх полей определён контрактом, без fallback по значениям.
PREFERRED_RATING_COLUMNS = {
    name: RATING_ALIASES[name]
    for name in ("CLIENT_COMMENT", "OSLK_EXPERTISE_NAME", "problem", ROLE_COLUMN)
}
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
CHANNEL_ALIASES = {
    "ЮЛ: Мобильное приложение (АБМ)": "АБМ", "ЮЛ: Интернет-банк": "НИБ",
}
# Подписи ролей — с прописной, как все подписи из справочников (J-43)
ROLE_ALIASES = {
    "БУХГАЛТЕР": "Бухгалтер", "ACCOUNTANT": "Бухгалтер",
    "LPR": "Альфа-Босс", "ALFA_BOSS": "Альфа-Босс", "АЛЬФА-БОСС": "Альфа-Босс",
    "ENTREPRENEUR": "Предприниматель", "ПРЕДПРИНИМАТЕЛЬ": "Предприниматель",
}

# Платформа мобильного приложения: заполнена только у канала АБМ.
DEVICE_OS = ["and", "ios"]

DICTIONARY_SHEET_PREFIX = "Справочник "
DICTIONARY_COLUMNS = ["триггер", "КП", "продукт"]

PLAN_SHEET = "plan"
PLAN_COLUMNS = ["канал", "сегмент", "период с", "период по", "min", "max"]

LABELS_SHEET = "labels"
LABELS_COLUMNS = ["измерение", "код", "подпись"]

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

OPERATION_SEPARATOR = ";"

SEGMENTS = ["ММБ", "СБ", "СКБ", "КИБ"]
MARKS = [1, 2, 3, 4, 5]


class SchemaError(Exception):
    """Выгрузка не соответствует docs/data-model.md §3."""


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
    category: str | None = None
    device_os: str | None = None
    app_version: str | None = None
    role: str | None = None
    dko_category: str | None = None
    # Несколько строк разметки одного факта.
    annotations: tuple[tuple[str | None, str | None, str | None], ...] = ()

    @property
    def has_feedback(self) -> bool:
        """ОС есть по тексту клиента или содержательной экспертизе, независимо от оценки."""
        if self.client_comment and self.client_comment.strip():
            return True
        expertise = " ".join((self.oslk_expertise_name or "").casefold().split())
        return bool(expertise) and "выявить причину снижения не удалось" not in expertise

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

    @property
    def channels(self) -> list[str]:
        seen: list[str] = []
        for rating in self.ratings:
            if rating.channel not in seen:
                seen.append(rating.channel)
        return seen


def split_operations(value: object) -> list[str]:
    """Многозначный OPERATION_NAME → список триггеров (data-model §5.2)."""
    if value is None:
        return []
    result: list[str] = []
    for part in str(value).split(OPERATION_SEPARATOR):
        trigger = part.strip()
        if trigger and trigger not in result:
            result.append(trigger)
    return result


def as_text(value: object) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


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


def as_channel(value: object) -> str:
    text = as_text(value) or ""
    return CHANNEL_ALIASES.get(text, text)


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


def as_role(value: object) -> str | None:
    text = as_text(value)
    return ROLE_ALIASES.get(text.upper(), text) if text else None


def as_device_os(value: object) -> str | None:
    text = as_text(value)
    return {"android": "and", "ios": "ios"}.get(text.casefold(), text) if text else None


def _is_number(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def rollout_users(value: object) -> int | None:
    """Число пользователей раскатки — целое больше нуля, иначе None."""
    if not _is_number(value) or value <= 0 or (isinstance(value, float) and not value.is_integer()):
        return None
    return int(value)


def incident_effect(value: object) -> float | None:
    """Эффект аварии как доля: `0…1` — уже доля, `>1…100` — проценты; иначе None."""
    if not _is_number(value) or not 0 <= value <= 100:
        return None
    return float(value) if value <= 1 else value / 100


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


def load(path: str | Path, *, local=False) -> Extract:
    from openpyxl import load_workbook

    workbook = load_workbook(path, read_only=True, data_only=True)
    try:
        return read_extract(workbook, local=local)
    finally:
        workbook.close()


def read_extract(workbook, *, local=False) -> Extract:
    """Книга — всё, у чего есть `worksheets` с `title` и `iter_rows` как у openpyxl (xlsx или CSV по листам)."""
    ratings: list[Rating] = []
    dictionaries: dict[str, dict[str, tuple[str, str]]] = {}
    plan: list[PlanRow] = []
    labels: list[LabelRow] = []
    insights: list[InsightRow] = []
    events = {ROLLOUTS_SHEET: [], INCIDENTS_SHEET: []}

    _read_workbook(workbook, ratings, dictionaries, plan, labels, insights, events)
    if not ratings:
        raise SchemaError("в выгрузке нет ни одного листа оценок")
    extract = Extract(ratings, dictionaries, plan, labels, insights,
                      rollouts=events[ROLLOUTS_SHEET], incidents=events[INCIDENTS_SHEET])
    return prepare_import(extract, local=local)


def prepare_local(extract: Extract) -> Extract:
    return prepare_import(extract, local=True)


def prepare_import(extract: Extract, *, local=False) -> Extract:
    """Один VOC_CCODE — один факт; разные метки сохраняются без выбора версии.

    Числа, идентичность факта и тексты обязаны совпадать. Конфликт этих полей
    нельзя разрешить порядком строк; исходную книгу функция не изменяет.
    """
    groups: dict[str, list[Rating]] = {}
    for rating in extract.ratings:
        if not local or rating.mark is not None:
            groups.setdefault(rating.voc_ccode, []).append(rating)
    if local and not groups:
        raise SchemaError("no-filled-ratings: в выгрузке нет заполненных оценок")
    compare = [item.name for item in fields(Rating)
               if item.name not in {"row", "domain", "problem_type", "problem", "annotations", "answer_date"}]
    ratings = []
    notices = list(extract.import_warnings)
    for rows in groups.values():
        first = rows[0]
        if any(type(row.mark) is not type(first.mark)
               or any(getattr(row, name) != getattr(first, name) for name in compare) for row in rows[1:]):
            raise SchemaError("duplicate-fact-conflict: повтор VOC_CCODE содержит разные факты или тексты")
        annotations = tuple(dict.fromkeys(
            annotation for row in rows
            for annotation in (row.annotations or ((row.domain, row.problem_type, row.problem),))
            if any(annotation)
        ))
        if len(rows) > 1 and "import-deduplicated" not in notices:
            notices.append("import-deduplicated")
        if len(annotations) > 1 and "import-multiple-annotations" not in notices:
            notices.append("import-multiple-annotations")
        # Скаляры совместимы со старым JSON; расчёты читают все annotations.
        primary = annotations[0] if annotations else (None, None, None)
        ratings.append(replace(first, domain=primary[0], problem_type=primary[1], problem=primary[2], annotations=annotations))
    channels = {rating.channel for rating in ratings}
    plan = [row for row in extract.plan if not local or row.channel in channels]
    if len(plan) != len(extract.plan):
        notices.append("import-unused-plan")
    return Extract(ratings, extract.dictionaries, plan, extract.labels, extract.insights, notices,
                   extract.rollouts, extract.incidents)


def _read_workbook(workbook, ratings, dictionaries, plan, labels, insights, events):
    for sheet in workbook.worksheets:
        header = _header(sheet)
        name = sheet.title
        if name == PLAN_SHEET:
            _require_header(name, header, PLAN_COLUMNS)
            plan.extend(_read_plan(sheet))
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
        elif name.startswith(DICTIONARY_SHEET_PREFIX):
            _require_header(name, header, DICTIONARY_COLUMNS)
            channel = name[len(DICTIONARY_SHEET_PREFIX):].strip()
            dictionaries[channel] = _read_dictionary(sheet)
        else:
            ratings.extend(_read_ratings(sheet, _rating_positions(name, header)))


def _require_header(sheet_name: str, header: list[str | None], expected: list[str]) -> None:
    if header[: len(expected)] != expected:
        raise SchemaError(
            f"лист «{sheet_name}»: колонки {header[: len(expected)]}, ожидались {expected}"
        )


def _rating_positions(sheet_name, header) -> dict[str, int]:
    candidates = {}
    for index, written in enumerate(header):
        canonical = COLUMN_NAMES.get(written.casefold()) if written else None
        if canonical is None and sheet_name == "НИБ" and written:
            canonical = NIB_COLUMN_NAMES.get(written.casefold())
        if canonical is None:
            continue
        candidates.setdefault(canonical, []).append(index)
    positions = {}
    for canonical, indices in candidates.items():
        if len(indices) == 1:
            positions[canonical] = indices[0]
            continue
        preferred = PREFERRED_RATING_COLUMNS.get(canonical)
        names = {header[index].casefold() for index in indices}
        nib_pair = NIB_RATING_PAIRS.get(canonical) if sheet_name == "НИБ" else None
        if len(indices) == 2 and nib_pair and names == set(nib_pair):
            positions[canonical] = next(index for index in indices if header[index].casefold() == nib_pair[1])
            continue
        if len(indices) == 2 and preferred and names == {canonical.casefold(), preferred.casefold()}:
            positions[canonical] = next(index for index in indices if header[index].casefold() == preferred.casefold())
            continue
        raise SchemaError(f"лист «{sheet_name}»: повтор колонки {canonical!r} ({header[indices[-1]]!r})")
    required = set(CORE_RATING_COLUMNS)
    if set(DETAIL_COLUMNS).intersection(positions):
        required.update(DETAIL_COLUMNS)
    missing = required - positions.keys()
    if missing:
        raise SchemaError(f"лист «{sheet_name}»: нет обязательных колонок {sorted(missing)}")
    return positions


def _dko_category(cells):
    raw = as_text(cells.get("oslk_negative_category"))
    if raw and " ".join(raw.split()).casefold() == "нет категории":
        return as_text(cells.get("oslk_categorygroup"))
    return as_text(cells.get("categoryname_main_name"))


def _read_ratings(sheet, positions):
    for number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if row is None or all(cell is None for cell in row):
            continue
        cells = {name: row[index] if index < len(row) else None for name, index in positions.items()}
        yield Rating(
            sheet=sheet.title,
            row=number,
            voc_ccode=as_text(cells["VOC_CCODE"]) or "",
            appeal_date=as_date(cells["APPEAL_DATE"]),
            answer_date=as_date(cells["ANSWER_DATE"]),
            channel="НИБ" if sheet.title == "НИБ" else as_channel(cells["CHANNEL_NAME"]),
            segment=as_text(cells["CLIENTSEGMENT_CCODE"]) or "",
            operation_name=as_text(cells["OPERATION_NAME"]) or "",
            mark=None if as_text(cells["MARK1_VALUE"]) is None else cells["MARK1_VALUE"],
            client_comment=as_text(cells["CLIENT_COMMENT"]),
            oslk_expertise_name=as_text(cells["OSLK_EXPERTISE_NAME"]),
            domain=as_text(cells["domain"]),
            problem_type=as_text(cells["problem_type"]),
            problem=as_text(cells["problem"]),
            category_group=as_text(cells.get("categorygroup_main_name")),
            category=as_text(cells.get("categoryname_main_name")),
            device_os=as_device_os(cells.get("device_os")),
            app_version=as_text(cells.get("app_os_version")),
            role=as_role(cells.get(ROLE_COLUMN)),
            dko_category=_dko_category(cells),
        )


def _read_dictionary(sheet) -> dict[str, tuple[str, str]]:
    mapping: dict[str, tuple[str, str]] = {}
    for row in sheet.iter_rows(min_row=2, values_only=True):
        cells = list(row or ()) + [None] * (len(DICTIONARY_COLUMNS) - len(row or ()))
        trigger = as_text(cells[0])
        if trigger is None:
            continue
        mapping[trigger] = (as_text(cells[1]) or "", as_text(cells[2]) or "")
    return mapping


def _read_plan(sheet):
    for number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if row is None or all(cell is None for cell in row):
            continue
        cells = list(row) + [None] * (len(PLAN_COLUMNS) - len(row))
        yield PlanRow(
            row=number,
            channel=as_channel(cells[0]),
            segment=as_text(cells[1]),
            period_from=as_date(cells[2]),
            period_to=as_date(cells[3]),
            minimum=cells[4],
            maximum=cells[5],
        )


def _read_labels(sheet):
    for number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if row is None or all(cell is None for cell in row):
            continue
        cells = list(row) + [None] * (len(LABELS_COLUMNS) - len(row))
        written = as_text(cells[0]) or ""
        dimension = LABEL_DIMENSIONS.get(written.strip().lower())
        if dimension is None:
            known = ", ".join(sorted(LABEL_DIMENSIONS))
            raise SchemaError(
                f"лист {LABELS_SHEET!r}, строка {number}: неизвестное измерение "
                f"{written!r}. Известные: {known}. Опечатка здесь молча лишила бы "
                f"интерфейс подписей, поэтому разбор остановлен (D-39)"
            )
        yield LabelRow(
            row=number,
            dimension=dimension,
            code=as_text(cells[1]) or "",
            label=as_text(cells[2]),
        )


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
            item=as_text(cells[4]) or "",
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


def _read_incidents(sheet, header):
    """Аварии J-22: новые интервалы по именам, прежняя дата совместима."""
    known = set(INCIDENT_COLUMNS + INCIDENT_INTERVAL_COLUMNS + INCIDENT_OPTIONAL_COLUMNS)
    positions = {}
    for index, written in enumerate(header):
        key = written.casefold() if written else None
        key = "дата конца" if key == "дата завершения" else key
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
        start = as_datetime(cells.get("дата начала")) if interval else None
        end = as_datetime(cells.get("дата конца")) if interval else None
        yield IncidentRow(
            row=number, channel=as_channel(cells["канал"]) or None,
            date=start.date() if start else (None if interval else as_date(cells["дата"])),
            effect=cells["эффект"], description=as_text(cells["описание"]),
            product=as_text(cells.get("продукт")), started_at=start, ended_at=end,
        )
