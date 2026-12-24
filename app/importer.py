"""Хранилище листов приложения и пересборка дашборда из CSV.

Каталог данных приложения:

- `sheets/index.json` — листы и фрагменты в порядке загрузки: имя, файл, время обновления;
- `sheets/*.csv` — файлы как пришли, под служебными именами;
- `plan_history.json` — прежние плановые даты «на всех» фич из `rollouts_data`: выгрузка хранит только текущую;
- `data/` — JSON сайта, тот же контракт, что у `tools/xlsx_to_json.py`.

Служебный лист с тем же именем заменяется, лист оценок дополняется фрагментом:
при совпадении `VOC_CCODE` верна новая загрузка. Остальные листы остаются. Новый набор
сначала проходит те же проверки, что `start.sh` (профиль `--local`), и только
потом попадает в `data/` и индекс: сломанный файл не портит прежний дашборд.
Сломанный лист отклоняется один, исправные из той же загрузки принимаются.
"""

from __future__ import annotations

import csv
import json
import re
import os
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path

from check_data import extract_checks, import_warnings
from csv_workbook import FRAGMENT_SEPARATOR, CsvSheet, CsvWorkbook, file_stem, fragment_label, sheet_name
from voc_schema import (
    AUDIENCE_SHEET, CHANNEL_ALIASES, DICTIONARY_SHEET, DICTIONARY_SHEET_PREFIX, FEATURES_SHEET, FIRINGS_SHEET, INCIDENTS_SHEET, INSIGHTS_SHEET,
    LABELS_SHEET, PLAN_SHEET, PIN_FIELDS, ROLLOUTS_SHEET, VOC21_SUFFIX,
    SchemaError, as_channel, has_fragments, is_firings_export, is_rating_sheet, is_voc21_sheet, read_extract, read_service_sheets,
    sheet_channel, read_voc21_sheets,
)
from import_messages import (
    NO_PINS, NOT_CSV, PRUNE_STALE, READ_ENCODING, READ_TABLE, REPLACE_ONE, REPLACE_FIRINGS, REPLACE_OTHER, REPLACE_UNKNOWN, SAME_SHEET, SWALLOWED_RATINGS, SWALLOWED_SERVICE, check_messages, schema_message, unmapped_messages,
)
from xlsx_to_json import (PINS_ROLE, ConversionError, add_pins, build_pins, find_unmapped, read_manifest, reject_unrepresentable, remember_plans,
                          write_data)

SOURCE_NAME = "CSV по листам"
# Лист оценок канала с меткой через тире, двоеточие, пробел (J-126) или одно подчёркивание (J-127) вместо `__`
PART_NAME = re.compile(rf"^({'|'.join(sorted(set(CHANNEL_ALIASES.values())))})\s*(?:[—–:_-]\s*|\s+)(\S.*)$")
# Выгрузка VOC 2.1 с версией не через один пробел: «АБМ__2.1» встала бы частью обычных оценок. «2.1.2026» — дата, не версия
_CHANNEL = rf"^({'|'.join(sorted(set(CHANNEL_ALIASES.values())))})"
VOC21_NAME = re.compile(rf"{_CHANNEL}[\s—–:_-]*\(?(?:VOC|v)?[\s_-]*2[.,]1\)?(?![.,]?\d)(?!\s*[-—–]\s*\d+[.,]\d)[\s—–:_-]*(.*)$", re.I)
# После «__» стоит метка части, и «2.1 ноября» в ней — дата; версия — только вся метка или с приставкой VOC
VOC21_LABEL = re.compile(rf"{_CHANNEL}__(?:\(?2[.,]1\)?(?:__(.*))?|\(?(?:VOC|v)[\s_-]*2[.,]1\)?(?![.,]?\d)[\s—–:_-]*(.*))$", re.I)
# Без сверки канала: ей нужен справочник, а он может прийти позже
ROW_CHECKS = {"required-fields", "mark-range", "emotion-class"}
INDEX = "index.json"
PLAN_HISTORY = "plan_history.json"
# Служебные листы схема узнаёт по точному имени; иначе лист читается как лист оценок.
SERVICE_SHEETS = (PLAN_SHEET, LABELS_SHEET, INSIGHTS_SHEET, ROLLOUTS_SHEET, INCIDENTS_SHEET, AUDIENCE_SHEET, FEATURES_SHEET,
                  FIRINGS_SHEET, DICTIONARY_SHEET)

