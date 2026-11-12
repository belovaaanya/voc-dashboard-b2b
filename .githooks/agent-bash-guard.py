#!/usr/bin/env python3
"""PreToolUse-хук агента (.claude/settings.json): запрещает команды в обход git-хуков и guard'а выгрузок.

Вход — JSON вызова Bash на stdin. Запрет — код 2 и причина в stderr: агент видит её
и не выполняет команду. Обход нужен — его делает человек в своём терминале.
"""
import json
import re
import shlex
import sys

# короткие опции git commit, за которыми идёт значение: оно не разбирается как флаги
COMMIT_VALUE_SHORT = set("mFCct")


def tokens(segment):
    try:
        return shlex.split(segment)
    except ValueError:
        return segment.split()


def git_parts(words):
    """(глобальные опции, подкоманда, аргументы) для слова git в команде."""
    i = words.index("git") + 1
    options = []
    while i < len(words) and words[i].startswith("-"):
        options.append(words[i])
        if words[i] in ("-c", "-C") and i + 1 < len(words):
            options.append(words[i + 1])
            i += 1
        i += 1
    sub = words[i] if i < len(words) else ""
    return options, sub, words[i + 1:]


def short_flags(args, value_short=frozenset()):
    flags, skip = set(), False
    for arg in args:
        if skip:
            skip = False
            continue
        if arg == "--":
            break
        if re.fullmatch(r"-[A-Za-z]+", arg):
            for pos, ch in enumerate(arg[1:]):
                flags.add(ch)
                if ch in value_short:
                    skip = pos == len(arg) - 2
                    break
    return flags


def reasons_for(segment):
    words = tokens(segment)
    found = []
    for word in words:
        if " " in word and "git" in word:
            found += reasons_for_command(word)
    if "git" not in words:
        return found
    options, sub, args = git_parts(words)
    hooks_path = any("hookspath" in w.lower() and not w.endswith("=.githooks") for w in options)
    if sub == "config" and any("hookspath" in a.lower() for a in args):
        reading = {"--get", "--list", "-l", "--get-all"} & set(args)
        hooks_path = hooks_path or not (reading or args[-1] == ".githooks")
    if hooks_path:
        found.append("смена core.hooksPath отключает pre-commit")
    if sub == "add" and ("--force" in args or "f" in short_flags(args)):
        found.append("git add -f/--force кладёт в индекс файлы из .gitignore — выгрузки и site/data")
    if sub == "commit" and "n" in short_flags(args, COMMIT_VALUE_SHORT):
        found.append("git commit -n — то же, что --no-verify")
    return found


def reasons_for_command(command):
    found = []
    if "--no-verify" in command:
        found.append("--no-verify пропускает pre-commit: автор, выгрузки, тесты")
    if "ALLOW_XLSX_COMMIT" in command:
        found.append("ALLOW_XLSX_COMMIT — снятый обход guard'а выгрузок")
    for segment in re.split(r"&&|\|\||[;|\n]", command):
        found += reasons_for(segment)
    return found


def main():
    payload = json.load(sys.stdin)
    command = (payload.get("tool_input") or {}).get("command") or ""
    found = list(dict.fromkeys(reasons_for_command(command)))
    if not found:
        return 0
    print("Команда запрещена правилами репозитория (AGENTS.md, Git): " + "; ".join(found)
          + ". Исправьте причину, из-за которой падает проверка, а не обходите её.", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
