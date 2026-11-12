#!/usr/bin/env python3
"""Правка расчётов или блоков приходит вместе с документацией (AGENTS.md, Проверки).

Диапазон, который трогает site/js/core/ или site/js/blocks/, обязан трогать и
docs/change-log.md, и ещё один документ в docs/. Исключение — метка [no-doc] в
сообщении любого коммита диапазона: после merge-коммита в main остаются только
сообщения коммитов, поэтому описание pull request метку не даёт.

  python3 tools/check_docs_touch.py --range BASE..HEAD
"""
import argparse
import subprocess
import sys

WATCHED = ("site/js/core/", "site/js/blocks/")
CHANGE_LOG = "docs/change-log.md"
MARKER = "[no-doc]"


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def verdict(files, messages):
    """Пустая строка — порядок; иначе причина отказа."""
    watched = sorted(f for f in files if f.startswith(WATCHED))
    if not watched or MARKER in messages:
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
    args = parser.parse_args(argv)

    base, _, head = args.range.replace("...", "..").partition("..")
    # от общего предка: ушедшая вперёд база не должна выглядеть как откат её правок
    try:
        start = git("merge-base", base, head).strip()
    except subprocess.CalledProcessError:
        start = base
    files = [f for f in git("diff", "--name-only", "--no-renames", start, head).splitlines() if f]
    messages = git("log", "--format=%B", f"{base}..{head}")

    reason = verdict(files, messages)
    if not reason:
        return 0
    print(f"check_docs_touch: {reason}.", file=sys.stderr)
    print(f"Обновите документацию блока и строку в {CHANGE_LOG} или, если поведение не менялось, "
          f"добавьте {MARKER} в сообщение коммита.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