# Подсказки предупреждений — тот же тон, что SAFE_HINTS: без значений ячеек.
WARNING_HINTS = {
    "import-fragments-overlap": "Часть оценок уже была загружена — оставлена более новая версия.",
    "import-deduplicated": "Одинаковые строки с оценками посчитаны один раз.",
    "import-conflicts-resolved": "У части оценок строки различались: сегмент или текст. Для каждой взята одна версия.",
    "import-multiple-annotations": "У некоторых оценок несколько проблем — учтены все.",
    "import-unused-plan": "План для каналов без оценок пропущен.",
    "import-extra-segment": "Есть незнакомые сегменты — показаны как есть.",
    "import-extra-os": "Есть необычные значения операционной системы — показаны как есть.",
    "import-pins-differ": "У части оценок U-pin или X-pin в разных строках различаются — взят первый.",
    "import-emotion-invalid": "В разметке эмоций есть накал вне 0–3 или непонятный флаг — эти значения не учитываются.",
    "import-incident-invalid-effect": "У части аварий доля затронутых отрицательная — на экране она отмечена как некорректная в источнике.",
    "import-firings-channel": "В счётчике срабатываний есть канал без оценок — его строки не учитываются.",
    "import-unmapped": "Часть операций не нашлась в справочнике — они в группе «Без сопоставления». Чтобы их разнести, дополните справочник.",
}


class ImportFailed(Exception):
    """Набор листов не собирается; `errors` — коды и подсказки для окна загрузки."""

    def __init__(self, errors: list[dict]):
        super().__init__(", ".join(error["code"] for error in errors))
        self.errors = errors


def _error(code: str, hint: str) -> dict:
    return {"code": code, "hint": hint}


def _file_name(entry: dict) -> str:
    if entry.get("source"):
        return entry["source"]
    return f"{entry['name']}{FRAGMENT_SEPARATOR}{entry['label']}.csv" if entry.get("label") else f"{entry['name']}.csv"


def _swallowed_warning(entry: dict, row: int) -> dict:
    fix = SWALLOWED_RATINGS if is_rating_sheet(entry["name"]) else SWALLOWED_SERVICE
    return _error("import-swallowed-rows", fix.format(file=file_stem(_file_name(entry)), row=row))


# Колонка канала выгрузки: прежнее имя, нового НИБ и поле обработанной (voc_schema, `J-30`)
CHANNEL_COLUMNS = {"channel_name", "channelname"}


def _rename(name: str, expected: str, why: str = "") -> dict:
    return _error("sheet-name", f"Файл «{name}»: переименуйте в «{expected}» и загрузите снова{why}.")


# J-126: почему часть листа переименовывается — иначе правка имени выглядит произвольной
PART_WHY = " — часть листа канала называется через два подчёркивания"
VOC21_WHY = " — так называется выгрузка для VOC 2.1"



def _groups(staged: list[dict]) -> list[list[dict]]:
    """Принимаются вместе: части одного листа и лист со своим справочником из той же загрузки.
    Оценки идут первыми, за ними оценки VOC 2.1: остальные листы проверяются уже на них."""
    groups: dict[str, list[dict]] = {}
    ratings = {entry["name"] for entry in staged if is_rating_sheet(entry["name"])}
    for entry in staged:
        channel = entry["name"].removeprefix(DICTIONARY_SHEET_PREFIX).strip()
        groups.setdefault(channel if channel in ratings else entry["name"], []).append(entry)
    return sorted(groups.values(), key=lambda group: (not any(is_rating_sheet(entry["name"]) for entry in group), not _has_ratings(group)))


def _missing(extract, entries: list[dict], staged: set[str]) -> list[dict]:
    """Для окна: по листу — сколько прежних оценок в датах новых частей в них нет; убирает их только подтверждение."""
    # Часть, целиком заменённая соседней из той же загрузки, выпадает из индекса: убирать по ней нечего.
    fresh = [position for position, entry in enumerate(entries) if entry["file"] in staged and position not in extract.dropped_fragments]
    sheets: dict[str, dict] = {}
    for position in fresh:
        sheet = sheets.setdefault(entries[position]["name"], {"files": [], "dates": [], "codes": set()})
        sheet["files"].append(entries[position]["file"])
        if found := extract.missing_from_fragments.get(position):
            codes = {(index, code) for index, codes in found["codes"].items() if index not in fresh for code in codes}
            sheet["dates"] += [found["from"], found["to"]] if codes else []
            sheet["codes"] |= codes
    return [{"sheet": name, "files": sheet["files"], "from": min(sheet["dates"]).isoformat(), "to": max(sheet["dates"]).isoformat(),
             "count": len(sheet["codes"])} for name, sheet in sheets.items() if sheet["codes"]]


