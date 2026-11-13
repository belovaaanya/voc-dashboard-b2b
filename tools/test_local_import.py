"""Реальная форма выгрузки на синтетических строках: дубли разметки без двойного счёта."""

from dataclasses import replace
from datetime import date
from pathlib import Path
from unittest.mock import patch
import gc
import io
import json
import os
import pickle
import subprocess
import sys
import tempfile
import unittest
import zipfile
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

    def test_markup_keeps_problem_id_and_quote_per_annotation(self):
        """Разметка с problem_id: ключ и область — в ratings, цитата каждой проблематики — в verbatim по problem_id."""
        first = replace(fact(problem_id="P1"), problem="Проблематика А", problem_final="Проблематика А", domain_final="ФО итог",
                        quote="Цитата 1", quote_source="комментарий")
        rows = [first,
                # Вторая строка той же проблематики (другая формулировка, другая цитата) — та же метка проблематики
                replace(first, row=3, problem="Другая формулировка", quote="Цитата 2"),
                # Та же метка, другая цитата — не вторая метка и не «несколько проблем»
                replace(first, row=6, quote="Цитата 3"),
                replace(first, row=4, problem="Проблематика Б", problem_id="P2", problem_final="Проблематика Б",
                        domain_final="ФО 1", quote="Фрагмент", quote_source=" Экспертиза "),
                replace(first, row=5, voc_ccode="synthetic-2", problem_id=None, problem_final=None, domain_final=None,
                        quote=None, quote_source=None)]
        for local in (True, False):
            imported = vs.prepare_import(vs.Extract(rows, {"АБМ": {}}, [], []), local=local)
            self.assertEqual(imported.resolved_conflicts, 0, "цитата и формулировка — разметка, а не расхождение факта")
            self.assertEqual(len(imported.ratings[0].annotations), 3)
        ratings = converter.build_ratings(imported)
        self.assertEqual(ratings[0]["problem_id"], "P1")
        self.assertNotIn("problem_final", ratings[0], "название совпадает с problem — не дублируется")
        self.assertEqual(ratings[0]["domain_final"], "ФО итог")
        self.assertEqual([a.get("problem_id") for a in ratings[0]["annotations"]], ["P1", "P1", "P2"])
        self.assertEqual(ratings[0]["annotations"][1]["problem_final"], "Проблематика А")
        self.assertNotIn("domain_final", ratings[0]["annotations"][2], "область совпадает с domain")
        self.assertNotIn("problem_id", ratings[1], "без problem_id — прежний вид")
        self.assertNotIn("quote", ratings[0])
        items = converter.build_verbatim(imported)["items"]
        self.assertEqual(items["synthetic-1"]["quotes"], {"P1": {"text": "Цитата 1"}, "P2": {"text": "Фрагмент", "expertise": True}})
        self.assertNotIn("quotes", items["synthetic-2"])

    def test_conflicting_core_and_text_are_rejected_without_values(self):
        first = fact()
        for key, value in (("mark", 5), ("appeal_date", date(2026, 8, 2)),
                           ("channel", "НИБ"), ("operation_name", "Другая операция")):
            with self.subTest(field=key):
                source = vs.Extract([first, replace(first, **{key: value})], {}, [], [])
                with self.assertRaisesRegex(vs.SchemaError, "duplicate-fact-conflict"):
                    vs.prepare_local(source)

    def test_local_picks_one_stable_version_for_conflicting_dimensions_and_text(self):
        first = fact()
        other = replace(first, voc_ccode="другой-код")
        for key, value in (("segment", "Другой сегмент"), ("role", "Другая роль"),
                           ("client_comment", "PRIVATE"), ("device_os", "PRIVATE"), ("category", "PRIVATE")):
            with self.subTest(field=key):
                source = vs.Extract([first, replace(first, **{key: value}), other], {}, [], [])
                imported = vs.prepare_local(source)
                self.assertEqual([rating.voc_ccode for rating in imported.ratings], [first.voc_ccode, "другой-код"])
                self.assertIn(getattr(imported.ratings[0], key), (getattr(first, key), value))
                self.assertEqual(imported.resolved_conflicts, 1)
                self.assertIn("import-conflicts-resolved", imported.import_warnings)
                self.assertEqual(vs.prepare_local(source).ratings, imported.ratings)
                with self.assertRaisesRegex(vs.SchemaError, "duplicate-fact-conflict") as error:
                    vs.prepare_import(source)
                self.assertNotIn("PRIVATE", str(error.exception))

    def test_version_choice_reaches_both_versions(self):
        rows = [replace(fact(), voc_ccode=f"code-{index}") for index in range(20)]
        picked = {vs._pick_version([row, replace(row, segment="Другой сегмент")]).segment for row in rows}
        self.assertEqual(picked, {rows[0].segment, "Другой сегмент"})

    def test_empty_marks_do_not_create_facts_and_empty_book_is_rejected(self):
        first = fact()
        blank = replace(first, mark=None, appeal_date=None, voc_ccode="")
        imported = vs.prepare_local(vs.Extract([first, blank], {"АБМ": {}}, [], []))
        self.assertEqual(imported.ratings, [replace(first, annotations=(first.annotation,))])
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


