"""Хранилище листов приложения и пересборка дашборда из CSV.

Каталог данных приложения:

- `sheets/index.json` — листы в порядке загрузки: имя, файл, время обновления;
- `sheets/*.csv` — файлы как пришли, под служебными именами;
- `data/` — JSON сайта, тот же контракт, что у `tools/xlsx_to_json.py`.

Загрузка заменяет листы с тем же именем, остальные остаются. Новый набор
сначала проходит те же проверки, что `start.sh` (профиль `--local`), и только
потом попадает в `data/` и индекс: сломанный файл не портит прежний дашборд.
"""

from __future__ import annotations

import csv
import json
import os
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path

from check_data import SAFE_HINTS, extract_checks, import_warnings
from csv_workbook import CsvWorkbook, sheet_name
from voc_schema import (
    DICTIONARY_SHEET_PREFIX, INCIDENTS_SHEET, INSIGHTS_SHEET, LABELS_SHEET, PLAN_SHEET, ROLLOUTS_SHEET,
    SchemaError, read_extract,
)
from xlsx_to_json import ConversionError, find_unmapped, reject_unrepresentable, write_data

SOURCE_NAME = "CSV по листам"
INDEX = "index.json"
# Служебные листы схема узнаёт по точному имени; иначе лист читается как лист оценок.
SERVICE_SHEETS = (PLAN_SHEET, LABELS_SHEET, INSIGHTS_SHEET, ROLLOUTS_SHEET, INCIDENTS_SHEET)

# Подсказки предупреждений — тот же тон, что SAFE_HINTS: без значений ячеек.
WARNING_HINTS = {
    "import-deduplicated": "Повторы оценок объединены: факт и текст у повторов совпадали.",
    "import-multiple-annotations": "У части оценок несколько меток проблем — учтены все.",
    "import-unused-plan": "Строки плана для каналов без оценок пропущены.",
    "import-extra-segment": "Есть сегменты вне справочника — показаны как есть.",
    "import-extra-os": "Есть значения device_os кроме and и ios — показаны как есть.",
    "import-unmapped": "Есть операции без пары в справочнике — показаны в группе «Без сопоставления».",
}


class ImportFailed(Exception):
    """Набор листов не собирается; `errors` — коды и подсказки для окна загрузки."""

    def __init__(self, errors: list[dict]):
        super().__init__(", ".join(error["code"] for error in errors))
        self.errors = errors


