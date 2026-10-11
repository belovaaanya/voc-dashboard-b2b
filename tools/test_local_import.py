"""Реальная форма выгрузки на синтетических строках: дубли разметки без двойного счёта."""

from dataclasses import replace
from datetime import date
from pathlib import Path
from unittest.mock import patch
import io
import json
import subprocess
import sys
import tempfile
import unittest
from urllib.error import HTTPError, URLError

from openpyxl import Workbook

import check_data as cd
import local_server
import voc_schema as vs
import xlsx_to_json as converter

ROOT = Path(__file__).resolve().parents[1]


def fact(**changes):
    return vs.Rating("АБМ", 2, "synthetic-1", date(2026, 8, 1), None,
                     "АБМ", "Новый сегмент", "Новая операция", 1,
                     "Синтетический комментарий", None, "ФО 1", "Тип 1", "Проблема 1",
                     device_os="Desktop OS", **changes)


class LocalImportTest(unittest.TestCase):
    def extract(self):
        first = fact()
        return vs.Extract([first, replace(first, row=3),
                           replace(first, row=4, domain="ФО 2", problem_type="Тип 2", problem="Проблема 2"),
                           replace(first, row=5, voc_ccode="synthetic-2", mark=5)], {"АБМ": {}},
                          [vs.PlanRow(2, "Отсутствующий канал", None, date(2026, 8, 1), date(2026, 8, 31), 4, 5)], [])

    def test_one_fact_preserves_all_annotations_and_original_extract(self):
        source = self.extract()
        imported = vs.prepare_local(source)
        self.assertEqual(len(source.ratings), 4)
        self.assertEqual(len(imported.ratings), 2)
        self.assertEqual(len(imported.ratings[0].annotations), 2)
        self.assertEqual(cd.voc(imported.ratings), 3)
        self.assertEqual(cd.check_ccode_unique(imported), [])
        self.assertEqual(imported.plan, [])
        rows = converter.build_ratings(imported)
        self.assertEqual([a["problem"] for a in rows[0]["annotations"]], ["Проблема 1", "Проблема 2"])
        self.assertNotIn("annotations", rows[1])
        self.assertEqual(rows[0]["device_os"], "Desktop OS")
        reference = converter.build_reference(imported, converter.find_unmapped(imported))
        self.assertEqual(reference["operations"]["АБМ"]["Новая операция"]["product"], "Без сопоставления")

    def test_conflicting_core_and_text_are_rejected_without_values(self):
        first = fact()
        for key, value in (("mark", 5), ("appeal_date", date(2026, 8, 2)),
                           ("channel", "НИБ"), ("segment", "Другой сегмент"),
                           ("operation_name", "Другая операция"), ("client_comment", "PRIVATE"),
                           ("device_os", "PRIVATE"), ("category", "PRIVATE")):
            with self.subTest(field=key):
                source = vs.Extract([first, replace(first, **{key: value})], {}, [], [])
                with self.assertRaisesRegex(vs.SchemaError, "duplicate-fact-conflict") as error:
                    vs.prepare_local(source)
                self.assertNotIn("PRIVATE", str(error.exception))

    def test_empty_marks_do_not_create_facts_and_empty_book_is_rejected(self):
        first = fact()
        blank = replace(first, mark=None, appeal_date=None, voc_ccode="")
        imported = vs.prepare_local(vs.Extract([first, blank], {"АБМ": {}}, [], []))
        self.assertEqual(imported.ratings, [replace(first, annotations=((first.domain, first.problem_type, first.problem),))])
        with self.assertRaisesRegex(vs.SchemaError, "no-filled-ratings"):
            vs.prepare_local(vs.Extract([blank], {}, [], []))

    def test_invalid_mark_and_sheet_cannot_disappear_in_duplicate(self):
        first = fact()
        for bad in (replace(first, mark=True), replace(first, mark=1.0), replace(first, sheet="Неверный лист")):
            for rows in ([first, bad], [bad, first]):
                with self.subTest(field=bad.sheet, mark_type=type(bad.mark).__name__):
                    with self.assertRaisesRegex(vs.SchemaError, "duplicate-fact-conflict"):
                        vs.prepare_local(vs.Extract(rows, {}, [], []))

    def test_standard_import_also_consolidates_problem_rows(self):
        source = self.extract()
        imported = vs.prepare_import(source)
        self.assertEqual(len(imported.ratings), 2)
        self.assertEqual(len(imported.ratings[0].annotations), 2)
        self.assertEqual(imported.plan, source.plan)
        self.assertTrue(cd.check_required_fields(imported))
        self.assertTrue(cd.check_device_os(imported))

    def test_local_keeps_required_date_id_operation_and_mark_guards(self):
        for key, value in (("appeal_date", None), ("voc_ccode", ""), ("operation_name", "")):
            with self.subTest(field=key):
                source = vs.Extract([replace(fact(), **{key: value})], {"АБМ": {}}, [], [])
                self.assertTrue(cd.check_required_fields(vs.prepare_local(source), local=True))
        invalid = vs.prepare_local(vs.Extract([replace(fact(), mark="5")], {}, [], []))
        self.assertTrue(cd.check_mark_range(invalid))
        with self.assertRaises(converter.ConversionError):
            converter.reject_unrepresentable(invalid)

    def test_cli_local_accepts_export_while_strict_mode_rejects_it(self):
        with tempfile.TemporaryDirectory(prefix="voc-local-import-") as workspace:
            source = Path(workspace) / "synthetic.xlsx"
            out = Path(workspace) / "json"
            book = Workbook()
            sheet = book.active
            sheet.title = "АБМ"
            sheet.append(vs.RATING_COLUMNS)
            for problem in ("Проблема 1", "Проблема 2"):
                sheet.append(["synthetic-1", "2026-08-01", None, "АБМ", "Новый сегмент",
                              "Новая операция", 1, "Синтетический комментарий", None,
                              "ФО", "Тип", problem, None, None, "Desktop OS", None])
            dictionary = book.create_sheet("Справочник АБМ")
            dictionary.append(vs.DICTIONARY_COLUMNS)
            book.save(source)
            book.close()
            def run(script, *args):
                return subprocess.run([sys.executable, str(ROOT / "tools" / script),
                                       "--source", str(source), *args], capture_output=True, text=True)
            self.assertEqual(run("check_data.py", "--safe-report").returncode, 1)
            checked = run("check_data.py", "--local", "--safe-report")
            self.assertEqual(checked.returncode, 0, checked.stderr)
            self.assertIn("import-multiple-annotations", checked.stdout)
            built = run("xlsx_to_json.py", "--local", "--out", str(out))
            self.assertEqual(built.returncode, 0, built.stderr)
            manifest = json.loads((out / "manifest.json").read_text())
            self.assertEqual(manifest["import_profile"], "local")
            ratings_file = next(f["name"] for f in manifest["files"] if f["role"] == "ratings")
            rows = json.loads((out / ratings_file).read_text())
            self.assertEqual(len(rows), 1)
            self.assertEqual(len(rows[0]["annotations"]), 2)
            self.assertNotEqual(run("check_data.py", "--local", "--sample").returncode, 0)