def _is_dictionary(name: str) -> bool:
    return name == DICTIONARY_SHEET or name.startswith(DICTIONARY_SHEET_PREFIX)


def _has_ratings(entries: list[dict]) -> bool:
    """Оценки VOC 1.0: без них дашборд не собирается, и выгрузка VOC 2.1 ждёт их, как служебный лист."""
    return any(is_rating_sheet(entry["name"]) and not is_voc21_sheet(entry["name"]) for entry in entries)


def _explain(group: list[dict], errors: list[dict], refused: list[str] = ()) -> list[dict]:
    """Подсказки проверок не называют лист, а отказов теперь может быть несколько.
    Служебный лист мог не пройти только из-за строк канала, чей лист уже отклонён: сам файл тогда исправен."""
    name = next((entry["name"] for entry in group if is_rating_sheet(entry["name"])), group[0]["name"])
    tail = ""
    if refused and not _has_ratings(group):
        sheets = ", ".join(f"«{sheet}»" for sheet in dict.fromkeys(refused))
        tail = f" Возможно, дело в отклонённом файле {sheets}: загрузите их вместе."
    return [{**error, "hint": _named(name, error["hint"]) + tail} for error in errors]


def _named(name: str, hint: str) -> str:
    return hint if "файл" in hint.casefold() and "«" in hint else f"Файл «{name}»: {hint}"


