"""Просмотр на порту 8000; уже запущенный сервер этого сайта используется повторно.

`/api/conclusion` — «Главный вывод» от LLM (`R-46`): ключ API живёт только здесь,
в браузер публичной страницы он не попадает.
"""

import json
import os
from importlib.util import find_spec
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
URL = "http://127.0.0.1:8000"

API_PATH = "/api/conclusion"
KEY_VARIABLE = "ANTHROPIC_API_KEY"
MODEL_VARIABLE = "VOC_LLM_MODEL"
DEFAULT_MODEL = "claude-opus-5-5"
# Серверный fallback при отказе классификатора есть не у всех моделей: у остальных параметр даёт 400.
FALLBACK_MODELS = {"claude-opus-5-5", "claude-opus-5", "claude-fable-5-1", "claude-sonnet-5-5"}
MAX_BODY_BYTES = 64 * 1024
UPSTREAM_TIMEOUT_SECONDS = 30.0

PAYLOAD_KEYS = {"channel", "period", "filters", "voc", "anomalies", "antidrivers", "drivers"}
LIST_LIMITS = {"filters": 20, "anomalies": 50, "antidrivers": 20, "drivers": 20}
MAX_TEXT = 300
MAX_LIST_TEXTS = 50

SYSTEM_PROMPT = """Ты аналитик VOC (Voice of Customer, средняя оценка клиентов от 1 до 5) B2B-банка.
На входе JSON с агрегатами выбранного среза: канал, период, фильтры, VOC периода,
дневные аномалии, антидрайверы (операции с наибольшим ущербом VOC) и драйверы
(операции с наибольшим положительным вкладом в изменение VOC к прошлому периоду).

Назови один ключевой антидрайвер и один ключевой драйвер.
- name — подпись строго из входных данных, без изменений.
- why — почему именно он, одним предложением до 20 слов, с опорой на числа из входа.
- driver — null, если во входе нет драйверов с положительным вкладом.
- summary — главный вывод периода одним предложением до 20 слов.
Пиши по-русски, кратко, без вводных слов. Не придумывай причин, событий и чисел,
которых нет во входе: если причина неизвестна, опиши только факт."""

OUTPUT_SCHEMA = {
    "type": "object",
    "properties": {
        "antidriver": {
            "type": "object",
            "properties": {"name": {"type": "string"}, "why": {"type": "string"}},
            "required": ["name", "why"],
            "additionalProperties": False,
        },
        "driver": {
            "anyOf": [
                {
                    "type": "object",
                    "properties": {"name": {"type": "string"}, "why": {"type": "string"}},
                    "required": ["name", "why"],
                    "additionalProperties": False,
                },
                {"type": "null"},
            ]
        },
        "summary": {"type": "string"},
    },
    "required": ["antidriver", "driver", "summary"],
    "additionalProperties": False,
}


class InvalidPayload(ValueError):
    pass


class UpstreamFailed(RuntimeError):
    pass


def existing_server_matches(site: Path, url: str) -> bool | None:
    """None — сервера нет; False — другой сайт/старая сборка. Без раскрытия данных."""
    for name in ("index.html", "data/manifest.json"):
        try:
            with urlopen(f"{url}/{name}", timeout=2) as response:
                served = response.read()
        except HTTPError:
            return False
        except (URLError, TimeoutError):
            return None
        if served != (site / name).read_bytes():
            return False
    return True


def _check_scalar(value):
    if value is None or isinstance(value, bool) or isinstance(value, (int, float)):
        return
    if isinstance(value, str) and len(value) <= MAX_TEXT:
        return
    raise InvalidPayload("scalar")


def _check_flat(value):
    """Элемент списка — плоский объект подписей и чисел: свободному тексту места нет."""
    if not isinstance(value, dict):
        raise InvalidPayload("item")
    for field, item in value.items():
        if not isinstance(field, str) or len(field) > 40:
            raise InvalidPayload("field")
        if isinstance(item, list):
            if len(item) > MAX_LIST_TEXTS:
                raise InvalidPayload("values")
            for entry in item:
                _check_scalar(entry)
        else:
            _check_scalar(item)


