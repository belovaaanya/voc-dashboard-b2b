"""Вызов внутреннего OpenAI-совместимого LLM-шлюза банка для «Главного вывода» (`R-52`).

Настройки — переменные окружения или файл `.env` в корне проекта (не в git):
`SYSTEM_ID`, `AUTH_TOKEN`, `LLM_API_URL`; для TLS — `LLM_CA_BUNDLE`, `LLM_VERIFY_TLS`.
Значения не печатаются и не попадают в ошибки.
"""

import json
import os
import re
import ssl
import sys
import threading
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = ROOT / ".env"

DEFAULT_API_URL = ""

REQUEST_TIMEOUT_SECONDS = 120
# Ответ браузеру обязан прийти раньше таймаута `fetch` в `site/js/io/llm-conclusion.js`.
TOTAL_BUDGET_SECONDS = 150
MIN_ATTEMPT_SECONDS = 5

ENV_LINE = re.compile(r"^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$")
QUOTED_VALUE = re.compile(r"""^(["'])(.*?)\1\s*(?:#.*)?$""")
INLINE_COMMENT = re.compile(r"\s+#.*$")
THINK_END = "</think>"
FENCE = re.compile(r"```(?:json)?", re.IGNORECASE)

# Правка промпта — только с прогоном `tools/conclusion_eval.py` до и после (docs/blocks-conclusion.md#эвал-промпта).
INSTRUCTIONS = """Ты аналитик VOC (Voice of Customer, средняя оценка клиентов от 1 до 5) B2B-банка.
Ниже JSON с агрегатами выбранного среза: канал, период, фильтры, VOC периода,
дневные аномалии и кандидаты в причины итогового изменения VOC к прошлому периоду.
Кандидаты разных типов (type: триггер, версия, проблема) в одной шкале —
вклад в изменение VOC (contribution). Заполнен только один список — по направлению
изменения VOC: antidrivers при снижении, drivers при росте. Damage — справочный разрыв
до оценки 5, он не определяет направление изменения VOC.

Назови одну главную причину изменения VOC из заполненного списка.
- name — подпись строго из входных данных, без изменений.
- why — ключевая причина, 3–10 слов, с опорой на входные данные; можно сослаться на аномалию периода.
- antidriver — null, если список antidrivers пуст; иначе name только из antidrivers.
- driver — null, если список drivers пуст; иначе name только из drivers.
- Не подменяй вклад за период дневной аномалией.
- summary — главный вывод периода, 3–10 слов.
Пиши по-русски, кратко, без вводных слов. Не придумывай причин, событий и чисел,
которых нет во входе: если причина неизвестна, опиши только факт.

Ответь только JSON-объектом без пояснений и без markdown, строго в формате:
{"antidriver": {"name": "...", "why": "..."} или null, "driver": {"name": "...", "why": "..."} или null, "summary": "..."}

Данные:
"""


class UpstreamFailed(RuntimeError):
    pass


