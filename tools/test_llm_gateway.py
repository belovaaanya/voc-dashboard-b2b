"""LLM-шлюз «Главного вывода» (`R-52`) против локальной заглушки OpenAI-совместимого API."""

import contextlib
import io
import json
import os
import ssl
import subprocess
import sys
import tempfile
import socket
import threading
import time
import unittest
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import llm_gateway as gw
import local_server

ROOT = Path(__file__).resolve().parents[1]
SYSTEM = "system-SECRET-SENTINEL"
TOKEN = "token-SECRET-SENTINEL"
PAYLOAD = {"channel": "АБМ", "period": {"from": "2026-05-01", "to": "2026-05-31"},
           "antidrivers": [{"name": "Отправка платежа", "damage": -0.2, "voc": 3.9, "ratings": 40}],
           "drivers": [{"name": "Выписка", "contribution": 0.05}]}
ANSWER = {"antidriver": {"name": "Отправка платежа", "why": "Наибольший ущерб"}, "driver": None, "summary": "VOC снизился"}
PROXIES = ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy")


def completion(content):
    return 200, {"choices": [{"message": {"role": "assistant", "content": content}}]}


class Gateway:
    """Отвечает по очереди из `replies`; каждый запрос записывается с заголовками и телом."""

    def __init__(self, test):
        self.replies = []
        self.requests = []
        gateway = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                gateway.requests.append({"headers": dict(self.headers), "body": body, "path": self.path})
                code, reply, *extra = gateway.replies.pop(0) if gateway.replies else (500, {"error": "empty"})
                if code == "drip":
                    self.drip(reply)
                    return
                data = json.dumps(reply).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                for name, value in (extra[0] if extra else {}).items():
                    self.send_header(name, value)
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                gateway.requests.append({"headers": dict(self.headers), "body": None, "path": self.path})
                self.send_error(405)

            def drip(self, seconds):
                """Байт каждые 0.1 с: таймаут на операцию сокета так и не срабатывает."""
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", "100000")
                self.end_headers()
                stop = time.monotonic() + seconds
                with contextlib.suppress(OSError):
                    while time.monotonic() < stop:
                        self.wfile.write(b" ")
                        self.wfile.flush()
                        time.sleep(0.1)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        test.addCleanup(self.server.server_close)
        test.addCleanup(self.server.shutdown)
        self.url = f"http://127.0.0.1:{self.server.server_port}/v1/chat/completions"

    def models(self):
        return [request["body"]["model"] for request in self.requests]


class GatewayTestCase(unittest.TestCase):
    def setUp(self):
        self.gateway = Gateway(self)
        self.sleeps = []
        self.workspace = tempfile.TemporaryDirectory(prefix="voc-llm-")
        self.addCleanup(self.workspace.cleanup)
        environ = {key: value for key, value in os.environ.items() if key not in PROXIES}
        environ.update({"SYSTEM_ID": SYSTEM, "AUTH_TOKEN": TOKEN, "LLM_API_URL": self.gateway.url, "NO_PROXY": "*"})
        for patcher in (patch.dict(os.environ, environ, clear=True),
                        patch.object(gw, "ENV_FILE", Path(self.workspace.name) / "missing.env"),
                        patch.object(gw, "_sleep", side_effect=self.sleeps.append)):
            patcher.start()
            self.addCleanup(patcher.stop)

    def ask(self, **changes):
        return gw.request_conclusion(PAYLOAD, {**gw.load_config(), **changes})


