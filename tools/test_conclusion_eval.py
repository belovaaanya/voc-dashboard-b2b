"""Эвал «Главного вывода» (`tools/conclusion_eval.py`): кейсы, правила проверки и прогон против заглушки шлюза."""

import copy
import json
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import conclusion_eval as ev
import llm_gateway as gw
import local_server
from conclusion_eval_cases import CASES

TOKEN = "token-SECRET-SENTINEL"
PROXIES = ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy")
CASE = next(case for case in CASES if case["id"] == "down-one-cause")
GOOD = {"antidriver": {"name": "Отправка платежа", "why": "Вклад −0,08 при VOC 4,12 за май"},
        "driver": None, "summary": "VOC снизился с 4,82 до 4,71"}


def answer(**changes):
    result = copy.deepcopy(GOOD)
    for key, value in changes.items():
        if key in ("name", "why"):
            result["antidriver"][key] = value
        else:
            result[key] = value
    return result


def top_answer(payload):
    """Ответ, который проходит все правила: первая причина заполненного списка."""
    side, source = ("antidriver", "antidrivers") if payload["antidrivers"] else ("driver", "drivers")
    result = {"antidriver": None, "driver": None, "summary": "Главная причина изменения VOC за период"}
    result[side] = {"name": payload[source][0]["name"], "why": "Наибольший вклад в изменение VOC"}
    return result


class CasesTest(unittest.TestCase):
    def test_cases_pass_server_payload_check(self):
        for case in CASES:
            with self.subTest(case["id"]):
                self.assertIs(local_server.validate_payload(case["payload"]), case["payload"])

    def test_one_list_filled_by_voc_direction_and_expect_from_it(self):
        self.assertEqual(len({case["id"] for case in CASES}), len(CASES))
        for case in CASES:
            with self.subTest(case["id"]):
                payload = case["payload"]
                falling = payload["voc"]["current"] < payload["voc"]["previous"]
                self.assertEqual((bool(payload["antidrivers"]), bool(payload["drivers"])), (falling, not falling))
                self.assertTrue(all(item["contribution"] < 0 for item in payload["antidrivers"]))
                self.assertTrue(all(item["contribution"] > 0 for item in payload["drivers"]))
                if case.get("expect"):
                    self.assertIn(case["expect"], [item["name"] for item in payload["antidrivers"] + payload["drivers"]])

    def test_every_case_accepts_its_top_cause(self):
        for case in CASES:
            with self.subTest(case["id"]):
                self.assertEqual(ev.check_answer(case, top_answer(case["payload"])), [])


class RulesTest(unittest.TestCase):
    def assertFails(self, result, code):
        self.assertEqual(ev.check_answer(CASE, result), [code])

    def test_good_answer_passes(self):
        self.assertEqual(ev.check_answer(CASE, GOOD), [])

    def test_side_and_name(self):
        self.assertFails(answer(driver={"name": "Выписка", "why": "Наибольший вклад в изменение VOC"}), "side")
        self.assertEqual(ev.check_answer(CASE, answer(name="Кредиты")), ["name", "expect"])
        self.assertEqual(ev.check_answer(CASE, answer(name="Выписка")), ["expect"])
        close = next(case for case in CASES if case["id"] == "down-close-pair")
        self.assertEqual(ev.check_answer(close, top_answer(close["payload"]) | {"antidriver": {
            "name": "Выписка", "why": "Почти равный вклад с платежами"}}), [])

    def test_length(self):
        self.assertFails(answer(why="Платежи"), "length")
        self.assertFails(answer(summary=" ".join(["слово"] * (ev.MAX_WORDS + 1))), "length")
        self.assertEqual(ev.check_answer(CASE, answer(summary=" ".join(["слово"] * ev.MAX_WORDS))), [])

    def test_numbers_only_from_input_with_signs(self):
        self.assertFails(answer(why="Вклад −0,15 при VOC 4,12"), "numbers")
        self.assertFails(answer(why="Вклад +0,08 при VOC 4,12"), "numbers")
        self.assertFails(answer(why="Просадка 22.05 по платежам"), "numbers")
        self.assertFails(answer(why="Вклад 2 500 оценок за май"), "numbers")
        for text in ("Оценок 2\u00a0400 за май", "Оценок 2 400 за май", "Вклад −0,1 по 310 оценкам", "Просадка 21.05 на −0,74", "Просадка 21 мая 2026 года",
                     "VOC от 1 до 5 снизился"):
            with self.subTest(text):
                self.assertEqual(ev.check_answer(CASE, answer(why=text)), [])

    def test_dot_decimal_is_its_own_failure(self):
        self.assertFails(answer(why="VOC 4.71 вместо 4.82 за май"), "decimal")
        self.assertFails(answer(why="Вклад −0.08 по платежам"), "decimal")
        self.assertEqual(ev.check_answer(CASE, answer(why="Просадка 21.05.26 на −0,74")), [])

    def test_numbers_inside_labels_are_not_numbers(self):
        version = next(case for case in CASES if case["id"] == "down-version")
        self.assertEqual(ev.check_answer(version, top_answer(version["payload"]) | {"antidriver": {
            "name": "5.13.0", "why": "Версия 5.13.0 и SMS-код"}}), [])

    def test_latin_and_advice(self):
        self.assertFails(answer(why="Payment flow ухудшил VOC"), "latin")
        plan = next(case for case in CASES if case["id"] == "down-below-plan")
        for code in ("critical", "below", "voc", "negative"):
            with self.subTest(code):
                result = top_answer(plan["payload"])
                result["antidriver"]["why"] = f"Аномалия {code} по входу за май"
                self.assertEqual(ev.check_answer(plan, result), ["latin"])
        self.assertEqual(ev.check_answer(CASE, answer(why="VOC в iOS и Android снизился")), [])
        self.assertFails(answer(summary="Рекомендуем исправить отправку платежа"), "advice")
        for text in ("Следует проверить платежи за май", "Стоит проверить платежи за май",
                     "Надо проверить платежи за май", "Важно проверить платежи за май"):
            with self.subTest(text):
                self.assertFails(answer(summary=text), "advice")