class RefuseRedirect(HTTPRedirectHandler):
    """urllib переносит `Authorization` и `systemId` на адрес редиректа: любой 3xx — ошибка."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read_env_file(env_file):
    """`KEY=VALUE` по строке; `#`-строки, пустые и ` # …` после значения пропускаются.

    Нечитаемый файл (нет доступа, не UTF-8) — как отсутствующий: просмотр не падает, LLM выключена.
    """
    values = {}
    try:
        lines = Path(env_file).read_text(encoding="utf-8-sig").splitlines()
    except (OSError, UnicodeDecodeError):
        return values
    for line in lines:
        match = ENV_LINE.match(line.strip())
        if not match:
            continue
        key, value = match.groups()
        quoted = QUOTED_VALUE.match(value.strip())
        values[key] = quoted.group(2) if quoted else INLINE_COMMENT.sub("", value).strip()
    return values


def load_config(environ=None, env_file=None):
    """`LLM_CONFIG` заказчика; окружение главнее `.env`, ENABLED — при адресе, системе и токене."""
    environ = os.environ if environ is None else environ
    settings = {**read_env_file(ENV_FILE if env_file is None else env_file),
                **{key: value for key, value in environ.items() if value}}
    system_id = settings.get("SYSTEM_ID") or None
    auth_token = settings.get("AUTH_TOKEN") or None
    api_url = settings.get("LLM_API_URL") or DEFAULT_API_URL
    return {
        "API_URL": api_url,
        "PRIMARY_MODEL": "gpt-oss-120b",
        "FALLBACK_MODEL": "Qwen/QwQ-32B",
        "MAX_RETRIES": 2,
        "SYSTEM_ID": system_id,
        "AUTH_TOKEN": auth_token,
        "DELAY_BETWEEN_REQUESTS": 1,
        "MAX_TOKENS": 4000,
        "TEMPERATURE": 0.3,
        "CA_BUNDLE": settings.get("LLM_CA_BUNDLE") or None,
        "VERIFY_TLS": settings.get("LLM_VERIFY_TLS", "1").strip().lower() not in {"0", "false", "no", "off"},
        "ENABLED": bool(api_url and system_id and auth_token),
    }


def tls_context(config):
    if not config["VERIFY_TLS"]:
        # Аналог `verify=False` заказчика: допустимо только во внутренней сети банка.
        context = ssl.create_default_context()
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        return context
    return ssl.create_default_context(cafile=config["CA_BUNDLE"])


def build_prompt(payload):
    return INSTRUCTIONS + json.dumps(payload, ensure_ascii=False)


def validate_conclusion(answer):
    """В браузер уходит только объект этой формы."""
    def factor(value):
        return (isinstance(value, dict) and set(value) == {"name", "why"}
                and all(isinstance(value[key], str) and value[key].strip() for key in ("name", "why")))

    if not isinstance(answer, dict) or set(answer) != {"antidriver", "driver", "summary"}:
        raise UpstreamFailed("schema")
    if not all(answer[key] is None or factor(answer[key]) for key in ("antidriver", "driver")):
        raise UpstreamFailed("schema")
    if not isinstance(answer["summary"], str):
        raise UpstreamFailed("schema")
    return answer


def parse_answer(content):
    """Первый JSON-объект после рассуждений, прошедший схему; QwQ часто опускает открывающий `<think>`."""
    if not isinstance(content, str):
        raise UpstreamFailed("empty")
    end = content.lower().rfind(THINK_END)
    text = content[end + len(THINK_END):] if end >= 0 else content
    if "<think>" in text.lower():
        raise UpstreamFailed("unfinished-think")
    text = FENCE.sub("", text)
    decoder = json.JSONDecoder()
    start = text.find("{")
    while start >= 0:
        try:
            return validate_conclusion(decoder.raw_decode(text, start)[0])
        except (ValueError, UpstreamFailed):
            start = text.find("{", start + 1)
    raise UpstreamFailed("json")


def _now():
    return time.monotonic()


def _sleep(seconds):
    time.sleep(seconds)


def _post(config, model, prompt, timeout, context):
    body = json.dumps({
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": config["TEMPERATURE"],
        "max_tokens": config["MAX_TOKENS"],
    }).encode()
    request = Request(config["API_URL"], data=body, method="POST", headers={
        "Content-Type": "application/json",
        "systemId": config["SYSTEM_ID"],
        "Authorization": f"Bearer {config['AUTH_TOKEN']}",
    })
    opener = build_opener(RefuseRedirect, HTTPSHandler(context=context))
    with opener.open(request, timeout=timeout) as response:
        reply = json.loads(response.read())
    return reply["choices"][0]["message"]["content"]


def _within(seconds, call):
    """Таймаут urlopen — на каждую операцию сокета, а не на ответ: медленный поток держал бы его бесконечно."""
    outcome = {}

    def run():
        try:
            outcome["value"] = call()
        except BaseException as error:  # noqa: BLE001 — исключение передаётся вызывающему потоку
            outcome["error"] = error

    worker = threading.Thread(target=run, daemon=True)
    worker.start()
    worker.join(seconds)
    if worker.is_alive():
        raise UpstreamFailed("deadline")
    if "error" in outcome:
        raise outcome["error"]
    return outcome["value"]


def _ask_model(config, model, prompt, deadline, context, cancelled):
    """До MAX_RETRIES попыток одной модели; None — модель не дала валидного ответа в бюджет."""
    delay = config["DELAY_BETWEEN_REQUESTS"]
    for attempt in range(config["MAX_RETRIES"]):
        remaining = deadline - _now()
        if remaining < MIN_ATTEMPT_SECONDS or cancelled():
            return None
        pause = delay
        timeout = min(REQUEST_TIMEOUT_SECONDS, remaining)
        try:
            return parse_answer(_within(timeout, lambda: _post(config, model, prompt, timeout, context)))
        except HTTPError as error:
            if error.code == 429:
                pause = delay * 2 ** attempt
        except Exception:  # noqa: BLE001 — сеть, таймаут, чужой JSON и схема одинаково ведут к следующей попытке
            pass
        if attempt < config["MAX_RETRIES"] - 1:
            _sleep(min(pause, max(0, deadline - _now())))
    return None


def request_conclusion(payload, config, cancelled=lambda: False):
    """Сначала основная модель, затем резервная; общий бюджет — TOTAL_BUDGET_SECONDS.

    `cancelled()` — браузер ушёл: новые попытки не начинаются.
    """
    if not config["ENABLED"]:
        raise UpstreamFailed("disabled")
    deadline = _now() + TOTAL_BUDGET_SECONDS
    prompt = build_prompt(payload)
    context = tls_context(config)
    for model in (config["PRIMARY_MODEL"], config["FALLBACK_MODEL"]):
        answer = _ask_model(config, model, prompt, deadline, context, cancelled)
        if answer is not None:
            return answer
    raise UpstreamFailed("no-answer")


def status_line(config):
    if not config["ENABLED"]:
        return "off"
    return "on" if config["VERIFY_TLS"] else "on-noverify"


if __name__ == "__main__":
    if sys.argv[1:] == ["--status"]:
        print(status_line(load_config()))
        raise SystemExit(0)
    raise SystemExit("usage: llm_gateway.py --status")
