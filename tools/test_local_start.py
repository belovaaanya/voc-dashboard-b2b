"""Локальный запуск: остановка при ошибках и конфиденциальный отчёт."""

import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from openpyxl import Workbook, load_workbook
from openpyxl.workbook.defined_name import DefinedName

import llm_gateway
import local_server
import voc_schema as vs

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = "PRIVATE-CELL-SENTINEL"
STUBS = {
    "python3": """case "$1" in
  tools/check_data.py) exit "$VOC_CHECK_EXIT";;
  tools/xlsx_to_json.py) echo PRIVATE-CELL-SENTINEL; exit "$VOC_CONVERT_EXIT";;
  tools/llm_gateway.py) [ -z "$VOC_LLM_EXIT" ] || exit "$VOC_LLM_EXIT"; echo "${VOC_LLM_STATE:-off}";;
esac
exit 0
""",
    "node": 'echo PRIVATE-CELL-SENTINEL\nexit "$VOC_NODE_EXIT"\n',
}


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
        row = [PRIVATE, "2026-08-01", None, "АБМ", "СБ", "Триггер", 5,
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
    @classmethod
    def setUpClass(cls):
        # macOS проверяет новый исполняемый файл при первом запуске: заглушки общие и запускаются заранее, вне таймаута.
        stubs = tempfile.TemporaryDirectory(prefix="voc-stubs-")
        cls.addClassCleanup(stubs.cleanup)
        cls.stubs = Path(stubs.name)
        for name, code in STUBS.items():
            script = cls.stubs / name
            script.write_text('#!/bin/sh\nprintf "%s\\n" "$*" >> "$VOC_START_TRACE"\n' + code)
            script.chmod(0o755)
            subprocess.run([script], env={**os.environ, "VOC_START_TRACE": os.devnull, "VOC_NODE_EXIT": "0"},
                           capture_output=True, check=True)

    def setUp(self):
        self.workspace = tempfile.TemporaryDirectory(prefix="voc-launch-")
        self.addCleanup(self.workspace.cleanup)
        self.root = Path(self.workspace.name) / "project with spaces"
        (self.root / "data").mkdir(parents=True)
        (self.root / ".venv/bin").mkdir(parents=True)
        (self.root / "data/voc-dashboard.xlsx").touch()
        shutil.copyfile(ROOT / "start.sh", self.root / "start.sh")
        self.trace = self.root / "trace"
        # GIT_* из pre-commit направили бы git песочницы в репозиторий проекта.
        self.env = {**{k: v for k, v in os.environ.items() if not k.startswith("GIT_")},
                    "VOC_START_TRACE": str(self.trace),
                    "PATH": str(self.root / ".venv/bin") + os.pathsep + os.environ["PATH"],
                    "VOC_CHECK_EXIT": "0", "VOC_CONVERT_EXIT": "0", "VOC_NODE_EXIT": "0",
                    "VOC_LLM_EXIT": ""}
        for name in STUBS:
            (self.root / ".venv/bin" / name).symlink_to(self.stubs / name)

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

    def test_local_book_takes_priority_over_synthetic(self):
        (self.root / "data/local").mkdir()
        (self.root / "data/local/voc-dashboard.xlsx").touch()
        result = self.launch()
        self.assertEqual(result.returncode, 0)
        trace = self.trace.read_text()
        self.assertIn("--source data/local/voc-dashboard.xlsx --local --safe-report", trace)
        self.assertIn("--source data/local/voc-dashboard.xlsx --local --out site/data", trace)
        self.assertEqual(trace.count("--cache-dir data/local/.cache"), 2)
        self.assertNotIn("--source data/voc-dashboard.xlsx", trace)
        self.assertIn("локальная выгрузка", result.stdout)
        # Positive control: без локальной книги снова синтетика.
        (self.root / "data/local/voc-dashboard.xlsx").unlink()
        self.trace.unlink()
        result = self.launch()
        self.assertIn("--source data/voc-dashboard.xlsx --local --safe-report", self.trace.read_text())
        self.assertIn("синтетика", result.stdout)

    def test_csv_fragments_take_priority_over_book(self):
        (self.root / "data/local/csv").mkdir(parents=True)
        (self.root / "data/local/voc-dashboard.xlsx").touch()
        # Каталог без CSV источником не считается.
        (self.root / "data/local/csv/заметка.txt").touch()
        (self.root / "data/local/csv/~$АБМ.csv").touch()
        (self.root / "data/local/csv/.АБМ.csv").touch()
        self.launch()
        self.assertIn("--source data/local/voc-dashboard.xlsx", self.trace.read_text())
        self.trace.unlink()
        (self.root / "data/local/csv/АБМ__2026-11.CSV").touch()
        result = self.launch()
        self.assertEqual(result.returncode, 0)
        trace = self.trace.read_text()
        self.assertIn("--source data/local/csv --local --safe-report --cache-dir data/local/.cache", trace)
        self.assertIn("--source data/local/csv --local --out site/data --cache-dir data/local/.cache", trace)
        self.assertNotIn("voc-dashboard.xlsx", trace)
        self.assertIn("CSV-фрагменты", result.stdout)

    def test_local_book_alone_is_enough(self):
        (self.root / "data/voc-dashboard.xlsx").unlink()
        (self.root / "data/local").mkdir()
        (self.root / "data/local/voc-dashboard.xlsx").touch()
        result = self.launch()
        self.assertEqual(result.returncode, 0)
        self.assertIn("--source data/local/voc-dashboard.xlsx", self.trace.read_text())

    def test_hook_path_is_set_once_in_git_checkout(self):
        def git(*args):
            return subprocess.run(["git", "-C", str(self.root), *args],
                                  capture_output=True, text=True, check=False, env=self.env)
        git("init", "-q")
        # Без .githooks/pre-commit хук не подключается.
        self.launch()
        self.assertEqual(git("config", "--get", "core.hooksPath").stdout.strip(), "")
        (self.root / ".githooks").mkdir()
        (self.root / ".githooks/pre-commit").touch()
        result = self.launch()
        self.assertEqual(git("config", "--get", "core.hooksPath").stdout.strip(), ".githooks")
        self.assertIn("подключён хук", result.stdout)
        # Свой hooksPath пользователя не перезаписывается.
        git("config", "core.hooksPath", "custom-hooks")
        result = self.launch()
        self.assertEqual(git("config", "--get", "core.hooksPath").stdout.strip(), "custom-hooks")
        self.assertNotIn("подключён хук", result.stdout)

    def test_missing_book_stops_before_environment_changes(self):
        (self.root / "data/voc-dashboard.xlsx").unlink()
        result = self.launch()
        self.assertEqual(result.returncode, 1)
        self.assertIn("source-missing", result.stderr)
        self.assertFalse(self.trace.exists())


    def test_launch_reports_llm_state_and_env_file_without_secret(self):
        result = self.launch()
        self.assertEqual(result.returncode, 0)
        self.assertIn("tools/llm_gateway.py --status", self.trace.read_text())
        for name in ("выключена", "SYSTEM_ID", "AUTH_TOKEN", "LLM_API_URL", ".env"):
            self.assertIn(name, result.stdout)
        self.env.update({"AUTH_TOKEN": "SECRET-SENTINEL", "SYSTEM_ID": "SECRET-SENTINEL"})
        for state, text in (("on", "включена, настройки из .env"), ("on-noverify", "LLM_VERIFY_TLS=0")):
            with self.subTest(state=state):
                self.env["VOC_LLM_STATE"] = state
                result = self.launch()
                self.assertIn(text, result.stdout)
                self.assertNotIn("SECRET-SENTINEL", result.stdout + result.stderr)

    def test_failed_status_check_keeps_launch_going(self):
        self.env["VOC_LLM_EXIT"] = "1"
        result = self.launch()
        self.assertEqual(result.returncode, 0)
        self.assertIn("tools/local_server.py", self.trace.read_text())
        self.assertIn("выключена", result.stdout)

    def test_no_llm_sdk_dependency(self):
        self.assertFalse((ROOT / "tools/requirements-llm.txt").exists())
        for name in ("start.sh", "tools/requirements.txt", "tools/local_server.py", "tools/llm_gateway.py"):
            with self.subTest(file=name):
                self.assertNotIn("anthropic", (ROOT / name).read_text().lower())


PAYLOAD = {
    "channel": "АБМ",
    "period": {"from": "2026-05-01", "to": "2026-05-31"},
    "filters": [{"dimension": "Сегменты", "values": ["ММБ"]}],
    "voc": {"current": 4.1, "previous": 4.3, "ratings": 120},
    "anomalies": [{"date": "2026-05-04", "direction": "below", "tone": "negative", "dimension": "Триггеры",
                   "item": "Отправка платежа", "value": 3.2, "delta": -0.8, "streak": 2}],
    "antidrivers": [{"name": "Отправка платежа", "damage": -0.21, "contribution": -0.1, "voc": 3.9, "ratings": 40}],
    "drivers": [{"name": "Выписка", "contribution": 0.05, "voc": 4.8}],
}
ANSWER = {"antidriver": {"name": "Отправка платежа", "why": "Наибольший ущерб VOC"}, "driver": None, "summary": "VOC снизился"}


class ConclusionEndpointTest(unittest.TestCase):
    def setUp(self):
        site = tempfile.TemporaryDirectory(prefix="voc-site-")
        self.addCleanup(site.cleanup)
        Path(site.name, "index.html").write_text("synthetic-page")
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), partial(local_server.QuietHandler, directory=site.name))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        self.calls = []
        self.answer = json.dumps(ANSWER)
        self.output = io.StringIO()
        for patcher in (patch.dict(os.environ, {"SYSTEM_ID": "system-SECRET-SENTINEL",
                                                "AUTH_TOKEN": "token-SECRET-SENTINEL",
                                                "LLM_API_URL": "https://gateway.invalid/v1/chat/completions"}),
                        patch.object(llm_gateway, "ENV_FILE", Path(site.name) / "missing.env"),
                        patch.object(local_server, "request_conclusion", side_effect=self.upstream),
                        contextlib.redirect_stdout(self.output), contextlib.redirect_stderr(self.output)):
            patcher.__enter__()
            self.addCleanup(patcher.__exit__, None, None, None)

    def upstream(self, payload, config, cancelled):
        self.calls.append((payload, config))
        self.assertFalse(cancelled())
        if isinstance(self.answer, Exception):
            raise self.answer
        return llm_gateway.parse_answer(self.answer)

    def post(self, body, content_type="application/json", headers=None):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        request = Request(f"{self.url}/api/conclusion", data=data, method="POST",
                          headers={"Content-Type": content_type, **(headers or {})})
        try:
            with urlopen(request, timeout=5) as response:
                return response.status, json.loads(response.read())
        except HTTPError as error:
            return error.code, json.loads(error.read())

    def test_local_site_confirms_developer_mode(self):
        """J-?: локальный сайт явно отвечает, что он в режиме разработчика; приложение такого адреса не знает."""
        self.assertEqual(json.loads(self.get("api/developer")), {"developer": True})

    def get(self, name, headers=None):
        with urlopen(Request(f"{self.url}/{name}", headers=headers or {}), timeout=5) as response:
            return response.read()

    def test_local_static_files_are_not_cached(self):
        with urlopen(f"{self.url}/index.html", timeout=5) as response:
            self.assertEqual(response.headers.get("Cache-Control"), "no-store")
            self.assertEqual(response.read(), b"synthetic-page")

    def assert_private(self, text):
        self.assertNotIn("SECRET-SENTINEL", text)
        self.assertNotIn("Отправка платежа", text)
        self.assertNotIn("\\u041e", text)

    def test_valid_payload_returns_schema_answer_and_keeps_static_files(self):
        self.assertEqual(self.post(PAYLOAD), (200, ANSWER))
        payload, config = self.calls[0]
        self.assertEqual(payload, PAYLOAD)
        self.assertEqual((config["SYSTEM_ID"], config["AUTH_TOKEN"]), ("system-SECRET-SENTINEL", "token-SECRET-SENTINEL"))
        self.assertTrue(config["ENABLED"])
        self.assertEqual(self.get("index.html"), b"synthetic-page")
        self.assertEqual(json.loads(self.get("api/conclusion")), {"available": True})
        self.assert_private(self.output.getvalue())

    def test_foreign_host_or_origin_is_forbidden(self):
        port = self.server.server_port
        forged = ({"Host": f"evil.example:{port}"}, {"Origin": "http://evil.example"},
                  {"Origin": f"http://localhost:{port + 1}"})
        for headers in forged:
            with self.subTest(headers=headers):
                self.assertEqual(self.post(PAYLOAD, headers=headers), (403, {"error": "forbidden"}))
                with self.assertRaises(HTTPError) as caught:
                    self.get("index.html", headers=headers)
                self.assertEqual(caught.exception.code, 403)
        self.assertEqual(self.calls, [])
        # Positive control: оба своих имени и свой Origin проходят.
        for host in (f"127.0.0.1:{port}", f"localhost:{port}"):
            headers = {"Host": host, "Origin": f"http://{host}"}
            self.assertEqual(self.post(PAYLOAD, headers=headers)[0], 200)
            self.assertEqual(self.get("index.html", headers=headers), b"synthetic-page")

    def test_missing_setting_is_unavailable_without_upstream_call(self):
        for name in ("SYSTEM_ID", "AUTH_TOKEN", "LLM_API_URL"):
            with self.subTest(missing=name), patch.dict(os.environ, {name: ""}):
                self.assertEqual(json.loads(self.get("api/conclusion")), {"available": False})
                self.assertEqual(self.post(PAYLOAD), (503, {"error": "llm-unavailable"}))
        self.assertEqual(self.calls, [])

    def test_bad_bodies_are_rejected_before_upstream(self):
        long_text = {**PAYLOAD, "antidrivers": [{"name": "x" * 301}]}
        nested = {**PAYLOAD, "anomalies": [{"comment": {"text": "PRIVATE"}}]}
        extra = {**PAYLOAD, "comments": ["PRIVATE"]}
        unknown_field = {**PAYLOAD, "antidrivers": [{"name": "A", "comment": "PRIVATE"}]}
        text_in_number = {**PAYLOAD, "drivers": [{"name": "A", "contribution": "PRIVATE"}]}
        for body in (b"not json", b"[]", json.dumps({**PAYLOAD, "period": {"from": "x"}}).encode(),
                     json.dumps(long_text).encode(), json.dumps(nested).encode(), json.dumps(extra).encode(),
                     json.dumps({**PAYLOAD, "anomalies": [{}] * 51}).encode(),
                     json.dumps(unknown_field).encode(), json.dumps(text_in_number).encode(),
                     json.dumps({**PAYLOAD, "period": {"from": "2026-13-01", "to": "2026-05-31"}}).encode(),
                     json.dumps({**PAYLOAD, "period": {"from": "01.05.2026", "to": "2026-05-31"}}).encode()):
            with self.subTest(body=body[:40]):
                self.assertEqual(self.post(body), (400, {"error": "bad-request"}))
        self.assertEqual(self.post(PAYLOAD, content_type="text/plain")[0], 415)
        self.assertEqual(self.post(b" " * (local_server.MAX_BODY_BYTES + 1))[0], 413)
        self.assertEqual(self.calls, [])
        # Positive control: тот же валидатор пропускает корректное тело.
        self.assertEqual(self.post(PAYLOAD)[0], 200)

    def test_upstream_failures_are_502_without_data(self):
        for answer in ("not json", json.dumps({"antidriver": {"name": "A"}, "driver": None, "summary": ""}),
                       json.dumps({**ANSWER, "extra": "x"}), llm_gateway.UpstreamFailed("Отправка платежа"),
                       RuntimeError("Отправка платежа SECRET-SENTINEL")):
            with self.subTest(answer=str(answer)[:30]):
                self.answer = answer
                status, body = self.post(PAYLOAD)
                self.assertEqual((status, body), (502, {"error": "llm-failed"}))
        self.assert_private(self.output.getvalue())

    def test_driver_may_be_null_or_object(self):
        self.answer = json.dumps({**ANSWER, "driver": {"name": "Выписка", "why": "Рост вклада"}})
        self.assertEqual(self.post(PAYLOAD)[1]["driver"]["name"], "Выписка")


if __name__ == "__main__":
    unittest.main()
