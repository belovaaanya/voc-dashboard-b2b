#!/usr/bin/env python3
"""Правка расчётов или блоков приходит вместе с документацией (AGENTS.md, Правила).

Диапазон, который трогает site/js/core/ или site/js/blocks/, обязан трогать и
docs/change-log.md, и ещё один документ в docs/. Исключение — метка [no-doc] в
сообщении коммита диапазона или в тексте --pr-body (только для pull request).

  python3 tools/check_docs_touch.py --range BASE..HEAD [--pr-body-file FILE]
"""
import argparse
import subprocess
import sys

WATCHED = ("site/js/core/", "site/js/blocks/")
CHANGE_LOG = "docs/change-log.md"
MARKER = "[no-doc]"


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def verdict(files, texts):
    """Пустая строка — порядок; иначе причина отказа."""
    watched = sorted(f for f in files if f.startswith(WATCHED))
    if not watched:
        return ""
    if any(MARKER in text for text in texts):
        return ""
    docs = {f for f in files if f.startswith("docs/")}
    missing = []
    if CHANGE_LOG not in docs:
        missing.append(CHANGE_LOG)
    if not docs - {CHANGE_LOG}:
        missing.append("документ поведения в docs/")
    if not missing:
        return ""
    return ("изменены " + ", ".join(watched[:5]) + (" …" if len(watched) > 5 else "")
            + "; нет: " + ", ".join(missing))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--range", required=True, metavar="BASE..HEAD")
    parser.add_argument("--pr-body-file")
    args = parser.parse_args(argv)

    files = [f for f in git("diff", "--name-only", args.range).splitlines() if f]
    log_range = args.range.replace("...", "..")
    texts = [git("log", "--format=%B", log_range)]
    if args.pr_body_file:
        with open(args.pr_body_file, encoding="utf-8") as body:
            texts.append(body.read())

    reason = verdict(files, texts)
    if not reason:
        return 0
    print(f"check_docs_touch: {reason}.", file=sys.stderr)
    print(f"Обновите документацию блока и строку в {CHANGE_LOG} или, если поведение не менялось, "
          f"добавьте {MARKER} в сообщение коммита.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