class Stub:
    """Шлюз, который отвечает по payload из промпта: `reply(payload)` возвращает content."""

    def __init__(self, test, reply):
        self.models = []
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                stub.models.append(body["model"])
                payload = json.loads(body["messages"][0]["content"][len(gw.INSTRUCTIONS):])
                content = reply(payload)
                code, data = (500, b"{}") if content is None else (200, json.dumps(
                    {"choices": [{"message": {"role": "assistant", "content": content}}]}).encode())
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        test.addCleanup(self.server.server_close)
        test.addCleanup(self.server.shutdown)
        self.url = f"http://127.0.0.1:{self.server.server_port}/v1/chat/completions"


class RunTest(unittest.TestCase):
    def start(self, reply):
        stub = Stub(self, reply)
        workspace = tempfile.TemporaryDirectory(prefix="voc-eval-")
        self.addCleanup(workspace.cleanup)
        self.workspace = Path(workspace.name)
        environ = {key: value for key, value in os.environ.items() if key not in PROXIES}
        environ.update({"SYSTEM_ID": "system", "AUTH_TOKEN": TOKEN, "LLM_API_URL": stub.url, "NO_PROXY": "*"})
        for patcher in (patch.dict(os.environ, environ, clear=True),
                        patch.object(gw, "ENV_FILE", self.workspace / "missing.env"),
                        patch.object(gw, "_sleep")):
            patcher.start()
            self.addCleanup(patcher.stop)
        return stub

    def main(self, *argv):
        lines = []
        return ev.main(list(argv), out=lines.append), lines

    def test_valid_answers_pass_for_both_models(self):
        stub = self.start(lambda payload: "<think>{не JSON}</think>```json\n" + json.dumps(top_answer(payload), ensure_ascii=False) + "```")
        code, lines = self.main("--repeat", "2", "--out", str(self.workspace / "report.json"))
        self.assertEqual(code, 0, "\n".join(lines))
        self.assertEqual(stub.models, ["gpt-oss-120b"] * len(CASES) * 2 + ["Qwen/QwQ-32B"] * len(CASES) * 2)
        report = json.loads((self.workspace / "report.json").read_text(encoding="utf-8"))
        self.assertEqual(report["prompt"], ev.prompt_version())
        self.assertEqual(len(report["results"]), len(CASES) * 4)
        self.assertNotIn(TOKEN, json.dumps(report))

    def test_violations_and_gateway_errors_fail_the_run(self):
        def reply(payload):
            if payload["drivers"]:
                return None
            result = top_answer(payload)
            result["antidriver"]["why"] = "Вклад −0,99 за период"
            return json.dumps(result, ensure_ascii=False)

        self.start(reply)
        code, lines = self.main("--models", "primary", "--repeat", "1")
        self.assertEqual(code, 1)
        text = "\n".join(lines)
        rising = sum(1 for case in CASES if case["payload"]["drivers"])
        self.assertIn(f"gpt-oss-120b: 0/{len(CASES) - rising} ответов без нарушений, сбоев шлюза {rising}", text)
        self.assertIn(ev.CHECK_TITLES["numbers"], text)

    def test_unparsable_answer_is_a_format_failure(self):
        self.start(lambda payload: "Главная причина — платежи")
        code, lines = self.main("--models", "fallback", "--case", "down-one-cause", "--repeat", "1")
        self.assertEqual(code, 1)
        self.assertIn(f"down-one-cause #1: {ev.CHECK_TITLES['format']} — Главная причина — платежи", "\n".join(lines))

    def test_without_settings_nothing_is_called(self):
        stub = self.start(lambda payload: json.dumps(top_answer(payload)))
        with patch.dict(os.environ, {"AUTH_TOKEN": ""}):
            self.assertEqual(self.main()[0], 2)
        self.assertEqual(stub.models, [])


if __name__ == "__main__":
    unittest.main()