class ExistingServerTest(unittest.TestCase):
    def test_matching_server_is_reused_and_different_content_is_detected(self):
        with tempfile.TemporaryDirectory() as workspace:
            site = Path(workspace)
            (site / "data").mkdir()
            (site / "index.html").write_bytes(b"synthetic-page")
            (site / "data/manifest.json").write_bytes(b"synthetic-manifest")
            with patch.object(local_server, "urlopen", side_effect=[io.BytesIO(b"synthetic-page"), io.BytesIO(b"synthetic-manifest")]):
                self.assertTrue(local_server.existing_server_matches(site, "http://127.0.0.1:8000"))
            with patch.object(local_server, "urlopen", return_value=io.BytesIO(b"different-page")):
                self.assertFalse(local_server.existing_server_matches(site, "http://127.0.0.1:8000"))
            with patch.object(local_server, "urlopen", side_effect=URLError("connection-refused")):
                self.assertIsNone(local_server.existing_server_matches(site, "http://127.0.0.1:8000"))
            with patch.object(local_server, "urlopen", side_effect=HTTPError("http://127.0.0.1:8000", 404, "missing", {}, None)):
                self.assertFalse(local_server.existing_server_matches(site, "http://127.0.0.1:8000"))


if __name__ == "__main__":
    unittest.main()
