"""Регрессии CSV по листам и хранилища десктопного приложения (docs/desktop-app.md)."""

import csv
import json
import sys
import tempfile
import unicodedata
import unittest
from datetime import date, datetime
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))

from csv_workbook import CsvNumber, CsvWorkbook, cell, sheet_name  # noqa: E402
from importer import ImportFailed, SheetStore  # noqa: E402
from voc_schema import load  # noqa: E402
from xlsx_to_json import find_unmapped, write_data  # noqa: E402

SAMPLE = ROOT / "data" / "voc-dashboard.xlsx"


def excel_text(value, style):
    """Ячейка так, как её пишет «Сохранить как CSV» Excel: ru — дата `дд.мм.гггг`, запятая в дробях."""
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.strftime("%d.%m.%Y %H:%M") if style == "ru" else value.isoformat(sep=" ")
    if isinstance(value, date):
        return value.strftime("%d.%m.%Y") if style == "ru" else value.isoformat()
    if isinstance(value, float) and style == "ru":
        return repr(value).replace(".", ",")
    return str(value)


def export_sample(target: Path, style: str) -> list[Path]:
    """Синтетическая книга → CSV по листам в порядке листов книги."""
    encoding, delimiter = ("cp1251", ";") if style == "ru" else ("utf-8-sig", ",")
    workbook = load_workbook(SAMPLE, read_only=True, data_only=True)
    paths = []
    try:
        for sheet in workbook.worksheets:
            path = target / f"{sheet.title}.csv"
            with path.open("w", encoding=encoding, newline="") as file:
                writer = csv.writer(file, delimiter=delimiter)
                for row in sheet.iter_rows(values_only=True):
                    writer.writerow([excel_text(value, style) for value in row])
            paths.append(path)
    finally:
        workbook.close()
    return paths


def site_payload(directory: Path) -> dict:
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    payload = {file["role"]: json.loads((directory / file["name"]).read_text(encoding="utf-8")) for file in manifest["files"]}
    payload["period"] = manifest["period"]
    payload["channels"] = manifest["channels"]
    return payload


class CellTest(unittest.TestCase):
    def test_cells_match_openpyxl_types(self):
        self.assertIsNone(cell(""))
        self.assertIsNone(cell("  "))
        self.assertIs(type(cell("5")), int)
        self.assertEqual(cell("007"), "007")
        self.assertEqual(cell("01.05.2026 13:45"), "01.05.2026 13:45")
        self.assertEqual(cell("Платёж; Выписка"), "Платёж; Выписка")

    def test_decimal_keeps_source_text(self):
        number = cell("4,85")
        self.assertIsInstance(number, CsvNumber)
        self.assertEqual((float(number), str(number)), (4.85, "4,85"))
        self.assertEqual(float(cell("1 234")), 1234.0)
        self.assertEqual(json.dumps(cell("4,5")), "4.5")

    def test_percent_is_a_share(self):
        self.assertAlmostEqual(float(cell("5%")), 0.05)
        self.assertAlmostEqual(float(cell("0,5 %")), 0.005)
        self.assertEqual(cell("%"), "%")

    def test_sheet_name_from_file_name(self):
        decomposed = unicodedata.normalize("NFD", "Справочник АБМ.csv")
        self.assertEqual(sheet_name(decomposed), "Справочник АБМ")
        self.assertEqual(sheet_name("plan.CSV"), "plan")


class EncodingTest(unittest.TestCase):
    def test_encodings_and_delimiters_read_alike(self):
        rows = [["канал", "дата", "эффект"], ["АБМ", "01.05.2026", "4,5"]]
        with tempfile.TemporaryDirectory() as workspace:
            variants = {"cp1251": ("cp1251", ";"), "utf8": ("utf-8-sig", ","), "utf16": ("utf-16", "\t")}
            read = {}
            for name, (encoding, delimiter) in variants.items():
                path = Path(workspace) / f"{name}.csv"
                with path.open("w", encoding=encoding, newline="") as file:
                    csv.writer(file, delimiter=delimiter).writerows(rows)
                sheet = CsvWorkbook([(name, path)]).worksheets[0]
                read[name] = [tuple(str(value) for value in row) for row in sheet.iter_rows()]
        self.assertEqual(read["cp1251"], read["utf8"])
        self.assertEqual(read["cp1251"], read["utf16"])
        self.assertEqual(read["cp1251"][1], ("АБМ", "01.05.2026", "4,5"))


