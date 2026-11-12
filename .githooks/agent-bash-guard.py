#!/usr/bin/env python3
"""PreToolUse-хук агента (.claude/settings.json): запрещает обходы git-хуков и guard'а выгрузок.

Вход — JSON вызова Bash на stdin. Запрет — код 2 и причина в stderr: агент видит её
и не выполняет команду. Разбираются токены команды, а не подстроки: упоминание
флага в тексте коммита или в аргументе grep не блокируется.
"""
import json
import os
import re
import shlex
import sys

SAFE_HOOKS_PATH = ".githooks"
SEPARATORS = set(";&|()<>\n")
WRAPPERS = {"env", "command", "exec", "sudo", "nohup", "time", "nice", "builtin", "xargs", "timeout", "stdbuf", "watch"}
SHELLS = {"sh", "bash", "zsh", "dash", "ksh"}
GIT_VALUE_OPTIONS = {"-c", "-C", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"}
CONFIG_PAIR_OPTIONS = {"-c", "--config-env"}
MUTATING_CONFIG_FLAGS = {"--unset", "--unset-all", "--replace-all", "--add", "-e", "--edit",
                         "--remove-section", "--rename-section"}
READ_FLAGS = {"--get", "--get-all", "--get-regexp", "--list", "-l"}
UNSAFE_SCOPES = {"--global", "--system", "--file", "-f", "--blob"}
# опции git commit, чьё значение — текст или путь: во флаги не разбирается
COMMIT_VALUE_LONG = {"--message", "--file", "--reuse-message", "--reedit-message", "--author",
                     "--date", "--template", "--cleanup", "--fixup", "--squash", "--trailer"}
COMMIT_VALUE_SHORT = set("mFCct")
PROTECTED_PATHS = (".githooks", ".claude/settings.json")


def segments(command):
    lex = shlex.shlex(command, posix=True, punctuation_chars="".join(SEPARATORS))
    lex.whitespace_split = True
    lex.whitespace = " \t\r"
    lex.commenters = ""
    current = []
    try:
        for token in lex:
            if token and set(token) <= SEPARATORS:
                if current:
                    yield current
                current = []
            else:
                current.append(token)
    except ValueError:
        # незакрытая кавычка (heredoc, $'…'): проверяется каждый кусок между разделителями
        for piece in re.split(r"[;&|\n]", command):
            if piece.split():
                yield piece.split()
        return
    if current:
        yield current


def is_assignment(token):
    return re.match(r"[A-Za-z_][A-Za-z0-9_]*=", token) is not None


def prefix_of(arg, option, minimum):
    """arg — однозначная сокращённая запись длинной опции (git принимает `--no-verif`)."""
    name = arg.split("=", 1)[0]
    return arg.startswith("--") and len(name) >= minimum and option.startswith(name)


def short_flags(args, value_short=frozenset()):
    flags, skip = set(), False
    for arg in args:
        if skip:
            skip = False
            continue
        if arg == "--":
            break
        if re.fullmatch(r"-[A-Za-z]+.*", arg) and not arg.startswith("--"):
            for pos, ch in enumerate(arg[1:]):
                flags.add(ch)
                if ch in value_short:
                    skip = pos == len(arg) - 2
                    break
    return flags


def long_args(args, value_long, value_short=frozenset()):
    """Длинные опции команды без значений опций, которые принимают текст."""
    result, skip = [], False
    for arg in args:
        if skip:
            skip = False
            continue
        if arg == "--":
            break
        name = arg.split("=", 1)[0]
        if arg.startswith("--") and name in value_long and "=" not in arg:
            skip = True
        elif arg.startswith("--"):
            result.append(arg)
        elif re.fullmatch(r"-[A-Za-z]+", arg) and arg[-1] in value_short:
            skip = True
    return result


def hooks_path_reason(settings, pairs):
    """settings — аргументы git config или пары `ключ=значение` из `git -c`."""
    if not any("hookspath" in s.lower() for s in settings):
        return None
    if pairs:
        own = [s.partition("=")[2] for s in settings if "hookspath" in s.lower()]
        return None if all(v == SAFE_HOOKS_PATH for v in own) else "смена core.hooksPath отключает pre-commit"
    if READ_FLAGS & set(settings):
        return None
    if UNSAFE_SCOPES & set(settings):
        return "смена core.hooksPath вне репозитория отключает pre-commit"
    positional = [s for s in settings if not s.startswith("-")]
    if not (MUTATING_CONFIG_FLAGS & set(settings)):
        if len(positional) == 1 or positional[:1] == ["get"]:
            return None
    if positional and positional[-1] == SAFE_HOOKS_PATH and not (MUTATING_CONFIG_FLAGS & set(settings)):
        return None
    return "смена core.hooksPath отключает pre-commit"


def git_reasons(words):
    options, i = [], 1
    while i < len(words) and words[i].startswith("-"):
        if words[i].startswith("--config-env="):
            options.append(("--config-env", words[i].split("=", 1)[1]))
            i += 1
        elif words[i] in GIT_VALUE_OPTIONS and i + 1 < len(words):
            options.append((words[i], words[i + 1]))
            i += 2
        else:
            options.append((words[i], None))
            i += 1
    sub = words[i] if i < len(words) else ""
    args = words[i + 1:]
    found = []

    config_pairs = [value for flag, value in options if flag in CONFIG_PAIR_OPTIONS and value]
    if any(value.lower().startswith("alias.") for value in config_pairs):
        found.append("алиас git скрывает флаги от проверки")
    reason = hooks_path_reason(config_pairs, pairs=True)
    if reason:
        found.append(reason)

    if sub == "config":
        if any(a.lower().startswith("alias.") for a in args):
            found.append("алиас git скрывает флаги от проверки")
        reason = hooks_path_reason(args, pairs=False)
        if reason:
            found.append(reason)

    is_commit = sub == "commit"
    options_without_text = long_args(args, COMMIT_VALUE_LONG if is_commit else set(),
                                     COMMIT_VALUE_SHORT if is_commit else frozenset())
    if any(prefix_of(a, "--no-verify", 6) for a in options_without_text):
        found.append("--no-verify пропускает pre-commit: автор, выгрузки, тесты")
    if sub in ("add", "stage") and (
        any(prefix_of(a, "--force", 3) for a in long_args(args, set()))
        or "f" in short_flags(args)
    ):
        found.append("git add -f кладёт в индекс файлы из .gitignore — выгрузки и site/data")
    if sub == "commit" and "n" in short_flags(args, COMMIT_VALUE_SHORT):
        found.append("git commit -n — то же, что --no-verify")
    return found


def protected_path_reason(command_word, args):
    touches = any(p in arg for arg in args for p in PROTECTED_PATHS)
    if not touches:
        return None
    if command_word == "chmod" and all(re.fullmatch(r"(a|u|ug|ugo)?\+x|0?7[0-7]{2}|-R", a)
                                       or any(p in a for p in PROTECTED_PATHS) for a in args):
        return None
    if command_word in {"chmod", "rm", "mv", "unlink", "ln", "truncate", "chattr"}:
        return "правка прав или удаление файлов хуков отключает проверки"
    return None


def segment_reasons(words):
    found = []
    for token in words:
        name = token.split("=", 1)[0]
        if is_assignment(token) and (name == "ALLOW_XLSX_COMMIT" or name.startswith("GIT_CONFIG")):
            found.append(f"{name} обходит guard выгрузок или конфиг хуков")
    words = [w.lstrip("`") for w in words]
    i = 0
    while i < len(words) and (is_assignment(words[i]) or os.path.basename(words[i]) in WRAPPERS
                              or (i > 0 and (words[i].startswith("-")
                                             or re.fullmatch(r"\d+[smhd]?", words[i])))):
        i += 1
    rest = words[i:]
    if not rest:
        return found
    word = os.path.basename(rest[0])
    if word == "git":
        found += git_reasons(rest)
    elif word in SHELLS and "-c" in rest[1:] and rest.index("-c") + 1 < len(rest):
        found += command_reasons(rest[rest.index("-c") + 1])
    elif word == "eval":
        found += command_reasons(" ".join(rest[1:]))
    else:
        reason = protected_path_reason(word, rest[1:])
        if reason:
            found.append(reason)
    return found


def command_reasons(command):
    found = []
    for words in segments(command):
        found += segment_reasons(words)
    return found


def main():
    payload = json.load(sys.stdin)
    command = (payload.get("tool_input") or {}).get("command") or ""
    found = list(dict.fromkeys(command_reasons(command)))
    if not found:
        return 0
    print("Команда запрещена правилами репозитория (AGENTS.md, Git): " + "; ".join(found)
          + ". Исправьте причину, из-за которой падает проверка, а не обходите её.", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
