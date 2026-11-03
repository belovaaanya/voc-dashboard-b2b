"""Книга из CSV по листам: один файл — один лист, имя файла — имя листа.

Отдаёт `voc_schema.read_extract` то же, что openpyxl из xlsx: пустая ячейка —
`None`, число — `int` / `float`, остальное — строка. Даты остаются строками:
их разбирают `as_date` / `as_datetime`, как текстовые даты в xlsx.

CSV из Excel в русской локали — `;` и cp1251, «CSV UTF-8» — с BOM, «Юникод-текст» —
UTF-16 с табуляцией. Кодировка и разделитель определяются по файлу.
"""

from __future__ import annotations

import csv
import re
import unicodedata
from pathlib import Path

DELIMITERS = (";", ",", "\t")
SUFFIX = ".csv"

# Без ведущих нулей: `str(int)` обязан вернуть исходный текст, иначе код «007» стал бы «7».
INTEGER = re.compile(r"[+-]?(?:0|[1-9]\d*)")
DECIMAL = re.compile(r"[+-]?\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?|[+-]?\d+[.,]\d+")
PERCENT = re.compile(r"(.+?)\s*%")


class CsvNumber(float):
    """Дробное из CSV: число для расчётов, исходный текст для `as_text` (комментарий «4,5» не станет «4.5»)."""

    def __new__(cls, value: float, text: str):
        number = super().__new__(cls, value)
        number.text = text
        return number

    def __str__(self) -> str:
        return self.text


def sheet_name(file_name: str) -> str:
    """Имя листа — имя файла без `.csv`; NFC, потому что macOS отдаёт имена файлов в NFD."""
    name = unicodedata.normalize("NFC", Path(file_name).name)
    if name.casefold().endswith(SUFFIX):
        name = name[: -len(SUFFIX)]
    return name.strip()


def _decimal(text: str) -> float | None:
    if not DECIMAL.fullmatch(text):
        return None
    return float(re.sub(r"[   ]", "", text).replace(",", "."))


def cell(text: str) -> object:
    stripped = text.strip()
    if not stripped:
        return None
    if INTEGER.fullmatch(stripped):
        return int(stripped)
    number = _decimal(stripped)
    if number is not None:
        return CsvNumber(number, stripped)
    # Процентная ячейка xlsx хранит долю: «5%» → 0.05, как отдал бы openpyxl.
    percent = PERCENT.fullmatch(stripped)
    if percent:
        inner = percent.group(1)
        value = int(inner) if INTEGER.fullmatch(inner) else _decimal(inner)
        if value is not None:
            return CsvNumber(value / 100, stripped)
    return text


def detect_encoding(head: bytes, read_all) -> str:
    if head.startswith((b"\xff\xfe", b"\xfe\xff")):
        return "utf-16"
    try:
        read_all().decode("utf-8-sig")
        return "utf-8-sig"
    except UnicodeDecodeError:
        return "cp1251"


def detect_delimiter(header_line: str) -> str:
    """Разделитель, который даёт больше всего колонок в заголовке; при равенстве — `;`."""
    def width(delimiter):
        return len(next(csv.reader([header_line], delimiter=delimiter), []))
    return max(DELIMITERS, key=lambda delimiter: (width(delimiter), delimiter == ";"))


class CsvSheet:
    def __init__(self, title: str, path: Path):
        self.title = title
        self.path = path
        with path.open("rb") as file:
            head = file.read(4)
        self.encoding = detect_encoding(head, path.read_bytes)
        with path.open(encoding=self.encoding, newline="") as file:
            self.delimiter = detect_delimiter(file.readline())

    def iter_rows(self, min_row: int = 1, max_row: int | None = None, values_only: bool = True):
        with self.path.open(encoding=self.encoding, newline="") as file:
            for number, row in enumerate(csv.reader(file, delimiter=self.delimiter), start=1):
                if max_row is not None and number > max_row:
                    return
                if number >= min_row:
                    yield tuple(cell(value) for value in row)


class CsvWorkbook:
    """Листы — в переданном порядке: порядок листов оценок задаёт порядок табов каналов."""

    def __init__(self, files: list[tuple[str, Path]]):
        self.worksheets = [CsvSheet(title, Path(path)) for title, path in files]

    def close(self) -> None:
        pass