class SampleEquivalenceTest(unittest.TestCase):
    """CSV из Excel обязаны дать тот же дашборд, что исходная книга — иначе приложение и start.sh разойдутся."""

    def test_csv_build_equals_xlsx_build(self):
        with tempfile.TemporaryDirectory() as workspace:
            root = Path(workspace)
            extract = load(SAMPLE, local=True)
            write_data(extract, find_unmapped(extract), root / "xlsx", "x", local=True)
            expected = site_payload(root / "xlsx")
            for style in ("ru", "utf"):
                with self.subTest(style=style):
                    folder = root / f"csv-{style}"
                    folder.mkdir()
                    store = SheetStore(root / f"store-{style}")
                    staged = [store.stage(path.name, [path.read_bytes()]) for path in export_sample(folder, style)]
                    result = store.import_sheets(staged)
                    self.assertEqual(result["warnings"], [])
                    self.assertEqual(site_payload(store.data_dir), expected)


class StoreTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workspace = tempfile.TemporaryDirectory()
        cls.sources = Path(cls.workspace.name) / "csv"
        cls.sources.mkdir()
        cls.paths = {path.stem: path for path in export_sample(cls.sources, "utf")}

    @classmethod
    def tearDownClass(cls):
        cls.workspace.cleanup()

    def setUp(self):
        self.root = tempfile.TemporaryDirectory()
        self.addCleanup(self.root.cleanup)
        self.store = SheetStore(Path(self.root.name))
        self.store.import_sheets([self.stage(path.name, path.read_bytes()) for path in self.paths.values()])
        self.manifest = (self.store.data_dir / "manifest.json").read_bytes()

    def stage(self, name, body):
        return self.store.stage(name, [body])

    def csv_files(self):
        return sorted(path.name for path in self.store.sheets_dir.glob("*.csv"))

    def test_partial_update_replaces_only_same_sheet(self):
        before = {entry["name"]: entry["file"] for entry in self.store.sheets()}
        result = self.store.import_sheets([self.stage("plan.csv", self.paths["plan"].read_bytes())])
        after = {entry["name"]: entry["file"] for entry in self.store.sheets()}
        self.assertEqual(len(result["sheets"]), len(before))
        self.assertNotEqual(after["plan"], before["plan"])
        self.assertEqual({name: file for name, file in after.items() if name != "plan"},
                         {name: file for name, file in before.items() if name != "plan"})
        self.assertEqual(len(self.csv_files()), len(before))

    def test_sheet_names_are_exact(self):
        """Служебный лист с другим регистром — подсказка про имя файла, а не «нет колонок» листа оценок."""
        for name, expected in (("PLAN.csv", "plan.csv"), ("справочник АБМ.csv", "Справочник АБМ.csv")):
            with self.subTest(name=name), self.assertRaises(ImportFailed) as failure:
                SheetStore.check_names([name])
            self.assertEqual(failure.exception.errors[0]["code"], "sheet-name")
            self.assertIn(f"«{expected}»", failure.exception.errors[0]["hint"])
        SheetStore.check_names(["plan.csv", "Справочник АБМ.csv", "АБМ.csv"])
        self.assertNotIn("PLAN", [entry["name"] for entry in self.store.sheets()])

    def test_broken_sheet_keeps_previous_dashboard(self):
        files = self.csv_files()
        with self.paths["АБМ"].open(encoding="utf-8-sig", newline="") as file:
            rows = list(csv.reader(file))
        mark = next(index for index, name in enumerate(rows[0]) if name in {"MARK1_VALUE", "mark1"})
        rows[1][mark] = "6"
        with tempfile.TemporaryFile("w+", encoding="utf-8", newline="") as file:
            csv.writer(file).writerows(rows)
            file.seek(0)
            body = file.read().encode("utf-8")
        with self.assertRaises(ImportFailed) as failure:
            self.store.import_sheets([self.stage("АБМ.csv", body)])
        self.assertIn("mark-range", [error["code"] for error in failure.exception.errors])
        self.assertEqual(self.csv_files(), files)
        self.assertEqual((self.store.data_dir / "manifest.json").read_bytes(), self.manifest)

    def test_upload_guards(self):
        with self.assertRaises(ImportFailed) as failure:
            self.stage("АБМ.xlsx", b"")
        self.assertEqual(failure.exception.errors[0]["code"], "not-csv")
        body = self.paths["plan"].read_bytes()
        with self.assertRaises(ImportFailed) as failure:
            self.store.import_sheets([self.stage("plan.csv", body), self.stage("plan.CSV", body)])
        self.assertEqual(failure.exception.errors[0]["code"], "duplicate-sheet")
        self.assertEqual(len(self.csv_files()), len(self.paths))

    def test_unreadable_csv_is_a_hint_not_a_crash(self):
        """Битый CSV — подсказка окну, без брошенных файлов и без смены дашборда."""
        files = self.csv_files()
        with self.assertRaises(ImportFailed) as failure:
            self.store.import_sheets([self.stage("plan.csv", b"\x00\x00;\n")])
        self.assertIn(failure.exception.errors[0]["code"], {"csv-read", "schema", "plan-rows"})
        self.assertEqual(self.csv_files(), files)
        self.assertEqual((self.store.data_dir / "manifest.json").read_bytes(), self.manifest)

    def test_short_dictionary_row_reads_like_openpyxl(self):
        """Строка справочника из одной ячейки: openpyxl добил бы её пустыми, CSV — тоже, без IndexError."""
        with self.paths["Справочник АБМ"].open("rb") as file:
            body = file.read() + "Только триггер\n".encode("utf-8")
        self.store.import_sheets([self.stage("Справочник АБМ.csv", body)])

    def test_pending_upload_survives_neighbour_import(self):
        """Загрузка, ещё не собранная, не теряет файл, когда соседняя закончилась раньше."""
        waiting = self.stage("plan.csv", self.paths["plan"].read_bytes())
        self.store.import_sheets([self.stage("labels.csv", self.paths["labels"].read_bytes())])
        self.assertTrue((self.store.sheets_dir / waiting["file"]).is_file())
        self.store.import_sheets([waiting])
        self.assertEqual(len(self.csv_files()), len(self.paths))

    def test_names_checked_before_body(self):
        with self.assertRaises(ImportFailed) as failure:
            SheetStore.check_names(["plan.csv", "отчёт.xlsx"])
        self.assertEqual(failure.exception.errors[0]["code"], "not-csv")
        with self.assertRaises(ImportFailed):
            SheetStore.check_names(["plan.csv", "plan.CSV"])

    def test_unknown_sheet_is_a_schema_error(self):
        with self.assertRaises(ImportFailed) as failure:
            self.store.import_sheets([self.stage("Лист1.csv", b"a;b\n1;2\n")])
        self.assertEqual(failure.exception.errors[0]["code"], "schema")

    def test_remove_rebuilds_or_keeps_sheet(self):
        result = self.store.remove_sheet("insights")
        self.assertNotIn("insights", [sheet["name"] for sheet in result["sheets"]])
        manifest = (self.store.data_dir / "manifest.json").read_bytes()
        self.assertNotEqual(manifest, self.manifest)
        # Канал без справочника не собирается: лист остаётся, дашборд прежний.
        names = [entry["name"] for entry in self.store.sheets()]
        with self.assertRaises(ImportFailed) as failure:
            self.store.remove_sheet("Справочник АБМ")
        self.assertEqual(failure.exception.errors[0]["code"], "channel-sheet")
        self.assertEqual([entry["name"] for entry in self.store.sheets()], names)
        self.assertEqual((self.store.data_dir / "manifest.json").read_bytes(), manifest)

if __name__ == "__main__":
    unittest.main()
