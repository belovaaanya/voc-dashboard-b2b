"""Эвал промпта «Главного вывода»: прогон кейсов через LLM-шлюз и проверка ответов по правилам.

Запускать перед каждой правкой `INSTRUCTIONS` или моделей в `tools/llm_gateway.py` там, где шлюз
доступен (`python3 tools/llm_gateway.py --status` — не `off`). Каждый вызов платный.

    python3 tools/conclusion_eval.py --list
    python3 tools/conclusion_eval.py [--models primary,fallback] [--repeat 3] [--case ID] [--out data/local/eval.json]
"""

import argparse
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import llm_gateway as gw  # noqa: E402
from conclusion_eval_cases import CASES  # noqa: E402

SIDES = (("antidriver", "antidrivers"), ("driver", "drivers"))
MIN_WORDS, MAX_WORDS = 3, 10
SCALE = (1, 5)
ALLOWED_LATIN = {"VOC", "iOS", "Android", "Excel", "AI"}
ADVICE = re.compile(r"\b(?:рекоменд\w*|следует|необходимо|нужно|надо|стоит|важно|советуем|предлагаем)\b", re.IGNORECASE)
LATIN = re.compile(r"[A-Za-z][A-Za-z-]*")
SHORT_DATE = re.compile(r"(?<![\d.,])(0?[1-9]|[12]\d|3[01])\.(0?[1-9]|1[0-2])(?:\.\d{2,4})?(?![\d,]|\.\d)")
DOT_DECIMAL = re.compile(r"(?<![\w.])\d+\.\d+(?![\w.])")
# Разряды — неразрывным или обычным пробелом: «2 400» (ui-texts §9).
NUMBER = re.compile(r"(?<![\w.,+\-−])([+\-−]?)(\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)")
# Подписи — только из этих полей: коды direction, tone, severity и т. п. модель называть не должна.
LABEL_FIELDS = {"channel": None, "filters": ("dimension", "values"), "anomalies": ("dimension", "item"),
                "antidrivers": ("name", "type"), "drivers": ("name", "type")}
ISO_DATE = re.compile(r"(\d{4})-(\d{2})-(\d{2})")
WORD = re.compile(r"[\w«»]", re.UNICODE)

CHECK_TITLES = {
    "format": "ответ не JSON по схеме",
    "side": "заполнена не та сторона",
    "name": "причины нет во входе",
    "expect": "не та главная причина",
    "length": f"текст не {MIN_WORDS}–{MAX_WORDS} слов",
    "numbers": "число или дата не из входа",
    "decimal": "дробь через точку, а не запятую",
    "latin": "латиница вне словаря",
    "advice": "рекомендация",
}


def _walk(value):
    if isinstance(value, dict):
        for item in value.values():
            yield from _walk(item)
    elif isinstance(value, list):
        for item in value:
            yield from _walk(item)
    else:
        yield value


def input_facts(payload):
    """Числа, даты (день, месяц) и подписи входа: только на них текст модели вправе ссылаться."""
    numbers, dates, labels = set(SCALE), set(), set()
    for value in _walk(payload):
        if isinstance(value, bool) or value is None:
            continue
        if isinstance(value, (int, float)):
            numbers.add(value)
        elif isinstance(value, str):
            for year, month, day in ISO_DATE.findall(value):
                dates.add((int(day), int(month)))
                numbers.update((int(day), int(year)))
    for field, keys in LABEL_FIELDS.items():
        value = payload.get(field)
        items = [value] if keys is None else [item.get(key) for item in value or [] for key in keys]
        labels.update(label for label in _walk(items) if isinstance(label, str) and label)
    return numbers, dates, labels


def _without_labels(text, labels):
    for label in sorted(labels, key=len, reverse=True):
        text = text.replace(label, " ")
    return text


def _known_number(sign, digits, numbers):
    digits = re.sub(r"[ \u00a0\u202f]", "", digits).replace(",", ".")
    shown = float(digits)
    places = len(digits.partition(".")[2])
    for value in numbers:
        rounded = round(value if sign else abs(value), places)
        if sign:
            shown_signed = shown if sign == "+" else -shown
            if abs(rounded - shown_signed) < 1e-9:
                return True
        elif abs(rounded - shown) < 1e-9:
            return True
    return False


def text_failures(text, facts):
    numbers, dates, labels = facts
    failures = []
    words = [token for token in text.split() if WORD.search(token)]
    if not MIN_WORDS <= len(words) <= MAX_WORDS:
        failures.append("length")
    free = _without_labels(text, labels)
    if ADVICE.search(free):
        failures.append("advice")
    known_latin = ALLOWED_LATIN | {word for label in labels for word in LATIN.findall(label)}
    if any(word not in known_latin for word in LATIN.findall(free)):
        failures.append("latin")
    unknown_date = any((int(day), int(month)) not in dates for day, month in SHORT_DATE.findall(free))
    free = SHORT_DATE.sub(" ", free)
    if DOT_DECIMAL.search(free):
        failures.append("decimal")
        free = DOT_DECIMAL.sub(" ", free)
    unknown_number = any(not _known_number(sign, digits, numbers) for sign, digits in NUMBER.findall(free))
    if unknown_date or unknown_number:
        failures.append("numbers")
    return failures


