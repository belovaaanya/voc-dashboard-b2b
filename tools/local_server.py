"""Просмотр на порту 8000; уже запущенный сервер этого сайта используется повторно.

`/api/conclusion` — «Главный вывод» от LLM-шлюза (`R-46`, `R-52`): токен живёт только
здесь, в браузер публичной страницы он не попадает.
"""

import json
import re
import select
import socket
from datetime import date
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

from llm_gateway import load_config, request_conclusion

ROOT = Path(__file__).resolve().parents[1]
URL = "http://127.0.0.1:8000"

API_PATH = "/api/conclusion"
# J-?: локальный сайт start.sh — режим разработчика (docs/desktop-app.md#режим-разработчика): явный ответ, а не отсутствие ответа
DEVELOPER_PATH = "/api/developer"
MAX_BODY_BYTES = 64 * 1024

TEXT, NUMBER, TEXTS = "text", "number", "texts"
# Поля повторяют `buildConclusionPayload` в `site/js/io/llm-conclusion.js`; текст — только подписи и коды.
ITEM_FIELDS = {
    "voc": {"current": NUMBER, "previous": NUMBER, "ratings": NUMBER},
    "filters": {"dimension": TEXT, "values": TEXTS},
    "anomalies": {"date": TEXT, "direction": TEXT, "tone": TEXT, "subject": TEXT, "severity": TEXT,
                  "metric": TEXT, "dimension": TEXT, "item": TEXT, "value": NUMBER, "delta": NUMBER,
                  "streak": NUMBER, "dayVoc": NUMBER, "ratings": NUMBER, "planStatus": TEXT},
    "antidrivers": {"name": TEXT, "type": TEXT, "damage": NUMBER, "contribution": NUMBER, "voc": NUMBER, "ratings": NUMBER},
    "drivers": {"name": TEXT, "type": TEXT, "contribution": NUMBER, "voc": NUMBER, "previousVoc": NUMBER},
}
PAYLOAD_KEYS = {"channel", "period", *ITEM_FIELDS}
LIST_LIMITS = {"filters": 20, "anomalies": 50, "antidrivers": 20, "drivers": 20}
MAX_TEXT = 300
MAX_LIST_TEXTS = 50
ISO_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")

class InvalidPayload(ValueError):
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


def _check_text(value):
    if value is not None and not (isinstance(value, str) and len(value) <= MAX_TEXT):
        raise InvalidPayload("text")


def _check_number(value):
    if value is not None and (isinstance(value, bool) or not isinstance(value, (int, float))):
        raise InvalidPayload("number")


def _check_item(value, fields):
    """Элемент — объект с известными полями: подписи короткие, числа — числа."""
    if not isinstance(value, dict) or set(value) - set(fields):
        raise InvalidPayload("item")
    for field, item in value.items():
        kind = fields[field]
        if kind == NUMBER:
            _check_number(item)
        elif kind == TEXT:
            _check_text(item)
        else:
            if not isinstance(item, list) or len(item) > MAX_LIST_TEXTS:
                raise InvalidPayload("values")
            for entry in item:
                _check_text(entry)


def _check_date(value):
    if not isinstance(value, str) or not ISO_DATE.fullmatch(value):
        raise InvalidPayload("period")
    try:
        date.fromisoformat(value)
    except ValueError:
        raise InvalidPayload("period") from None


def validate_payload(payload):
    if not isinstance(payload, dict) or set(payload) - PAYLOAD_KEYS or "antidrivers" not in payload:
        raise InvalidPayload("shape")
    _check_text(payload.get("channel"))
    period = payload.get("period")
    if not isinstance(period, dict) or set(period) != {"from", "to"}:
        raise InvalidPayload("period")
    for bound in period.values():
        _check_date(bound)
    if "voc" in payload:
        _check_item(payload["voc"], ITEM_FIELDS["voc"])
    for name, limit in LIST_LIMITS.items():
        items = payload.get(name, [])
        if not isinstance(items, list) or len(items) > limit:
            raise InvalidPayload(name)
        for item in items:
            _check_item(item, ITEM_FIELDS[name])
    return payload


class QuietHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        # Локальные CSS/ES modules должны обновляться при обычном Reload.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format, *args):
        # URL может содержать выбранные значения фильтров пользовательской книги.
        pass

    def _json(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _same_origin(self):
        """Чужое имя в Host — DNS rebinding: страница с другого домена не читает данные и не тратит токен."""
        port = self.server.server_address[1]
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in hosts and (origin is None or origin in {f"http://{host}" for host in hosts})

    def _refuse_foreign(self):
        if self._same_origin():
            return False
        self._json(403, {"error": "forbidden"})
        return True

    def _client_gone(self):
        """Браузер закрыл соединение (отмена или уход со страницы): новые попытки к модели не нужны."""
        try:
            readable, _, _ = select.select([self.connection], [], [], 0)
            return bool(readable) and self.connection.recv(1, socket.MSG_PEEK) == b""
        except OSError:
            return True

    def _api_path(self):
        return self.path.split("?", 1)[0] == API_PATH

    def do_HEAD(self):
        if self._refuse_foreign():
            return
        super().do_HEAD()

    def do_GET(self):
        if self._refuse_foreign():
            return
        if self._api_path():
            self._json(200, {"available": load_config()["ENABLED"]})
            return
        if self.path.split("?", 1)[0] == DEVELOPER_PATH:
            self._json(200, {"developer": True})
            return
        super().do_GET()

    def do_POST(self):
        if self._refuse_foreign():
            return
        if not self._api_path():
            self._json(404, {"error": "not-found"})
            return
        # JSON-тип вынуждает чужую страницу на preflight, который сервер не одобряет: токен не тратится извне.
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
        config = load_config()
        if not config["ENABLED"]:
            self._json(503, {"error": "llm-unavailable"})
            return
        try:
            payload = validate_payload(json.loads(body))
        except (ValueError, RecursionError):
            self._json(400, {"error": "bad-request"})
            return
        try:
            answer = request_conclusion(payload, config, cancelled=self._client_gone)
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
