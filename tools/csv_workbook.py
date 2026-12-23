"""Книга из CSV по листам: один файл — один лист, имя файла — имя листа.

Отдаёт `voc_schema.read_extract` то же, что openpyxl из xlsx: пустая ячейка —
`None`, число — `int` / `float`, остальное — строка. Даты остаются строками:
их разбирают `as_date` / `as_datetime`, как текстовые даты в xlsx.

CSV из Excel в русской локали — `;` и cp1251, «CSV UTF-8» — с BOM, «Юникод-текст» —
UTF-16 с табуляцией. Кодировка и разделитель определяются по файлу.

Часть листа оценок — `АБМ__2026-11.csv`: всё после `__` — метка фрагмента. В каталоге
порядок меток — порядок от старого к новому, поэтому в метке удобна дата ISO.

Номер перед именем (`02 НИБ.csv`, как у пронумерованных листов выгрузки) в имя листа не входит.
"""

from __future__ import annotations

import csv
import re
import unicodedata
from pathlib import Path

from voc_schema import SchemaError, has_fragments

DELIMITERS = (";", ",", "\t")
SUFFIX = ".csv"
FRAGMENT_SEPARATOR = "__"

# Без ведущих нулей: `str(int)` обязан вернуть исходный текст, иначе код «007» стал бы «7».
INTEGER = re.compile(r"[+-]?(?:0|[1-9]\d*)")
DECIMAL = re.compile(r"[+-]?\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?|[+-]?\d+[.,]\d+")
PERCENT = re.compile(r"(.+?)\s*%")
# До трёх цифр: год в начале имени номером не считается.
NUMBER_PREFIX = re.compile(r"^\d{1,3}[\s._-]+(?=\S)")


LINE_BREAK = re.compile(r"\r\n|\r|\n")
# В узкой таблице обычный текст с переносом неотличим от склеенных строк.
MIN_COMPARED_WIDTH = 8


class CsvNumber(float):
    """Дробное из CSV: число для расчётов, исходный текст для `as_text` (комментарий «4,5» не станет «4.5»)."""

    def __new__(cls, value: float, text: str):
        number = super().__new__(cls, value)
        number.text = text
        return number

    def __getnewargs__(self) -> tuple[float, str]:
        """Без этого pickle вызовет `__new__` без текста, и кэш разбора CSV не загрузится."""
        return float(self), self.text

    def __str__(self) -> str:
        return self.text


def file_stem(file_name: str) -> str:
    """NFC, потому что macOS отдаёт имена файлов в NFD."""
    name = unicodedata.normalize("NFC", Path(file_name).name)
    return name[: -len(SUFFIX)] if name.casefold().endswith(SUFFIX) else name


def _split_name(file_name: str) -> tuple[str, str]:
    name = file_stem(file_name)
    title, _, label = name.partition(FRAGMENT_SEPARATOR)
    return NUMBER_PREFIX.sub("", title.strip()), label.strip()


def sheet_name(file_name: str) -> str:
    """Имя листа — имя файла без `.csv` и метки фрагмента."""
    return _split_name(file_name)[0]


def fragment_label(file_name: str) -> str:
    return _split_name(file_name)[1]


def directory_sheets(folder: Path) -> list[tuple[str, Path]]:
    """Листы каталога: фрагменты оценок и срабатываний от старого к новому, от служебного листа — последний."""
    files = [path for path in Path(folder).iterdir()
             if path.is_file() and path.suffix.casefold() == SUFFIX and not path.name.startswith((".", "~$"))]
    sheets: dict[str, list[Path]] = {}
    for path in sorted(files, key=lambda path: (*_split_name(path.name), path.name)):
        sheets.setdefault(sheet_name(path.name), []).append(path)
    return [(title, path) for title, paths in sheets.items()
            for path in (paths if has_fragments(title) else paths[-1:])]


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