class RequestTest(GatewayTestCase):
    def test_request_mirrors_customer_call(self):
        self.gateway.replies = [completion(json.dumps(ANSWER))]
        self.assertEqual(self.ask(), ANSWER)
        [request] = self.gateway.requests
        headers = {key.lower(): value for key, value in request["headers"].items()}
        self.assertEqual(headers["systemid"], SYSTEM)
        self.assertEqual(headers["authorization"], f"Bearer {TOKEN}")
        self.assertEqual(headers["content-type"], "application/json")
        body = request["body"]
        self.assertEqual(set(body), {"model", "messages", "temperature", "max_tokens"})
        self.assertEqual((body["model"], body["temperature"], body["max_tokens"]), ("gpt-oss-120b", 0.3, 4000))
        [message] = body["messages"]
        self.assertEqual(message["role"], "user")
        self.assertTrue(message["content"].startswith(gw.INSTRUCTIONS))
        self.assertEqual(json.loads(message["content"][len(gw.INSTRUCTIONS):]), PAYLOAD)
        self.assertEqual(self.sleeps, [])

    def test_primary_without_valid_answer_falls_back(self):
        self.gateway.replies = [completion("не JSON"), (500, {}), completion(json.dumps(ANSWER))]
        self.assertEqual(self.ask(), ANSWER)
        self.assertEqual(self.gateway.models(), ["gpt-oss-120b", "gpt-oss-120b", "Qwen/QwQ-32B"])
        self.assertEqual(self.sleeps, [1])
        # Positive control: валидный первый ответ резервную модель не зовёт.
        self.gateway.requests.clear()
        self.gateway.replies = [completion(json.dumps(ANSWER))]
        self.ask()
        self.assertEqual(self.gateway.models(), ["gpt-oss-120b"])

    def test_429_backs_off_exponentially(self):
        self.gateway.replies = [(429, {}), (429, {}), completion(json.dumps(ANSWER))]
        self.assertEqual(self.ask(MAX_RETRIES=3), ANSWER)
        self.assertEqual(self.sleeps, [1, 2])
        self.assertEqual(self.gateway.models(), ["gpt-oss-120b"] * 3)
        self.sleeps.clear()
        self.gateway.replies = [(500, {}), (500, {}), completion(json.dumps(ANSWER))]
        self.ask(MAX_RETRIES=3)
        self.assertEqual(self.sleeps, [1, 1])

    def test_all_failures_raise_without_secrets(self):
        self.gateway.replies = [(401, {"detail": TOKEN})] * 4
        with self.assertRaises(gw.UpstreamFailed) as caught:
            self.ask()
        self.assertEqual(len(self.gateway.requests), 4)
        self.assertNotIn("SECRET", repr(caught.exception) + str(caught.exception.__context__))

    def test_disabled_config_sends_nothing(self):
        with self.assertRaises(gw.UpstreamFailed):
            self.ask(ENABLED=False)
        self.assertEqual(self.gateway.requests, [])

    def test_budget_caps_attempt_timeouts_and_stops_when_exhausted(self):
        timeouts = []
        ticks = [0, 100, 100, 146]
        with patch.object(gw, "_now", side_effect=lambda: ticks.pop(0) if len(ticks) > 1 else ticks[0]), \
                patch.object(gw, "_post", side_effect=lambda config, model, prompt, timeout, context:
                             timeouts.append(timeout) or "не JSON"):
            with self.assertRaises(gw.UpstreamFailed):
                self.ask()
        self.assertEqual(timeouts, [gw.TOTAL_BUDGET_SECONDS - 100])
        self.assertLess(gw.TOTAL_BUDGET_SECONDS, 160)

    def test_slow_drip_ends_within_total_budget(self):
        self.gateway.replies = [("drip", 6)] * 4
        started = time.monotonic()
        with patch.object(gw, "TOTAL_BUDGET_SECONDS", 1.5), patch.object(gw, "MIN_ATTEMPT_SECONDS", 0.1):
            with self.assertRaises(gw.UpstreamFailed):
                self.ask()
        self.assertLess(time.monotonic() - started, 2.5)
        # Positive control: одного таймаута сокета мало — голый `_post` держит поток дольше него.
        self.gateway.replies = [("drip", 3)]
        config = gw.load_config()

        def bare_post():
            with contextlib.suppress(Exception):
                gw._post(config, "m", "p", 0.5, gw.tls_context(config))

        worker = threading.Thread(target=bare_post, daemon=True)
        worker.start()
        worker.join(1.5)
        self.assertTrue(worker.is_alive())

    def test_redirect_is_refused_and_headers_stay_home(self):
        second = Gateway(self)
        second.replies = [completion(json.dumps(ANSWER))] * 4
        self.gateway.replies = [(302, {}, {"Location": second.url})] * 4
        with self.assertRaises(gw.UpstreamFailed):
            self.ask()
        self.assertEqual(len(self.gateway.requests), 4)
        self.assertEqual(second.requests, [])
        # Positive control: тот же второй stub отвечает, если обратиться к нему напрямую.
        self.assertEqual(self.ask(API_URL=second.url), ANSWER)
        self.assertEqual(len(second.requests), 1)

    def test_cancelled_request_starts_no_new_attempts(self):
        with self.assertRaises(gw.UpstreamFailed):
            gw.request_conclusion(PAYLOAD, gw.load_config(), cancelled=lambda: True)
        self.assertEqual(self.gateway.requests, [])
        flags = iter([False, True])
        self.gateway.replies = [(500, {})]
        with self.assertRaises(gw.UpstreamFailed):
            gw.request_conclusion(PAYLOAD, gw.load_config(), cancelled=lambda: next(flags, True))
        self.assertEqual(len(self.gateway.requests), 1)