def _write_json(path: Path, payload: object) -> None:
    temporary = path.with_name(f"{path.name}.tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(temporary, path)


def _now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


class SheetStore:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.sheets_dir = self.root / "sheets"
        self.data_dir = self.root / "data"
        self.sheets_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        # Файлы идущих загрузок: соседняя загрузка, завершившись раньше, не должна их удалить.
        self._pending: set[str] = set()
        # История плана из последней сборки: пишется вместе с индексом, чтобы отклонённая загрузка её не дописала
        self._unsaved_plans: dict | None = None
        # Принятые раньше файлы, где кавычка склеила строки: имя файла в хранилище → номер строки
        self._swallowed: dict[str, int] = {}

    # ── индекс ─────────────────────────────────────────────────────────

    def sheets(self) -> list[dict]:
        try:
            entries = json.loads((self.sheets_dir / INDEX).read_text(encoding="utf-8"))
        except FileNotFoundError:
            return []
        return [entry for entry in entries if (self.sheets_dir / entry["file"]).is_file()]

    def describe(self) -> dict:
        """Одна строка на лист: фрагменты оценок убираются только вместе."""
        sheets: dict[str, dict] = {}
        for entry in self.sheets():
            # `rating` — лист оценок канала: его данные можно заменить одним файлом (J-?)
            sheet = sheets.setdefault(entry["name"], {"name": entry["name"], "updated_at": entry["updated_at"], "fragments": 0,
                                                      "rating": is_rating_sheet(entry["name"])})
            sheet["updated_at"] = max(sheet["updated_at"], entry["updated_at"])
            sheet["fragments"] += 1
        return {"sheets": list(sheets.values())}

    def _write_index(self, entries: list[dict]) -> None:
        _write_json(self.sheets_dir / INDEX, entries)
        if self._unsaved_plans is not None:
            _write_json(self.root / PLAN_HISTORY, self._unsaved_plans)
            self._unsaved_plans = None

    def _plan_history(self) -> dict:
        try:
            history = json.loads((self.root / PLAN_HISTORY).read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return {}
        return history if isinstance(history, dict) else {}

    def _drop_unused(self, entries: list[dict]) -> None:
        keep = {entry["file"] for entry in entries} | {INDEX} | self._pending
        for path in self.sheets_dir.iterdir():
            if path.name not in keep and path.suffix == ".csv":
                path.unlink(missing_ok=True)

    # ── загрузка ───────────────────────────────────────────────────────

    @staticmethod
    def check_names(names: list[str]) -> None:
        """До чтения тела запроса: отказ на втором файле не должен оборвать соединение посреди загрузки."""
        titles = [sheet_name(name) for name in names]
        if not names or any(not name.casefold().endswith(".csv") or not title for name, title in zip(names, titles)):
            raise ImportFailed([_error("not-csv", NOT_CSV)])
        # Служебный лист только один; части остальных листов до чтения файла различимы лишь полным именем.
        keys = [file_stem(name) if has_fragments(title) else title for name, title in zip(names, titles)]
        if len(set(keys)) != len(keys):
            raise ImportFailed([_error("duplicate-sheet", SAME_SHEET)])

    @staticmethod
    def expected_voc21(entry: dict) -> str | None:
        """Имя файла выгрузки VOC 2.1, если версия записана иначе: «АБМ__2.1.csv», «НИБ_2.1 ноябрь.csv»."""
        if is_voc21_sheet(entry["name"]) and sheet_channel(entry["name"]) in CHANNEL_ALIASES.values():
            return None
        title = FRAGMENT_SEPARATOR.join(filter(None, (entry["name"], entry.get("label"))))
        named = (VOC21_LABEL if re.match(rf"{_CHANNEL}__", title, re.I) else VOC21_NAME).match(title)
        if not named:
            return None
        part = next(filter(None, named.groups()[1:]), "").strip()
        return f"{named.group(1).upper()}{VOC21_SUFFIX}{FRAGMENT_SEPARATOR + part if part else ''}.csv"

    @staticmethod
    def expected_name(title: str) -> str | None:
        """Правильное имя служебного листа, если `title` отличается от него только регистром.

        J-126: «НИБ — переразметка.csv» — часть листа канала, названная через тире или пробел: без `__`
        она читалась бы отдельным листом с каналом из колонки выгрузки, и ошибка говорила бы про канал и
        справочник, а не про имя файла. Подсказка — то же имя с разделителем частей.
        """
        part = None if is_voc21_sheet(title) else PART_NAME.match(title)
        if part:
            return f"{part.group(1)}{FRAGMENT_SEPARATOR}{part.group(2).strip()}"
        for service in SERVICE_SHEETS:
            if title != service and title.casefold() == service.casefold():
                return service
        prefix = DICTIONARY_SHEET_PREFIX
        if title.casefold().startswith(prefix.casefold()) and not title.startswith(prefix):
            return prefix + title[len(prefix):]
        return None

    def stage(self, name: str, chunks) -> dict:
        """Пишет пришедший файл под служебным именем; в индекс он попадёт только после сборки."""
        self.check_names([name])
        file = f"{uuid.uuid4().hex}.csv"
        with self._lock:
            self._pending.add(file)
        try:
            with (self.sheets_dir / file).open("wb") as target:
                for chunk in chunks:
                    target.write(chunk)
        except BaseException:
            self.discard([{"file": file}])
            raise
        title, label = sheet_name(name), fragment_label(name)
        if title != FIRINGS_SHEET and self._is_firings_export(file):
            # Имя файла хранилища — метка части: иначе он читался бы листом оценок
            title, label = FIRINGS_SHEET, file_stem(name)
        return {"name": title, "label": label, "file": file, "updated_at": _now(), "source": name}

    def _is_firings_export(self, file: str) -> bool:
        try:
            return is_firings_export(next(CsvSheet("", self.sheets_dir / file).iter_rows(max_row=1), ()))
        except (UnicodeDecodeError, csv.Error, ValueError, OSError, SchemaError):
            return False  # нечитаемый файл — отказ даст сборка, с её подсказкой

    def discard(self, staged: list[dict]) -> None:
        for entry in staged:
            (self.sheets_dir / entry["file"]).unlink(missing_ok=True)
        self._release(staged)

    def _release(self, staged: list[dict]) -> None:
        with self._lock:
            self._pending.difference_update(entry["file"] for entry in staged)

    def import_sheets(self, staged: list[dict], *, versioned=False) -> dict:
        """Принимает исправные листы; `rejected` и `rejected_files` — отклонённые, по ним данные прежние.

        Ни один лист не принят — `ImportFailed`, как и раньше: дашборд и индекс не меняются.
        `versioned` — источник с версиями файлов (Confluence): см. `_merged`.
        """
        try:
            self.check_names([_file_name(entry) for entry in staged])
            parts = {(entry["name"], entry["label"] if has_fragments(entry["name"]) else "") for entry in staged}
            if len(parts) != len(staged):
                raise ImportFailed([_error("duplicate-sheet", SAME_SHEET)])
        except ImportFailed:
            self.discard(staged)
            raise
        with self._lock:
            try:
                entries, extract, errors, files = self._settle(staged, versioned)
                missing = [] if extract is None else _missing(extract, entries, {entry["file"] for entry in staged})
                # Служебные листы ждут оценки: собирать пока нечего, прежних данных тоже нет.
                warnings, entries = ([], entries) if extract is None else self._publish(extract, entries)
            except BaseException:
                self._pending.difference_update(entry["file"] for entry in staged)
                for entry in staged:
                    (self.sheets_dir / entry["file"]).unlink(missing_ok=True)
                raise
            self._pending.difference_update(entry["file"] for entry in staged)
            self._write_index(entries)
            self._drop_unused(entries)
        return {**self.describe(), "warnings": warnings, "rejected": errors, "rejected_files": files, "waiting_for_ratings": extract is None,
                "missing": missing}

    def prune_missing(self, files: list[str]) -> dict:
        """Подтверждение в окне: оценки прежних частей в датах фрагментов `files`, которых в них нет, удалены в источнике.

        Коды пересчитываются здесь, а не берутся из запроса, и пишутся в `excluded` прежних частей одной
        пересборкой: исходные файлы не переписываются, а «Заменить» или «Убрать» лист снимают исключения
        вместе с частями. Часть, которой уже нет, пропускается; нечего убрать ни по одной — `prune-stale`.
        """
        with self._lock:
            entries = self.sheets()
            positions = [index for index, entry in enumerate(entries) if entry["file"] in files]
            found_by_position = self._build(entries).missing_from_fragments if positions else {}
            excluded: dict[int, set[str]] = {}
            for position in positions:
                found = found_by_position.get(position)
                for index, codes in (found["codes"].items() if found else ()):
                    if entries[index]["file"] in files:
                        continue  # части одной загрузки друг друга не убирают: свежий хвост прошлого месяца не потерять
                    excluded.setdefault(index, set()).update(codes)
            if not excluded:
                raise ImportFailed([_error("prune-stale", PRUNE_STALE)])
            for index, codes in excluded.items():
                entries[index] = {**entries[index], "excluded": sorted({*entries[index].get("excluded", ()), *codes})}
            warnings, entries = self._rebuild(entries)
            self._write_index(entries)
            self._drop_unused(entries)
        return {**self.describe(), "warnings": warnings, "pruned": sum(len(codes) for codes in excluded.values())}

    def _settle(self, staged: list[dict], versioned: bool) -> tuple[list[dict], object, list[dict], list[str]]:
        """Сначала весь набор: обычно он собирается, и разбор один. Отказ — листы по одному поверх прежних."""
        previous = self.sheets()
        # Оценки VOC 2.1, загруженные раньше обычных, со справочником ещё не сверены: плохие не держат остальные листы
        waiting = [] if _has_ratings(previous) else [entry for entry in previous if is_voc21_sheet(entry["name"])]
        errors, files, valid = [], [], []
        for entry in staged:
            if expected := self.expected_voc21(entry):
                errors.append(_rename(_file_name(entry), expected, VOC21_WHY))
                files.append(_file_name(entry))
            elif expected := self.expected_name(entry["name"]):
                # «PLAN.csv» иначе дал бы «нет обязательных колонок» листа оценок — причина была бы не видна.
                why = PART_WHY if PART_NAME.match(entry["name"]) else ""
                errors.append(_rename(_file_name(entry), _file_name({**entry, "name": expected, "source": None}), why))
                files.append(_file_name(entry))
            else:
                valid.append(entry)
        if not valid:
            raise ImportFailed(errors)
        if not _has_ratings([*previous, *valid]):
            return self._keep_service_sheets(previous, valid, versioned, errors, files)
        groups = _groups(valid)
        merged = self._merged(previous, valid, versioned)
        try:
            return merged, self._build(merged), errors, files
        except ImportFailed as failure:
            whole = failure.errors
        if len(groups) == 1 and not waiting:
            raise ImportFailed(errors + _explain(groups[0], whole))

        # Каждый лист проверен в наборе с принятыми: иначе не проверить связи между листами.
        accepted, extract = [entry for entry in previous if entry not in waiting], None
        # Справочник без своего листа нужен всем листам оценок, поэтому встаёт первым. На пустом наборе
        # его не на чем проверить: его ошибку покажет сборка первого же листа, она называет справочник.
        shared = [entry for group in groups for entry in group if all(_is_dictionary(item["name"]) for item in group)]
        for entry in shared:
            candidate = self._merged(accepted, [entry], versioned)
            if not _has_ratings(previous):
                accepted = candidate
                continue
            try:
                accepted, extract = candidate, self._build(candidate)
            except ImportFailed as failure:
                errors.extend(_explain([entry], failure.errors))
                files.append(_file_name(entry))
        refused: list[str] = []
        ordinary = [group for group in groups if _has_ratings(group)]
        waiting_groups = _groups(waiting)
        for group in [*ordinary, *waiting_groups, *(group for group in groups if group not in ordinary)]:
            if all(_is_dictionary(entry["name"]) for entry in group):
                continue
            names = [_file_name(entry) for entry in group]
            # Без оценок служебный лист не проверить: ошибка «нет оценок» не про него.
            if not _has_ratings([*accepted, *group]):
                files.extend(names)
                continue
            candidate = [*accepted, *group] if group in waiting_groups else self._merged(accepted, group, versioned)
            try:
                accepted, extract = candidate, self._build(candidate)
            except ImportFailed as failure:
                errors.extend(_explain(group, failure.errors, refused))
                files.extend(names)
                refused.extend(entry["name"] for entry in group if is_rating_sheet(entry["name"]))
        errors = list({error["hint"]: error for error in errors}.values())
        if extract is None:
            raise ImportFailed(errors or whole)
        return accepted, extract, errors, files

    def _keep_service_sheets(self, previous, valid, versioned, errors, files):
        """Справочник можно загрузить раньше оценок. Формат проверяется сразу, связи с оценками — при их загрузке."""
        kept = []
        for entry in valid:
            try:
                self._check_waiting(entry)
                kept.append(entry)
            except ImportFailed as failure:
                errors.extend(_explain([entry], failure.errors))
                files.append(_file_name(entry))
        if not kept:
            raise ImportFailed(errors)
        return self._merged(previous, kept, versioned), None, errors, files

    def _check_waiting(self, entry: dict) -> None:
        if not is_voc21_sheet(entry["name"]):
            if problems := self._read([entry], read_service_sheets):
                raise ImportFailed([_error("firing-rows", hint) for hint in check_messages("firing-rows", problems, [])])
            return
        self._run_checks(self._read([entry], read_voc21_sheets), [item for item in extract_checks(local=True) if item[0] in ROW_CHECKS])

    def _merged(self, entries: list[dict], staged: list[dict], versioned: bool) -> list[dict]:
        """Новый лист — в конец; служебный с тем же именем заменяется; фрагмент оценок — сразу за своим листом,
        чтобы порядок каналов не зависел от порядка догрузок. Внутри одной загрузки старше меньшая метка.

        `versioned` — новая версия заменяет свою часть листа, а новизну частей задаёт метка, как в каталоге
        `start.sh`. Иначе правка октября перекрыла бы ноябрь.

        Имена сравниваются точно: схема узнаёт `plan`, `labels` и справочники по точному имени листа,
        и «PLAN.csv» должен упасть как неизвестный лист, а не подменить план.
        """
        entries = list(entries)
        for entry in sorted(staged, key=lambda item: item.get("label", "")):
            same = [index for index, current in enumerate(entries) if current["name"] == entry["name"]]
            if not same:
                entries.append(entry)
            elif has_fragments(entry["name"]) and versioned:
                self._place_version(entries, same, entry)
            elif has_fragments(entry["name"]):
                entries.insert(same[-1] + 1, entry)
            else:
                entries[same[-1]] = entry
        return entries

    @staticmethod
    def _place_version(entries: list[dict], same: list[int], entry: dict) -> None:
        label = entry.get("label", "")
        for index in same:
            current = entries[index].get("label", "")
            if current == label:
                entries[index] = entry
                return
            if current > label:
                entries.insert(index, entry)
                return
        entries.insert(same[-1] + 1, entry)

    def replace_sheet(self, name: str, staged: list[dict]) -> dict:
        """J-?: «Заменить данные канала» одним действием — новый файл заменяет все части листа `name`.

        Раньше после переразметки лист канала удаляли и загружали заново: добавленный файл с тем же
        именем вставал частью рядом со старым. Замена атомарна: набор без старых частей и с новым файлом
        собирается целиком; не собрался — `ImportFailed`, индекс и дашборд прежние. Имя файла не важно
        («АБМ переразметка.csv»), но файл с данными другого канала отклоняется — по имени и по колонке
        канала: лист НИБ задаёт канал строкам сам, и файл АБМ на его месте молча стал бы данными НИБ.
        """
        entry = None
        try:
            if len(staged) != 1:
                raise ImportFailed([_error("replace-one", REPLACE_ONE)])
            if not is_rating_sheet(name) or name not in {item["name"] for item in self.sheets()}:
                raise ImportFailed([_error("replace-unknown", REPLACE_UNKNOWN)])
            if staged[0]["name"] == FIRINGS_SHEET:
                raise ImportFailed([_error("replace-other", REPLACE_FIRINGS.format(file=_file_name(staged[0])))])
            other = self._other_channel(name, staged[0])
            if other:
                raise ImportFailed([_error("replace-other", REPLACE_OTHER.format(file=_file_name(staged[0]), other=other, channel=name))])
            entry = {**staged[0], "name": name, "label": ""}
            with self._lock:
                try:
                    # Канал проверяется под замком: соседнее «Убрать» могло снять его после выбора файла
                    current = self.sheets()
                    if not is_rating_sheet(name) or name not in {item["name"] for item in current}:
                        raise ImportFailed([_error("replace-unknown", REPLACE_UNKNOWN)])
                    # Лист встаёт на место старого: порядок каналов не меняется от замены
                    at = next(index for index, item in enumerate(current) if item["name"] == name)
                    entries = [item for item in current[:at] if item["name"] != name] + [entry] + [item for item in current[at:] if item["name"] != name]
                    waiting = not _has_ratings(entries)
                    try:
                        extract = self._check_waiting(entry) if waiting else self._build(entries)
                    except ImportFailed as failure:
                        # Подсказка называет выбранный файл, а не лист: имя файла при замене может быть любым
                        raise ImportFailed(_explain([{**entry, "name": _file_name(staged[0])}], failure.errors)) from None
                    warnings, entries = ([], entries) if waiting else self._publish(extract, entries)
                except BaseException:
                    # Под замком: discard() взял бы его снова (Lock не реентерабелен)
                    self._pending.discard(entry["file"])
                    (self.sheets_dir / entry["file"]).unlink(missing_ok=True)
                    raise
                self._pending.discard(entry["file"])
                self._write_index(entries)
                self._drop_unused(entries)
        except ImportFailed:
            if entry is None:
                self.discard(staged)
            raise
        return {**self.describe(), "warnings": warnings, "rejected": [], "rejected_files": [], "waiting_for_ratings": waiting, "replaced": name}

    def _other_channel(self, name: str, staged: dict) -> str | None:
        """Другой канал, чьи данные выбраны для замены `name`: по имени файла или по колонке канала.

        Каналы — известные листы оценок и каналы выгрузки (`CHANNEL_ALIASES`). Незнакомое значение колонки
        не отклоняется: у листа АБМ его поймает проверка «канал = лист», лист НИБ задаёт канал сам (`J-30`).
        В подсказку попадает только имя известного канала, не значение ячейки.
        """
        channels = {entry["name"] for entry in self.sheets() if is_rating_sheet(entry["name"])} | set(CHANNEL_ALIASES.values())
        if staged["name"] != name and staged["name"] in channels:
            return staged["name"]
        try:
            rows = CsvSheet(name, self.sheets_dir / staged["file"]).iter_rows()
            header = [str(value or "").strip().casefold() for value in next(rows, ())]
            columns = [index for index, title in enumerate(header) if title in CHANNEL_COLUMNS]
            for row in rows:
                for index in columns:
                    found = as_channel(row[index]) if index < len(row) else ""
                    if found and found != sheet_channel(name) and found in channels:
                        return found
        except (UnicodeDecodeError, csv.Error, ValueError, OSError, SchemaError):
            return None  # нечитаемый файл — отказ даст сборка, с её подсказкой
        return None

    def remove_sheet(self, name: str) -> dict:
        with self._lock:
            entries = [entry for entry in self.sheets() if entry["name"] != name]
            if _has_ratings(entries):
                warnings, entries = self._rebuild(entries)
            else:
                # Без оценок дашборду нечего показывать: страница покажет пустой дашборд, служебные листы ждут оценки.
                warnings = []
                for path in self.data_dir.glob("*.json"):
                    path.unlink()
            self._write_index(entries)
            self._drop_unused(entries)
        return {**self.describe(), "warnings": warnings}

    def ensure_pins(self) -> dict:
        """Данные прежней версии приложения собраны без файла `pins`: он дописывается из сохранённых листов, остальное не меняется."""
        with self._lock:
            # Страницу открыли заново, пока файл собирался: второй запрос дождался замка, собирать уже нечего
            if (self.data_dir / "manifest.json").is_file() and any(file["role"] == PINS_ROLE for file in read_manifest(self.data_dir)["files"]):
                return self.describe()
            entries = self.sheets()
            # Заголовки — до разбора: без колонок пинов каждое открытие страницы зря разбирало бы все листы
            if not self._has_pin_columns(entries):
                raise ImportFailed([_error("no-pins", NO_PINS)])
            pins = build_pins(self._read(entries, lambda workbook: read_extract(workbook, local=True)))
            if not pins["items"]:
                raise ImportFailed([_error("no-pins", NO_PINS)])
            add_pins(pins, self.data_dir)
        return self.describe()

    def _has_pin_columns(self, entries: list[dict]) -> bool:
        def header(workbook):
            return {str(value or "").strip().casefold() for sheet in workbook.worksheets for value in next(sheet.iter_rows(), ())}
        return bool(set(PIN_FIELDS) & self._read([entry for entry in entries if is_rating_sheet(entry["name"]) and not is_voc21_sheet(entry["name"])], header))

    # ── сборка ─────────────────────────────────────────────────────────

    def _rebuild(self, entries: list[dict]) -> tuple[list[dict], list[dict]]:
        return self._publish(self._build(entries), entries)

    def _build(self, entries: list[dict]):
        """Разбор и проверки без записи: отказ не трогает `data/`."""
        extract = self._read(entries, lambda workbook: read_extract(workbook, local=True))
        self._run_checks(extract, extract_checks(local=True))

        # После проверок, как в start.sh: у нарушенного инварианта подсказка понятнее, чем у отказа конвертера.
        try:
            reject_unrepresentable(extract)
        except ConversionError as error:
            raise ImportFailed([_error("schema", schema_message(str(error).split("\n", 1)[0]))]) from None
        return extract

    @staticmethod
    def _run_checks(extract, checks) -> None:
        failed = []
        for code, check in checks:
            try:
                problems = check(extract)
            except Exception:  # noqa: BLE001 — провал проверки, как в check_data.run
                problems = [code]
            if problems:
                failed.extend(_error(code, message) for message in check_messages(code, problems, list(extract.channels)))
        if failed:
            raise ImportFailed(failed)

    def _read(self, entries: list[dict], read):
        try:
            workbook = CsvWorkbook([(entry["name"], self.sheets_dir / entry["file"]) for entry in entries])
            for sheet, entry in zip(workbook.worksheets, entries):
                sheet.excluded_codes = frozenset(entry.get("excluded", ()))
                # Частей счётчика несколько: ошибка строки называет файл, а не лист
                sheet.source = file_stem(_file_name(entry))
                sheet.accepted = entry["file"] not in self._pending
            result = read(workbook)
            self._swallowed.update((entry["file"], sheet.swallowed_row) for sheet, entry in zip(workbook.worksheets, entries)
                                   if sheet.swallowed_row)
            return result
        except SchemaError as error:
            raise ImportFailed([_error("schema", schema_message(str(error).split("\n", 1)[0]))]) from None
        except UnicodeDecodeError:
            raise ImportFailed([_error("encoding", READ_ENCODING)]) from None
        except (csv.Error, ValueError, IndexError, TypeError):
            # Битая строка CSV (NUL, кавычки, слишком длинная ячейка) — без текста ячеек в сообщении.
            raise ImportFailed([_error("csv-read", READ_TABLE)]) from None

    def _publish(self, extract, entries: list[dict]) -> tuple[list[dict], list[dict]]:
        """Предупреждения и листы без фрагментов, полностью заменённых новыми: лишние копии данных не копятся."""
        plans = remember_plans(self._plan_history(), extract.features)
        unmapped = find_unmapped(extract)
        try:
            write_data(extract, unmapped, self.data_dir, SOURCE_NAME, local=True, plan_history=plans)
        except ConversionError as error:
            raise ImportFailed([_error("schema", schema_message(str(error).split("\n", 1)[0]))]) from None
        self._unsaved_plans = plans
        warnings = [_error(code, WARNING_HINTS.get(code, code)) for code in dict.fromkeys(import_warnings(extract, local=True))]
        kept = [entry for position, entry in enumerate(entries) if position not in extract.dropped_fragments]
        warnings += [_swallowed_warning(entry, self._swallowed[entry["file"]]) for entry in kept if entry["file"] in self._swallowed]
        warnings += [_error("import-unmapped-list", hint) for hint in unmapped_messages(unmapped)]
        return warnings, kept