def _misplaced_quote(record: str, delimiter: str) -> tuple[bool, int | None]:
    """Кавычки записи по правилам `csv`: не закрыта ли последняя; разделителей в ячейке, где после закрывающей идёт текст."""
    position, inside = 0, None
    while True:
        if record.startswith('"', position):
            end = record.find('"', position + 1)
            while end >= 0 and record.startswith('"', end + 1):
                end = record.find('"', end + 2)
            if end < 0:
                return True, inside
            if record[end + 1:end + 2] not in ("", delimiter, "\r", "\n"):
                inside = max(inside or 0, record.count(delimiter, position, end))
            position = end + 1
        following = record.find(delimiter, position)
        if following < 0:
            return False, inside
        position = following + 1


def _fits_swallowed_rows(row: list[str], width: int, delimiter: str) -> bool:
    """Чужая кавычка закрыла ячейку без следа: в её первой строке ровно те разделители, которых недостаёт до конца строки файла."""
    for index, value in enumerate(row):
        first, *rest = [line.count(delimiter) for line in LINE_BREAK.split(value)]
        if rest and first == width - 1 - index and (len(row) != width or rest[-1] == index):
            return True
    return False


def swallows_rows(row: list[str], lines: list[str], width: int, delimiter: str) -> bool:
    """Незакрытая кавычка склеила строки файла в одну запись."""
    unclosed, inside = _misplaced_quote("".join(lines), delimiter)
    if unclosed:
        return len(row) < width or any(line.strip() for line in lines[1:])
    if len(lines) < 2:
        return False
    if inside is not None:
        return len(row) != width or inside >= width - 1
    return width >= MIN_COMPARED_WIDTH and _fits_swallowed_rows(row, width, delimiter)


def _may_continue(lines: list[str], delimiter: str) -> bool:
    """Запись целая, но после закрывающей кавычки идёт текст: склеены ли строки, видно по следующей записи."""
    return len(lines) > 1 and _misplaced_quote("".join(lines), delimiter)[1] is not None


def _recorded(file, lines: list[str]):
    for line in file:
        lines.append(line)
        yield line


class CsvSheet:
    def __init__(self, title: str, path: Path):
        self.title = title
        self.path = path
        # Файл уже принят прежней версией: склеенные строки не блокируют новые загрузки, номер — в `swallowed_row`
        self.accepted = False
        self.swallowed_row: int | None = None
        with path.open("rb") as file:
            head = file.read(4)
        self.encoding = detect_encoding(head, path.read_bytes)
        with path.open(encoding=self.encoding, newline="") as file:
            self.delimiter = detect_delimiter(file.readline())

    def iter_rows(self, min_row: int = 1, max_row: int | None = None, values_only: bool = True):
        with self.path.open(encoding=self.encoding, newline="") as file:
            lines: list[str] = []
            width, number, row, suspect = 0, 0, [], None
            for number, row in enumerate(csv.reader(_recorded(file, lines), delimiter=self.delimiter), start=1):
                if max_row is not None and number > max_row:
                    return
                width = width or len(row)
                if suspect and row and len(row) != width:
                    self._report_swallowed(suspect)
                suspect = number if _may_continue(lines, self.delimiter) else None
                if len(lines) > 1 and swallows_rows(row, lines, width, self.delimiter):
                    self._report_swallowed(number)
                last = lines[:]
                lines.clear()
                if number >= min_row:
                    yield tuple(cell(value) for value in row)
            if number and swallows_rows(row, last, width, self.delimiter):
                self._report_swallowed(number)

    def _report_swallowed(self, number: int) -> None:
        if self.accepted:
            self.swallowed_row = min(number, self.swallowed_row or number)
            return
        raise SchemaError(f"лист «{getattr(self, 'source', self.title)}»: незакрытая кавычка, строка {number}")


class CsvWorkbook:
    """Листы — в переданном порядке: порядок листов оценок задаёт порядок табов каналов."""

    def __init__(self, files: list[tuple[str, Path]]):
        self.worksheets = [CsvSheet(title, Path(path)) for title, path in files]

    @classmethod
    def from_directory(cls, folder: Path) -> "CsvWorkbook":
        return cls(directory_sheets(folder))

    def close(self) -> None:
        pass
