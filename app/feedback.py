"""Обратная связь из приложения (docs/desktop-app.md, «Обратная связь»).

Отзыв уходит на веб-приложение Google Apps Script (`docs/feedback-apps-script.gs`):
строка в Google Таблице и письмо владельцу. Вместе с комментарием — контекст
дашборда: канал, период, фильтры, последние действия. Значений выгрузки и
комментариев клиентов в отзыве нет — их собирает не окно, а этот модуль
проверяет форму. Нет сети или Google закрыт — отзыв ждёт в очереди и уходит
при следующей попытке.
"""

from __future__ import annotations

import json
import os
import sys
import threading
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

from updater import tls_context
from version import VERSION

OUTBOX = "feedback-outbox.jsonl"
MAX_OUTBOX = 100
TIMEOUT_S = 20
MAX_COMMENT = 4000
MAX_TEXT = 300
MAX_ACTIONS = 50
# Ключи контекста повторяют `feedbackContext` в site/js/shell/feedback.js; лишнее не уходит.
CONTEXT_KEYS = {"url_state", "data_period", "data_generated_at", "sheets", "actions", "viewport", "theme"}


def feedback_url() -> str:
    """Адрес приёмника: переменная окружения главнее зашитого в сборку (workflow пишет его из `vars.FEEDBACK_URL`)."""
    override = os.environ.get("VOC_FEEDBACK_URL")
    if override:
        return override
    try:
        from build_config import FEEDBACK_URL
    except ImportError:
        return ""
    return FEEDBACK_URL


def _text(value, limit=MAX_TEXT):
    if not isinstance(value, str):
        raise ValueError("text")
    return value.strip()[:limit]


def clean(payload: dict) -> dict:
    """Только известные поля и короткие строки: окно не может отправить больше, чем описано."""
    if not isinstance(payload, dict):
        raise ValueError("shape")
    comment = _text(payload.get("comment", ""), MAX_COMMENT)
    if not comment:
        raise ValueError("comment")
    context = payload.get("context") or {}
    if not isinstance(context, dict):
        raise ValueError("context")
    context = {key: value for key, value in context.items() if key in CONTEXT_KEYS}
    actions = context.get("actions", [])
    if not isinstance(actions, list):
        raise ValueError("actions")
    context["actions"] = [{"at": _text(item.get("at", "")), "action": _text(item.get("action", "")),
                           "detail": _text(item.get("detail", ""))}
                          for item in actions[-MAX_ACTIONS:] if isinstance(item, dict)]
    encoded = json.dumps(context, ensure_ascii=False)
    if len(encoded) > 20_000:
        raise ValueError("context-size")
    return {
        "comment": comment,
        "contact": _text(payload.get("contact", "")),
        "app_version": VERSION,
        "platform": sys.platform,
        "sent_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "context": context,
    }


class Rejected(Exception):
    """Приёмник ответил и отказал: повтор не поможет, запись из очереди убирается."""


class Feedback:
    def __init__(self, data_dir: Path, *, post=None, url=None):
        self.outbox = Path(data_dir) / OUTBOX
        self.url = feedback_url() if url is None else url
        self._post = post or self._http
        self._lock = threading.Lock()

    @property
    def enabled(self) -> bool:
        return bool(self.url)

    def _http(self, body: bytes) -> None:
        request = Request(self.url, data=body, method="POST", headers={"Content-Type": "text/plain;charset=utf-8"})
        with urlopen(request, timeout=TIMEOUT_S, context=tls_context()) as response:
            body = response.read()
        try:
            answer = json.loads(body or b"{}")
        except ValueError:
            # HTML вместо JSON — страница входа прокси или портал сети: отправим позже.
            raise OSError("not-json") from None
        if answer.get("ok") is not True:
            raise Rejected(answer.get("error"))

    def pending(self) -> int:
        try:
            return sum(1 for line in self.outbox.read_text(encoding="utf-8").splitlines() if line.strip())
        except FileNotFoundError:
            return 0

    def send(self, payload: dict) -> dict:
        """Отправить отзыв; не вышло — в очередь. Ответ окну: ушёл ли сразу и сколько ждут."""
        record = clean(payload)
        with self._lock:
            queued = self._read_outbox() + [record]
            remaining = self._flush(queued)
            self._write_outbox(remaining)
        return {"sent": record not in remaining, "pending": len(remaining)}

    def retry(self) -> int:
        with self._lock:
            remaining = self._flush(self._read_outbox())
            self._write_outbox(remaining)
        return len(remaining)

    def _flush(self, records: list[dict]) -> list[dict]:
        if not self.enabled:
            return records
        remaining = []
        for index, record in enumerate(records):
            try:
                self._post(json.dumps(record, ensure_ascii=False).encode("utf-8"))
            except Rejected:
                continue
            except Exception:  # noqa: BLE001 — нет сети: остальное тоже подождёт
                return (remaining + records[index:])[-MAX_OUTBOX:]
        return remaining

    def _read_outbox(self) -> list[dict]:
        try:
            lines = self.outbox.read_text(encoding="utf-8").splitlines()
        except FileNotFoundError:
            return []
        records = []
        for line in lines:
            try:
                records.append(json.loads(line))
            except ValueError:
                continue  # испорченная строка не держит очередь
        return [record for record in records if isinstance(record, dict)]

    def _write_outbox(self, records: list[dict]) -> None:
        if not records:
            self.outbox.unlink(missing_ok=True)
            return
        temporary = self.outbox.with_suffix(".tmp")
        temporary.write_text("".join(json.dumps(item, ensure_ascii=False) + "\n" for item in records), encoding="utf-8")
        os.replace(temporary, self.outbox)