class ParseTest(unittest.TestCase):
    def test_fences_think_and_prose_are_stripped(self):
        text = json.dumps(ANSWER, ensure_ascii=False)
        for content in (text, f"```json\n{text}\n```", f"```\n{text}\n```",
                        f"<think>рассуждаю {{\"x\": 1}}</think>\n{text}",
                        f"<think>шаг</think>```json\n{text}\n```", f"Вот ответ:\n{text}\nГотово.",
                        f"рассуждаю: множество {{a, b}} и \"}}\" </think>\n{text}",
                        f"шаг {{1}}</think>```json\n{text}\n```\nПояснение {{сноска}}",
                        f"Черновик {{\"antidriver\": 1}} и итог {text} хвост {{}}",
                        json.dumps([ANSWER])):
            with self.subTest(content=content[:30]):
                self.assertEqual(gw.parse_answer(content), ANSWER)

    def test_nullable_factors(self):
        for changes in ({"antidriver": None}, {"driver": None}, {"antidriver": None, "driver": None}):
            answer = {**ANSWER, **changes}
            self.assertEqual(gw.parse_answer(json.dumps(answer)), answer)

    def test_invalid_answers_fail(self):
        for content in (None, "", "не JSON", "{битый", json.dumps({"antidriver": {"name": "A"}, "driver": None, "summary": ""}),
                        json.dumps({**ANSWER, "extra": 1}), json.dumps({**ANSWER, "driver": {"name": " ", "why": "x"}}),
                        "<think>" + json.dumps(ANSWER) + "</think>", "<think>" + json.dumps(ANSWER),
                        json.dumps(ANSWER) + "</think>", "рассуждение без конца {"):
            with self.subTest(content=str(content)[:30]):
                with self.assertRaises(gw.UpstreamFailed):
                    gw.parse_answer(content)
        draft = json.dumps({**ANSWER, "summary": "черновик"})
        self.assertEqual(gw.parse_answer(f"{draft}</think>ещё {draft}</think>{json.dumps(ANSWER)}"), ANSWER)
        nested = {**ANSWER, "summary": "VOC {снизился} из-за \"}\""}
        self.assertEqual(gw.parse_answer("думаю</think>" + json.dumps(nested, ensure_ascii=False)), nested)
        # Positive control: driver-объект проходит.
        self.assertEqual(gw.parse_answer(json.dumps({**ANSWER, "driver": {"name": "B", "why": "y"}}))["driver"]["name"], "B")


