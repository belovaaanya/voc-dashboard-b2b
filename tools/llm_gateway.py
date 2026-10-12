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
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = ROOT / ".env"

DEFAULT_API_URL = ""

REQUEST_TIMEOUT_SECONDS = 120
# Ответ браузеру обязан прийти раньше таймаута `fetch` в `site/js/llm-conclusion.js`.
TOTAL_BUDGET_SECONDS = 150
MIN_ATTEMPT_SECONDS = 5

ENV_LINE = re.compile(r"^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$")
THINK_BLOCK = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)
FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)
FIRST_OBJECT = re.compile(r"\{.*\}", re.DOTALL)

INSTRUCTIONS = """Ты аналитик VOC (Voice of Customer, средняя оценка клиентов от 1 до 5) B2B-банка.
Ниже JSON с агрегатами выбранного среза: канал, период, фильтры, VOC периода,
дневные аномалии, антидрайверы (операции с наибольшим ущербом VOC) и драйверы
(операции с наибольшим положительным вкладом в изменение VOC к прошлому периоду).

Назови один ключевой антидрайвер и один ключевой драйвер.
- name — подпись строго из входных данных, без изменений.
- why — почему именно он, одним предложением до 20 слов, с опорой на числа из входа.
- driver — null, если во входе нет драйверов с положительным вкладом.
- summary — главный вывод периода одним предложением до 20 слов.
Пиши по-русски, кратко, без вводных слов. Не придумывай причин, событий и чисел,
которых нет во входе: если причина неизвестна, опиши только факт.

Ответь только JSON-объектом без пояснений и без markdown, строго в формате:
{"antidriver": {"name": "...", "why": "..."}, "driver": {"name": "...", "why": "..."} или null, "summary": "..."}

Данные:
"""


class UpstreamFailed(RuntimeError):
    pass


def read_env_file(env_file):
    """`KEY=VALUE` по строке; `#`-строки и пустые пропускаются, кавычки вокруг значения снимаются."""
    values = {}
    try:
        lines = Path(env_file).read_text(encoding="utf-8").splitlines()
    except OSError:
        return values
    for line in lines:
        match = ENV_LINE.match(line.strip())
        if not match:
            continue
        key, value = match.groups()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
            value = value[1:-1]
        values[key] = value
    return values


def load_config(environ=None, env_file=None):
    """Окружение главнее `.env`; ENABLED — только при заданных адресе, системе и токене."""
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


LLM_CONFIG = load_config()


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
    if not factor(answer["antidriver"]) or not (answer["driver"] is None or factor(answer["driver"])):
        raise UpstreamFailed("schema")
    if not isinstance(answer["summary"], str):
        raise UpstreamFailed("schema")
    return answer


def parse_answer(content):
    if not isinstance(content, str):
        raise UpstreamFailed("empty")
    text = THINK_BLOCK.sub("", content).strip()
    text = FENCE.sub("", text).strip()
    try:
        answer = json.loads(text)
    except ValueError:
        match = FIRST_OBJECT.search(text)
        if not match:
            raise UpstreamFailed("json") from None
        try:
            answer = json.loads(match.group(0))
        except ValueError:
            raise UpstreamFailed("json") from None
    return validate_conclusion(answer)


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
    with urlopen(request, timeout=timeout, context=context) as response:
        reply = json.loads(response.read())
    return reply["choices"][0]["message"]["content"]


def _ask_model(config, model, prompt, deadline, context):
    """До MAX_RETRIES попыток одной модели; None — модель не дала валидного ответа в бюджет."""
    delay = config["DELAY_BETWEEN_REQUESTS"]
    for attempt in range(config["MAX_RETRIES"]):
        remaining = deadline - _now()
        if remaining < MIN_ATTEMPT_SECONDS:
            return None
        pause = delay
        try:
            return parse_answer(_post(config, model, prompt, min(REQUEST_TIMEOUT_SECONDS, remaining), context))
        except HTTPError as error:
            if error.code == 429:
                pause = delay * 2 ** attempt
        except Exception:  # noqa: BLE001 — сеть, таймаут, чужой JSON и схема одинаково ведут к следующей попытке
            pass
        if attempt < config["MAX_RETRIES"] - 1:
            _sleep(min(pause, max(0, deadline - _now())))
    return None


def request_conclusion(payload, config):
    """Сначала основная модель, затем резервная; общий бюджет — TOTAL_BUDGET_SECONDS."""
    if not config["ENABLED"]:
        raise UpstreamFailed("disabled")
    deadline = _now() + TOTAL_BUDGET_SECONDS
    prompt = build_prompt(payload)
    context = tls_context(config)
    for model in (config["PRIMARY_MODEL"], config["FALLBACK_MODEL"]):
        answer = _ask_model(config, model, prompt, deadline, context)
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