def check_answer(case, answer):
    """Коды нарушенных правил (`CHECK_TITLES`); пустой список — ответ годен."""
    payload = case["payload"]
    failures = []
    named = []
    for key, source in SIDES:
        factor = answer[key]
        if bool(payload[source]) != (factor is not None):
            failures.append("side")
            continue
        if factor is None:
            continue
        named.append(factor["name"])
        if factor["name"] not in {item["name"] for item in payload[source]}:
            failures.append("name")
    if case.get("expect") and case["expect"] not in named:
        failures.append("expect")
    facts = input_facts(payload)
    texts = [answer[key]["why"] for key, _ in SIDES if answer[key]] + [answer["summary"]]
    for text in texts:
        failures.extend(text_failures(text, facts))
    return sorted(set(failures), key=list(CHECK_TITLES).index)


def prompt_version():
    return hashlib.sha256(gw.INSTRUCTIONS.encode()).hexdigest()[:12]


def ask_once(config, model, payload, context):
    """Одна попытка без повторов и без резервной модели: эвал меряет каждую модель отдельно.

    Возвращает (raw, answer | None, gateway_error | None).
    """
    prompt = gw.build_prompt(payload)
    timeout = gw.REQUEST_TIMEOUT_SECONDS
    try:
        raw = gw._within(timeout, lambda: gw._post(config, model, prompt, timeout, context))
    except Exception as error:  # noqa: BLE001 — сеть, HTTP и таймаут — сбой шлюза, а не промпта
        return None, None, type(error).__name__
    try:
        return raw, gw.parse_answer(raw), None
    except gw.UpstreamFailed:
        return raw, None, None


def run(config, models, cases, repeat, out=print):
    context = gw.tls_context(config)
    results = []
    first = True
    for model in models:
        for case in cases:
            for attempt in range(1, repeat + 1):
                if not first:
                    gw._sleep(config["DELAY_BETWEEN_REQUESTS"])
                first = False
                raw, answer, error = ask_once(config, model, case["payload"], context)
                failures = [] if error else (["format"] if answer is None else check_answer(case, answer))
                results.append({"model": model, "case": case["id"], "attempt": attempt, "error": error,
                                "failures": failures, "answer": answer, "raw": raw if failures else None})
                mark = "сбой шлюза" if error else ("ok" if not failures else ", ".join(failures))
                out(f"{model} · {case['id']} #{attempt}: {mark}")
    return results


def summary_lines(results, models):
    lines = []
    for model in models:
        rows = [row for row in results if row["model"] == model]
        answered = [row for row in rows if not row["error"]]
        passed = [row for row in answered if not row["failures"]]
        lines.append(f"{model}: {len(passed)}/{len(answered)} ответов без нарушений, сбоев шлюза {len(rows) - len(answered)}")
        for row in answered:
            if row["failures"]:
                reasons = "; ".join(CHECK_TITLES[code] for code in row["failures"])
                shown = json.dumps(row["answer"], ensure_ascii=False) if row["answer"] else (row["raw"] or "")[-300:]
                lines.append(f"  {row['case']} #{row['attempt']}: {reasons} — {shown}")
    return lines


def parse_args(argv):
    parser = argparse.ArgumentParser(description="Эвал промпта «Главного вывода» через LLM-шлюз")
    parser.add_argument("--models", default="primary,fallback",
                        help="primary, fallback или оба через запятую")
    parser.add_argument("--repeat", type=int, default=3, help="прогонов на кейс: ответ при temperature > 0 случаен")
    parser.add_argument("--case", action="append", default=[], help="только этот кейс; можно несколько раз")
    parser.add_argument("--out", type=Path, help="JSON-отчёт; реальные результаты держать в data/local/")
    parser.add_argument("--list", action="store_true", help="показать кейсы без вызова шлюза")
    args = parser.parse_args(argv)
    if args.repeat < 1:
        parser.error("--repeat должен быть не меньше 1")
    roles = [role.strip() for role in args.models.split(",") if role.strip()]
    if not roles or set(roles) - {"primary", "fallback"}:
        parser.error("--models: primary, fallback или оба")
    known = {case["id"] for case in CASES}
    if set(args.case) - known:
        parser.error(f"неизвестный кейс: {', '.join(sorted(set(args.case) - known))}")
    return args, roles


def main(argv=None, out=print):
    args, roles = parse_args(sys.argv[1:] if argv is None else argv)
    cases = [case for case in CASES if not args.case or case["id"] in args.case]
    if args.list:
        for case in cases:
            out(f"{case['id']}: {case['note']}" + (f" → {case['expect']}" if case.get("expect") else ""))
        return 0
    config = gw.load_config()
    if not config["ENABLED"]:
        out("LLM-шлюз не настроен: нужны SYSTEM_ID, AUTH_TOKEN и LLM_API_URL в окружении или .env")
        return 2
    models = [config["PRIMARY_MODEL" if role == "primary" else "FALLBACK_MODEL"] for role in roles]
    out(f"промпт {prompt_version()} · кейсов {len(cases)} · повторов {args.repeat} · вызовов {len(cases) * args.repeat * len(models)}")
    results = run(config, models, cases, args.repeat, out)
    for line in summary_lines(results, models):
        out(line)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps({
            "prompt": prompt_version(), "created": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "temperature": config["TEMPERATURE"], "models": models, "repeat": args.repeat, "results": results,
        }, ensure_ascii=False, indent=1), encoding="utf-8")
    return 0 if all(not row["error"] and not row["failures"] for row in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