class ConfigTest(unittest.TestCase):
    def setUp(self):
        workspace = tempfile.TemporaryDirectory(prefix="voc-env-")
        self.addCleanup(workspace.cleanup)
        self.env_file = Path(workspace.name) / ".env"

    def config(self, environ=None, text=None):
        if text is not None:
            self.env_file.write_text(text, encoding="utf-8")
        return gw.load_config(environ or {}, self.env_file)

    def test_customer_defaults(self):
        config = self.config()
        self.assertEqual({key: config[key] for key in ("PRIMARY_MODEL", "FALLBACK_MODEL", "MAX_RETRIES",
                                                        "DELAY_BETWEEN_REQUESTS", "MAX_TOKENS", "TEMPERATURE")},
                         {"PRIMARY_MODEL": "gpt-oss-120b", "FALLBACK_MODEL": "Qwen/QwQ-32B", "MAX_RETRIES": 2,
                          "DELAY_BETWEEN_REQUESTS": 1, "MAX_TOKENS": 4000, "TEMPERATURE": 0.3})
        self.assertEqual(gw.DEFAULT_API_URL, "")
        self.assertFalse(config["ENABLED"])

    def test_enabled_needs_url_system_and_token(self):
        full = {"SYSTEM_ID": "s", "AUTH_TOKEN": "t", "LLM_API_URL": "https://gw/v1/chat/completions"}
        self.assertTrue(self.config(full)["ENABLED"])
        for name in full:
            with self.subTest(missing=name):
                self.assertFalse(self.config({**full, name: ""})["ENABLED"])
        with patch.object(gw, "DEFAULT_API_URL", "https://edited/v1/chat/completions"):
            config = self.config({"SYSTEM_ID": "s", "AUTH_TOKEN": "t"})
        self.assertTrue(config["ENABLED"])
        self.assertEqual(config["API_URL"], "https://edited/v1/chat/completions")

    def test_env_file_is_read_and_environment_wins(self):
        text = ("# настройки шлюза\n\nexport SYSTEM_ID=from-file\nAUTH_TOKEN = \"quoted token\"\n"
                "LLM_API_URL='https://file/v1/chat/completions'\nне строка настроек\n")
        config = self.config({}, text)
        self.assertEqual((config["SYSTEM_ID"], config["AUTH_TOKEN"], config["API_URL"]),
                         ("from-file", "quoted token", "https://file/v1/chat/completions"))
        self.assertTrue(config["ENABLED"])
        config = self.config({"SYSTEM_ID": "from-env", "AUTH_TOKEN": ""})
        self.assertEqual((config["SYSTEM_ID"], config["AUTH_TOKEN"]), ("from-env", "quoted token"))
        self.env_file.unlink()
        self.assertFalse(self.config()["ENABLED"])

    def test_env_file_edge_cases(self):
        self.env_file.write_bytes("\ufeffSYSTEM_ID=bom\n".encode("utf-8")
                                  + b'AUTH_TOKEN="tok" # prod\nLLM_API_URL=https://gw/v1#frag # comment\n'
                                  + b"LLM_CA_BUNDLE='/ca #1.pem'\n")
        config = gw.load_config({}, self.env_file)
        self.assertEqual((config["SYSTEM_ID"], config["AUTH_TOKEN"], config["API_URL"], config["CA_BUNDLE"]),
                         ("bom", "tok", "https://gw/v1#frag", "/ca #1.pem"))

    def test_undecodable_env_file_means_unconfigured(self):
        self.env_file.write_bytes("SYSTEM_ID=система\nAUTH_TOKEN=токен\nLLM_API_URL=https://gw\n".encode("cp1251"))
        self.assertEqual(gw.read_env_file(self.env_file), {})
        self.assertFalse(gw.load_config({}, self.env_file)["ENABLED"])
        self.assertFalse(hasattr(gw, "LLM_CONFIG"))
        # Positive control: тот же текст в UTF-8 включает LLM.
        self.env_file.write_text("SYSTEM_ID=система\nAUTH_TOKEN=токен\nLLM_API_URL=https://gw\n", encoding="utf-8")
        self.assertTrue(gw.load_config({}, self.env_file)["ENABLED"])

    def test_tls_verifies_by_default(self):
        context = gw.tls_context(self.config())
        self.assertEqual((context.verify_mode, context.check_hostname), (ssl.CERT_REQUIRED, True))
        off = gw.tls_context(self.config({"LLM_VERIFY_TLS": "0"}))
        self.assertEqual((off.verify_mode, off.check_hostname), (ssl.CERT_NONE, False))
        self.assertTrue(self.config({"LLM_VERIFY_TLS": "1"})["VERIFY_TLS"])
        with patch.object(gw.ssl, "create_default_context", return_value="ctx") as create:
            gw.tls_context(self.config({"LLM_CA_BUNDLE": "/etc/bank-ca.pem"}))
        create.assert_called_once_with(cafile="/etc/bank-ca.pem")

    def test_status_command_prints_state_only(self):
        environ = {**os.environ, "SYSTEM_ID": SYSTEM, "AUTH_TOKEN": TOKEN, "LLM_API_URL": "https://gw/v1"}
        for extra, expected in (({}, "on"), ({"LLM_VERIFY_TLS": "0"}, "on-noverify")):
            with self.subTest(expected=expected):
                result = subprocess.run([sys.executable, str(ROOT / "tools/llm_gateway.py"), "--status"],
                                        env={**environ, **extra}, capture_output=True, text=True, check=False)
                self.assertEqual((result.returncode, result.stdout.strip()), (0, expected))
                self.assertNotIn("SECRET", result.stdout + result.stderr)
        self.assertEqual(gw.status_line(self.config()), "off")

    def test_env_file_is_ignored_by_git(self):
        if subprocess.run(["git", "rev-parse"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("не git-репозиторий")
        self.assertEqual(subprocess.run(["git", "check-ignore", "-q", ".env"], cwd=ROOT).returncode, 0)
        # Positive control: сам модуль не игнорируется.
        self.assertEqual(subprocess.run(["git", "check-ignore", "-q", "tools/llm_gateway.py"], cwd=ROOT).returncode, 1)


class EndToEndTest(GatewayTestCase):
    """Браузер → `local_server` → шлюз: токен не уходит ни в ответ, ни в вывод процесса."""

    def setUp(self):
        super().setUp()
        Path(self.workspace.name, "index.html").write_text("synthetic-page")
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(local_server.QuietHandler, directory=self.workspace.name))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.url = f"http://127.0.0.1:{server.server_port}/api/conclusion"
        self.output = io.StringIO()
        for patcher in (contextlib.redirect_stdout(self.output), contextlib.redirect_stderr(self.output)):
            patcher.__enter__()
            self.addCleanup(patcher.__exit__, None, None, None)

    def call(self, data=None):
        request = Request(self.url, data=data, headers={"Content-Type": "application/json"},
                          method="POST" if data else "GET")
        try:
            with urlopen(request, timeout=10) as response:
                return response.status, response.read().decode()
        except HTTPError as error:
            return error.code, error.read().decode()

    def test_answer_and_failure_keep_secrets_out(self):
        self.assertEqual(self.call(), (200, json.dumps({"available": True})))
        self.gateway.replies = [completion("<think>…</think>```json\n" + json.dumps(ANSWER) + "\n```")]
        status, body = self.call(json.dumps(PAYLOAD).encode())
        self.assertEqual((status, json.loads(body)), (200, ANSWER))
        self.gateway.replies = [(401, {"detail": TOKEN})] * 4
        status, body = self.call(json.dumps(PAYLOAD).encode())
        self.assertEqual((status, json.loads(body)), (502, {"error": "llm-failed"}))
        self.assertNotIn("SECRET", body + self.output.getvalue())
        self.assertEqual(len(self.gateway.requests), 5)
        # Positive control: токен действительно ушёл шлюзу — в заголовке, не в теле.
        self.assertIn(TOKEN, self.gateway.requests[0]["headers"]["Authorization"])
        self.assertNotIn("SECRET", json.dumps(self.gateway.requests[0]["body"]))

    def test_undecodable_env_file_keeps_viewer_running(self):
        env_file = Path(self.workspace.name) / "cp1251.env"
        env_file.write_bytes("SYSTEM_ID=система\n".encode("cp1251"))
        with patch.object(gw, "ENV_FILE", env_file), patch.dict(os.environ, {"SYSTEM_ID": ""}):
            self.assertEqual(self.call(), (200, json.dumps({"available": False})))
            self.assertEqual(self.call(json.dumps(PAYLOAD).encode())[0], 503)
        script = f"import sys; sys.path.insert(0, {str(ROOT / 'tools')!r}); import local_server, llm_gateway"
        result = subprocess.run([sys.executable, "-c", script], capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 0, result.stderr[-300:])

    def test_client_gone_detects_closed_browser(self):
        handler = local_server.QuietHandler.__new__(local_server.QuietHandler)
        handler.connection, browser = socket.socketpair()
        self.addCleanup(handler.connection.close)
        self.assertFalse(handler._client_gone())
        browser.sendall(b"GET")
        self.assertFalse(handler._client_gone())
        browser.close()
        handler.connection.recv(3)
        self.assertTrue(handler._client_gone())

    def test_without_settings_browser_sees_unavailable(self):
        with patch.dict(os.environ, {"AUTH_TOKEN": ""}):
            self.assertEqual(self.call(), (200, json.dumps({"available": False})))
            self.assertEqual(self.call(json.dumps(PAYLOAD).encode())[0], 503)
        self.assertEqual(self.gateway.requests, [])


if __name__ == "__main__":
    unittest.main()