class ParseCacheTest(unittest.TestCase):
    def setUp(self):
        workspace = tempfile.TemporaryDirectory(prefix="voc-parse-cache-")
        self.addCleanup(workspace.cleanup)
        self.root = Path(workspace.name)
        self.source = self.root / "book.xlsx"
        self.cache = self.root / "cache"
        self.save_book("Комментарий 1")

    def save_book(self, comment):
        book = Workbook()
        sheet = book.active
        sheet.title = "АБМ"
        sheet.append(vs.RATING_COLUMNS)
        sheet.append(["code-1", "2026-08-01", None, "АБМ", "Сегмент", "Операция", 5, comment, None,
                      "ФО", "Тип", "Проблема", None, None, "and", None])
        book.create_sheet("Справочник АБМ").append(vs.DICTIONARY_COLUMNS)
        book.save(self.source)
        book.close()

    def load(self, **options):
        """Результат и число разборов книги: кэш проверяется по факту чтения, а не по файлу."""
        with patch.object(vs, "read_extract", side_effect=vs.read_extract) as parsed:
            extract = vs.load(self.source, **{"local": True, "cache_dir": self.cache, **options})
        return extract, parsed.call_count

    def test_second_load_does_not_parse_and_equals_first(self):
        plain = vs.load(self.source, local=True)
        first, parsed = self.load()
        self.assertEqual(parsed, 1)
        second, parsed = self.load()
        self.assertEqual(parsed, 0)
        self.assertEqual(second, first)
        self.assertEqual(second, plain)
        self.assertIs(type(second.ratings[0].mark), int)

    def test_changed_book_is_parsed_again_and_replaces_old_copy(self):
        self.load()
        self.save_book("Комментарий 2")
        extract, parsed = self.load()
        self.assertEqual(parsed, 1)
        self.assertEqual(extract.ratings[0].client_comment, "Комментарий 2")
        self.assertEqual([path.name for path in self.cache.iterdir()], [vs.CACHE_FILE])
        self.assertEqual(self.load()[1], 0)

    def test_same_time_with_other_content_is_not_a_hit(self):
        self.load()
        stat = self.source.stat()
        self.save_book("Комментарий 2")
        os.utime(self.source, ns=(stat.st_atime_ns, stat.st_mtime_ns))
        extract, parsed = self.load()
        self.assertEqual((extract.ratings[0].client_comment, parsed), ("Комментарий 2", 1))

    def test_profile_and_parser_code_invalidate(self):
        self.load()
        self.assertEqual(self.load(local=False)[1], 1)
        self.assertEqual(self.load(local=True)[1], 1)
        real_read = Path.read_bytes
        def other_code(path):
            return b"other parser" if Path(path).name == "voc_schema.py" else real_read(path)
        with patch.object(Path, "read_bytes", other_code):
            self.assertEqual(self.load()[1], 1)

    def test_broken_cache_is_a_miss_and_gets_rewritten(self):
        expected, _ = self.load()
        for broken in (b"", b"not a pickle", pickle.dumps("wrong-key")):
            with self.subTest(body=broken[:12]):
                (self.cache / vs.CACHE_FILE).write_bytes(broken)
                extract, parsed = self.load()
                self.assertEqual((extract, parsed), (expected, 1))
                self.assertEqual(self.load()[1], 0)
        key = vs._cache_key(self.source, True)
        (self.cache / vs.CACHE_FILE).write_bytes(pickle.dumps(key) + pickle.dumps("not an extract"))
        self.assertEqual(self.load(), (expected, 1))

    def test_failed_cache_write_keeps_result(self):
        self.cache.write_text("файл на месте каталога")
        extract, parsed = self.load()
        self.assertEqual((len(extract.ratings), parsed), (1, 1))
        self.assertEqual(self.cache.read_text(), "файл на месте каталога")

    def test_cache_file_is_private_and_failure_is_not_cached(self):
        self.load()
        self.assertEqual((self.cache / vs.CACHE_FILE).stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.cache.stat().st_mode & 0o777, 0o700)
        self.source.write_text("не книга")
        for _ in range(2):
            with self.assertRaises(zipfile.BadZipFile):
                vs.load(self.source, local=True, cache_dir=self.cache)

    def test_old_copy_does_not_outlive_emptied_or_deleted_book(self):
        self.load()
        book = Workbook()
        book.active.title = "plan"
        book.active.append(vs.PLAN_COLUMNS)
        book.save(self.source)
        book.close()
        with self.assertRaises(vs.SchemaError):
            vs.load(self.source, local=True, cache_dir=self.cache)
        self.assertEqual(list(self.cache.iterdir()), [])
        self.save_book("Комментарий 1")
        self.load()
        self.source.unlink()
        with self.assertRaises(FileNotFoundError):
            vs.load(self.source, local=True)
        with self.assertRaises(FileNotFoundError):
            vs.load(self.source, local=True, cache_dir=self.cache)
        self.assertEqual(list(self.cache.iterdir()), [])

    def test_interrupted_write_leaves_no_private_copy(self):
        for error in (KeyboardInterrupt, OSError):
            with self.subTest(error=error.__name__), patch.object(vs.pickle, "dump", side_effect=error):
                try:
                    self.load()
                except KeyboardInterrupt:
                    pass
                self.assertEqual(list(self.cache.iterdir()), [])

    def test_failed_replace_keeps_old_copy_whole(self):
        self.load()
        before = (self.cache / vs.CACHE_FILE).read_bytes()
        self.save_book("Комментарий 2")
        with patch.object(vs.os, "replace", side_effect=OSError):
            self.assertEqual(self.load()[1], 1)
        self.assertEqual((self.cache / vs.CACHE_FILE).read_bytes(), before)
        self.assertEqual([path.name for path in self.cache.iterdir()], [vs.CACHE_FILE])

    def test_book_swapped_during_parse_is_not_stored_under_old_key(self):
        def swap(workbook, *, local):
            extract = parse(workbook, local=local)
            self.save_book("Комментарий 2")
            return extract
        parse = vs.read_extract
        with patch.object(vs, "read_extract", side_effect=swap):
            vs.load(self.source, local=True, cache_dir=self.cache)
        self.assertFalse((self.cache / vs.CACHE_FILE).exists())
        self.assertEqual(self.load()[0].ratings[0].client_comment, "Комментарий 2")

    def test_runtime_versions_invalidate(self):
        before = vs._cache_key(self.source, True)
        with patch.object(vs.sys, "version_info", (0, 0, 0)):
            self.assertNotEqual(vs._cache_key(self.source, True), before)
        with patch("openpyxl.__version__", "0"):
            self.assertNotEqual(vs._cache_key(self.source, True), before)

    def test_both_cli_steps_read_the_cache(self):
        """Метка в кэше видна в выводе: шаг взял данные из кэша, а не прочитал книгу."""
        extract = vs.load(self.source, local=True)
        extract.ratings[0] = replace(extract.ratings[0], segment="ИЗ-КЭША", client_comment="ИЗ-КЭША")
        extract.ratings.append(replace(extract.ratings[0], voc_ccode="только-в-кэше"))
        vs._write_cache(self.cache, vs._cache_key(self.source, True), extract)
        out = self.root / "json"
        built = subprocess.run([sys.executable, str(ROOT / "tools/xlsx_to_json.py"), "--source", str(self.source),
                                "--local", "--out", str(out), "--cache-dir", str(self.cache)], capture_output=True, text=True)
        self.assertEqual(built.returncode, 0, built.stderr)
        self.assertIn("ИЗ-КЭША", "".join(path.read_text(encoding="utf-8") for path in out.glob("ratings.*.json")))
        def check(*args):
            return subprocess.run([sys.executable, str(ROOT / "tools/check_data.py"), "--source", str(self.source),
                                   "--local", *args], capture_output=True, text=True).stdout
        self.assertIn(": 1 оценок", check())
        self.assertIn(": 2 оценок", check("--cache-dir", str(self.cache)))

    def test_gc_state_is_restored(self):
        self.load()
        self.assertTrue(gc.isenabled())
        self.source.write_text("не книга")
        with self.assertRaises(zipfile.BadZipFile):
            vs.load(self.source, local=True)
        self.assertTrue(gc.isenabled())

    def test_cli_steps_give_same_result_as_without_cache(self):
        def run(script, *args):
            return subprocess.run([sys.executable, str(ROOT / "tools" / script), "--source", str(self.source),
                                   "--local", *args], capture_output=True, text=True)
        def files(folder):
            return {path.name: path.read_bytes() for path in folder.iterdir() if path.name != "manifest.json"}
        cached = ("--cache-dir", str(self.cache))
        plain_check = run("check_data.py", "--safe-report")
        self.assertEqual(plain_check.returncode, 0, plain_check.stderr)
        first_check = run("check_data.py", "--safe-report", *cached)
        written = (self.cache / vs.CACHE_FILE).stat().st_mtime_ns
        second_check = run("check_data.py", "--safe-report", *cached)
        self.assertEqual((first_check.stdout, second_check.stdout), (plain_check.stdout, plain_check.stdout))
        self.assertEqual(run("xlsx_to_json.py", "--out", str(self.root / "plain")).returncode, 0)
        self.assertEqual(run("xlsx_to_json.py", "--out", str(self.root / "cached"), *cached).returncode, 0)
        self.assertEqual((self.cache / vs.CACHE_FILE).stat().st_mtime_ns, written)
        self.assertEqual(files(self.root / "cached"), files(self.root / "plain"))

    def test_start_script_cache_is_ignored_by_git(self):
        result = subprocess.run(["git", "-C", str(ROOT), "check-ignore", "-q", f"data/local/.cache/{vs.CACHE_FILE}"])
        self.assertEqual(result.returncode, 0)
        self.assertIn("CACHE_DIR=data/local/.cache", (ROOT / "start.sh").read_text(encoding="utf-8"))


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