def validate_payload(payload):
    if not isinstance(payload, dict) or set(payload) - PAYLOAD_KEYS or "antidrivers" not in payload:
        raise InvalidPayload("shape")
    _check_scalar(payload.get("channel"))
    period = payload.get("period")
    if not isinstance(period, dict) or set(period) != {"from", "to"}:
        raise InvalidPayload("period")
    for bound in period.values():
        if not isinstance(bound, str) or len(bound) != 10:
            raise InvalidPayload("period")
    if "voc" in payload:
        _check_flat(payload["voc"])
    for name, limit in LIST_LIMITS.items():
        items = payload.get(name, [])
        if not isinstance(items, list) or len(items) > limit:
            raise InvalidPayload(name)
        for item in items:
            _check_flat(item)
    return payload


def validate_conclusion(answer):
    """Ответ модели проходит ту же схему ещё раз: в браузер уходит только она."""
    def factor(value):
        return (isinstance(value, dict) and set(value) == {"name", "why"}
                and all(isinstance(value[key], str) and value[key].strip() for key in ("name", "why")))

    if not isinstance(answer, dict) or set(answer) != {"antidriver", "driver", "summary"}:
        raise UpstreamFailed("schema")
    if not factor(answer["antidriver"]) or not (answer["driver"] is None or factor(answer["driver"])):
        raise UpstreamFailed("schema")
    if not isinstance(answer["summary"], str):
        raise UpstreamFailed("schema")
    return answer


def request_conclusion(payload, *, api_key, model):
    """Один вызов Messages API; возвращает текст ответа в JSON-схеме вывода."""
    import anthropic

    client = anthropic.Anthropic(api_key=api_key, timeout=UPSTREAM_TIMEOUT_SECONDS, max_retries=1)
    fallback = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"} if model in FALLBACK_MODELS else {}
    try:
        response = client.beta.messages.create(
            model=model,
            max_tokens=16000,
            **fallback,
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": OUTPUT_SCHEMA}},
            system=SYSTEM_PROMPT,
            messages=[{"role": "user", "content": json.dumps(payload, ensure_ascii=False)}],
        )
    except anthropic.APIError as error:
        raise UpstreamFailed(type(error).__name__) from None
    if response.stop_reason != "end_turn":
        raise UpstreamFailed(f"stop-{response.stop_reason}")
    return next((block.text for block in response.content if block.type == "text"), "")


def llm_available() -> bool:
    return bool(os.environ.get(KEY_VARIABLE)) and find_spec("anthropic") is not None


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        # URL может содержать выбранные значения фильтров пользовательской книги.
        pass

    def _json(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _api_path(self):
        return self.path.split("?", 1)[0] == API_PATH

    def do_GET(self):
        if self._api_path():
            self._json(200, {"available": llm_available()})
            return
        super().do_GET()

    def do_POST(self):
        if not self._api_path():
            self._json(404, {"error": "not-found"})
            return
        # JSON-тип вынуждает чужую страницу на preflight, который сервер не одобряет: ключ не тратится извне.
        if self.headers.get("Content-Type", "").split(";")[0].strip() != "application/json":
            self._json(415, {"error": "bad-request"})
            return
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self._json(411, {"error": "bad-request"})
            return
        if length < 0 or length > MAX_BODY_BYTES:
            self._json(413, {"error": "bad-request"})
            return
        body = self.rfile.read(length)
        api_key = os.environ.get(KEY_VARIABLE)
        if not llm_available():
            self._json(503, {"error": "llm-unavailable"})
            return
        try:
            payload = validate_payload(json.loads(body))
        except (ValueError, RecursionError):
            self._json(400, {"error": "bad-request"})
            return
        try:
            text = request_conclusion(payload, api_key=api_key, model=os.environ.get(MODEL_VARIABLE) or DEFAULT_MODEL)
            answer = validate_conclusion(json.loads(text))
        except Exception:  # noqa: BLE001 — браузеру одна ошибка без деталей: в них могли бы оказаться данные
            self._json(502, {"error": "llm-failed"})
            return
        self._json(200, answer)


def main() -> int:
    site = ROOT / "site"
    matches = existing_server_matches(site, URL)
    if matches:
        print("Данные обновлены на уже запущенном сервере: http://localhost:8000/", flush=True)
        print("Обновите страницу; ссылка без параметров откроет период новой выгрузки.", flush=True)
        return 0
    if matches is False:
        print("Ошибка: server-source-mismatch — порт 8000 занят сервером другой папки.")
        return 1
    try:
        server = ThreadingHTTPServer(("127.0.0.1", 8000), partial(QuietHandler, directory=str(site)))
    except OSError:
        print("Ошибка: server-bind — не удалось открыть порт 8000.")
        return 1
    print("Откройте http://localhost:8000/\nОстановка просмотра: Ctrl+C", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
