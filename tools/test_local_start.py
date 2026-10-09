"""Локальный запуск: остановка при ошибках и конфиденциальный отчёт."""

import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.workbook.defined_name import DefinedName

import voc_schema as vs

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = "PRIVATE-CELL-SENTINEL"


class SafeReportTest(unittest.TestCase):
    def setUp(self):
        self.workspace = tempfile.TemporaryDirectory(prefix="voc-safe-")
        self.addCleanup(self.workspace.cleanup)
        self.source = Path(self.workspace.name) / "source.xlsx"

    def book(self, *, broken=False, bad_labels=False):
        book = Workbook()
        sheet = book.active
        sheet.title = "АБМ"
        sheet.append(vs.RATING_COLUMNS)
        row = [PRIVATE, "2026-08-01", None, "АБМ", "СКБ", "Триггер", 5,
               PRIVATE, PRIVATE, None, None, None, None, None, "and", "1"]
        if broken:
            row[5] = PRIVATE
            row[6] = PRIVATE
            row[14] = PRIVATE
        sheet.append(row)
        if broken:
            sheet.append(row)
        dictionary = book.create_sheet("Справочник АБМ")
        dictionary.append(vs.DICTIONARY_COLUMNS)
        dictionary.append(["Триггер", "КП", "Продукт"])
        if bad_labels:
            labels = book.create_sheet("labels")
            labels.append(vs.LABELS_COLUMNS)
            labels.append([PRIVATE, PRIVATE, PRIVATE])
        book.save(self.source)
        book.close()

    def report(self):
        return subprocess.run(
            [sys.executable, str(ROOT / "tools/check_data.py"),
             "--source", str(self.source), "--safe-report"],
            capture_output=True, text=True, check=False,
        )

    def test_valid_book_passes_without_source_values(self):
        self.book()
        result = self.report()
        self.assertEqual(result.returncode, 0)
        self.assertNotIn(PRIVATE, result.stdout + result.stderr)

    def test_invalid_values_keep_codes_and_hide_values(self):
        self.book(broken=True)
        result = self.report()
        self.assertEqual(result.returncode, 1)
        for code in ("mark-range", "unmapped-trigger", "device-os"):
            self.assertIn("ОШИБКА  " + code, result.stdout)
        self.assertNotIn(PRIVATE, result.stdout + result.stderr)

    def test_schema_exception_hides_cell_text(self):
        self.book(bad_labels=True)
        result = self.report()
        self.assertEqual(result.returncode, 1)
        self.assertIn("ОШИБКА  schema", result.stdout)
        self.assertNotIn(PRIVATE, result.stdout + result.stderr)

    def test_load_failure_has_code_without_traceback(self):
        self.source.write_text(PRIVATE)
        result = self.report()
        self.assertEqual(result.returncode, 1)
        self.assertIn("load-BadZipFile", result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        self.assertNotIn(PRIVATE, result.stdout + result.stderr)

    def test_openpyxl_warning_does_not_disclose_defined_name(self):
        self.book()
        book = load_workbook(self.source)
        book.defined_names.add(DefinedName("_xlnm.Print_Area", localSheetId=0, attr_text=PRIVATE))
        book.save(self.source)
        book.close()
        # Positive control: обычный режим действительно раскрывает sentinel в warning.
        unsafe = subprocess.run([sys.executable, str(ROOT / "tools/check_data.py"),
                                 "--source", str(self.source)], capture_output=True, text=True)
        self.assertIn(PRIVATE, unsafe.stderr)
        result = self.report()
        self.assertEqual(result.returncode, 0)
        self.assertNotIn(PRIVATE, result.stdout + result.stderr)


class LauncherTest(unittest.TestCase):
    def setUp(self):
        self.workspace = tempfile.TemporaryDirectory(prefix="voc-launch-")
        self.addCleanup(self.workspace.cleanup)
        self.root = Path(self.workspace.name) / "project with spaces"
        (self.root / "data").mkdir(parents=True)
        (self.root / ".venv/bin").mkdir(parents=True)
        (self.root / "data/voc-dashboard.xlsx").touch()
        shutil.copyfile(ROOT / "start.sh", self.root / "start.sh")
        self.trace = self.root / "trace"
        self.env = {**os.environ, "VOC_START_TRACE": str(self.trace),
                    "PATH": str(self.root / ".venv/bin") + os.pathsep + os.environ["PATH"],
                    "VOC_CHECK_EXIT": "0", "VOC_CONVERT_EXIT": "0", "VOC_NODE_EXIT": "0"}
        self.stub("python3", """case "$1" in
  tools/check_data.py) exit "$VOC_CHECK_EXIT";;
  tools/xlsx_to_json.py) echo PRIVATE-CELL-SENTINEL; exit "$VOC_CONVERT_EXIT";;
esac
exit 0
""")
        self.stub("node", "echo PRIVATE-CELL-SENTINEL\nexit \"$VOC_NODE_EXIT\"\n")

    def stub(self, name, code):
        script = self.root / ".venv/bin" / name
        script.write_text('#!/bin/sh\nprintf "%s\\n" "$*" >> "$VOC_START_TRACE"\n' + code)
        script.chmod(0o755)

    def launch(self):
        return subprocess.run(["bash", str(self.root / "start.sh")], cwd=self.workspace.name,
                              env=self.env, stdin=subprocess.DEVNULL,
                              capture_output=True, text=True, timeout=10, check=False)

    def test_launch_uses_project_book_without_input(self):
        result = self.launch()
        self.assertEqual(result.returncode, 0)
        trace = self.trace.read_text()
        self.assertIn("--source data/voc-dashboard.xlsx --local --safe-report", trace)
        self.assertIn("--source data --out dist/anomalies", trace)
        self.assertIn("tools/local_server.py", trace)
        self.assertNotIn(PRIVATE, result.stdout + result.stderr)

    def test_each_pipeline_failure_stops_later_steps(self):
        for variable, forbidden in (("VOC_CHECK_EXIT", "tools/xlsx_to_json.py"),
                                    ("VOC_CONVERT_EXIT", "--source data --out"),
                                    ("VOC_NODE_EXIT", "tools/local_server.py")):
            with self.subTest(step=variable):
                self.env[variable] = "23"
                self.trace.unlink(missing_ok=True)
                result = self.launch()
                self.assertEqual(result.returncode, 23)
                self.assertNotIn(forbidden, self.trace.read_text())
                self.assertIn("код 23", result.stderr)
                self.assertNotIn(PRIVATE, result.stdout + result.stderr)
                self.env[variable] = "0"

    def test_missing_book_stops_before_environment_changes(self):
        (self.root / "data/voc-dashboard.xlsx").unlink()
        result = self.launch()
        self.assertEqual(result.returncode, 1)
        self.assertIn("source-missing", result.stderr)
        self.assertFalse(self.trace.exists())


if __name__ == "__main__":
    unittest.main()