def _error(code: str, hint: str) -> dict:
    return {"code": code, "hint": hint}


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

    # ── индекс ─────────────────────────────────────────────────────────

    def sheets(self) -> list[dict]:
        try:
            entries = json.loads((self.sheets_dir / INDEX).read_text(encoding="utf-8"))
        except FileNotFoundError:
            return []
        return [entry for entry in entries if (self.sheets_dir / entry["file"]).is_file()]

    def describe(self) -> dict:
        return {"sheets": [{"name": entry["name"], "updated_at": entry["updated_at"]} for entry in self.sheets()]}

    def _write_index(self, entries: list[dict]) -> None:
        temporary = self.sheets_dir / f"{INDEX}.tmp"
        temporary.write_text(json.dumps(entries, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(temporary, self.sheets_dir / INDEX)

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
            raise ImportFailed([_error("not-csv", "Выберите файлы .csv: один файл — один лист, имя файла — имя листа.")])
        if len(set(titles)) != len(titles):
            raise ImportFailed([_error("duplicate-sheet", "Два файла дают один лист: имена файлов должны различаться.")])
        # «PLAN.csv» иначе дал бы «нет обязательных колонок» листа оценок — причина была бы не видна.
        misnamed = [_error("sheet-name", f"Файл «{name}»: переименуйте в «{expected}.csv» — имя файла должно "
                                         "совпадать с названием листа буква в букву.")
                    for name, title in zip(names, titles) if (expected := SheetStore.expected_name(title))]
        if misnamed:
            raise ImportFailed(misnamed)

    @staticmethod
    def expected_name(title: str) -> str | None:
        """Правильное имя служебного листа, если `title` отличается от него только регистром."""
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
        return {"name": sheet_name(name), "file": file, "updated_at": _now()}

    def discard(self, staged: list[dict]) -> None:
        for entry in staged:
            (self.sheets_dir / entry["file"]).unlink(missing_ok=True)
        self._release(staged)

    def _release(self, staged: list[dict]) -> None:
        with self._lock:
            self._pending.difference_update(entry["file"] for entry in staged)

    def import_sheets(self, staged: list[dict]) -> dict:
        """Лист с тем же именем заменяется, новый добавляется в конец.

        Имена сравниваются точно: схема узнаёт `plan`, `labels` и справочники по точному имени листа,
        и «PLAN.csv» должен упасть как неизвестный лист, а не подменить план.
        """
        try:
            self.check_names([f"{entry['name']}.csv" for entry in staged])
        except ImportFailed:
            self.discard(staged)
            raise
        with self._lock:
            entries = self.sheets()
            for entry in staged:
                same = next((index for index, current in enumerate(entries) if current["name"] == entry["name"]), None)
                if same is None:
                    entries.append(entry)
                else:
                    entries[same] = entry
            try:
                warnings = self._rebuild(entries)
            except BaseException:
                self._pending.difference_update(entry["file"] for entry in staged)
                for entry in staged:
                    (self.sheets_dir / entry["file"]).unlink(missing_ok=True)
                raise
            self._pending.difference_update(entry["file"] for entry in staged)
            self._write_index(entries)
            self._drop_unused(entries)
        return {**self.describe(), "warnings": warnings}

    def remove_sheet(self, name: str) -> dict:
        with self._lock:
            entries = [entry for entry in self.sheets() if entry["name"] != name]
            if entries:
                warnings = self._rebuild(entries)
            else:
                # Без листов дашборду нечего показывать: страница откроет демо-данные с пометкой.
                warnings = []
                for path in self.data_dir.glob("*.json"):
                    path.unlink()
            self._write_index(entries)
            self._drop_unused(entries)
        return {**self.describe(), "warnings": warnings}

    # ── сборка ─────────────────────────────────────────────────────────

    def _rebuild(self, entries: list[dict]) -> list[dict]:
        try:
            workbook = CsvWorkbook([(entry["name"], self.sheets_dir / entry["file"]) for entry in entries])
            extract = read_extract(workbook, local=True)
        except SchemaError as error:
            # Текст ошибки разбора называет лист и колонки — продакту он нужнее кода.
            raise ImportFailed([_error("schema", str(error).split("\n", 1)[0])]) from None
        except UnicodeDecodeError:
            raise ImportFailed([_error("encoding", "Сохраните листы как CSV в UTF-8 или Windows-1251.")]) from None
        except (csv.Error, ValueError, IndexError, TypeError):
            # Битая строка CSV (NUL, кавычки, слишком длинная ячейка) — без текста ячеек в сообщении.
            raise ImportFailed([_error("csv-read", "Файл не читается как таблица CSV: пересохраните лист из Excel.")]) from None

        failed = []
        for code, check in extract_checks(local=True):
            try:
                problems = check(extract)
            except Exception:  # noqa: BLE001 — провал проверки, как в check_data.run
                problems = [code]
            if problems:
                failed.append(_error(code, SAFE_HINTS.get(code, "Нарушен инвариант выгрузки; см. docs/data-model.md.")))
        if failed:
            raise ImportFailed(failed)

        # После проверок, как в start.sh: у нарушенного инварианта подсказка понятнее, чем у отказа конвертера.
        try:
            reject_unrepresentable(extract)
            write_data(extract, find_unmapped(extract), self.data_dir, SOURCE_NAME, local=True)
        except ConversionError as error:
            raise ImportFailed([_error("schema", str(error).split("\n", 1)[0])]) from None
        return [_error(code, WARNING_HINTS.get(code, code)) for code in dict.fromkeys(import_warnings(extract, local=True))]
