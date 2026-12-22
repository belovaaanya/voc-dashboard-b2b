#!/usr/bin/env python3
"""Проверки репозитория, выбранные по изменённым путям (AGENTS.md, Проверки).

  python3 tools/checks.py --changed [--base origin/main]   правки ветки и рабочей копии
  python3 tools/checks.py --staged                         индекс: так зовёт pre-commit
  python3 tools/checks.py --all                            весь набор
  python3 tools/checks.py --changed --list                 только показать выбор

Любая правка запускает базовые проверки (`groups` пуст), TRIGGERS добавляют медленные
группы. Путь, которого нет в TRIGGERS, запускает весь набор: новая папка не остаётся
без проверок молча. Выбранные проверки идут параллельно.
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from fnmatch import fnmatchcase
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PY = sys.executable

DATA = "data"
APP = "app"
ALL = "all"


@dataclass(frozen=True)
class Check:
    name: str
    command: tuple[str, ...]
    groups: frozenset[str]


CHECKS = (
    Check("node --test", ("node", "--test"), frozenset()),
    Check("tools/test_import.py", (PY, "tools/test_import.py"), frozenset({DATA})),
    Check("tools/test_pipeline.py", (PY, "tools/test_pipeline.py"), frozenset({DATA})),
    Check("tools/test_csv_import.py", (PY, "tools/test_csv_import.py"), frozenset({DATA, APP})),
    # --sample включает обещания data-model §9 — в data/ лежит только синтетика (§8).
    Check("tools/check_data.py --sample", (PY, "tools/check_data.py", "--sample"), frozenset({DATA})),
    Check("tools/xlsx_to_json.py", (PY, "tools/xlsx_to_json.py"), frozenset({DATA})),
    Check("app/test_app_services.py", (PY, "app/test_app_services.py"), frozenset({APP})),
    Check("tools/test_local_import.py", (PY, "tools/test_local_import.py"), frozenset({APP})),
    Check("tools/test_local_start.py", (PY, "tools/test_local_start.py"), frozenset({APP})),
    Check("tools/test_llm_gateway.py", (PY, "tools/test_llm_gateway.py"), frozenset({APP})),
    Check("tools/test_conclusion_eval.py", (PY, "tools/test_conclusion_eval.py"), frozenset({APP})),
    Check("tools/test_checks.py", (PY, "tools/test_checks.py"), frozenset()),
)

# Первое совпадение выигрывает. `dir/` — префикс; иначе glob, где `*` не переходит через `/`.
TRIGGERS = (
    (".github/", {ALL}),
    (".githooks/", {ALL}),
    ("tools/checks.py", {ALL}),
    ("tools/requirements*.txt", {ALL}),
    ("app/requirements*.txt", {ALL}),
    ("tools/*.mjs", set()),
    ("tools/*.py", {DATA, APP}),
    ("tools/fixtures/", {DATA}),
    ("data/", {DATA}),
    ("app/", {APP}),
    ("start.sh", {APP}),
    ("site/", set()),
    ("test/", set()),
    ("docs/", set()),
    ("release-site/", set()),
    ("*.md", set()),
    (".editorconfig", set()),
    (".gitignore", {APP}),
)


def matches(path: str, pattern: str) -> bool:
    if pattern.endswith("/"):
        return path.startswith(pattern)
    return path.count("/") == pattern.count("/") and fnmatchcase(path, pattern)


def groups_for(path: str) -> set[str]:
    for pattern, groups in TRIGGERS:
        if matches(path, pattern):
            return set(groups)
    return {ALL}


def select(paths) -> list[Check]:
    if not paths:
        return []
    groups = set().union(*(groups_for(p) for p in paths))
    if ALL in groups:
        return list(CHECKS)
    return [c for c in CHECKS if not c.groups or c.groups & groups]


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout


def config(key: str) -> str:
    """Пусто, если ключ не задан: `git config --get` тогда выходит с кодом 1."""
    return subprocess.run(["git", "config", "--get", key], cwd=ROOT, capture_output=True, text=True).stdout.strip()


def lines(text: str) -> list[str]:
    return [line for line in text.splitlines() if line]


def changed_paths(base: str) -> list[str]:
    start = git("merge-base", base, "HEAD").strip()
    tracked = lines(git("diff", "--name-only", "--no-renames", start))
    untracked = lines(git("ls-files", "--others", "--exclude-standard"))
    return sorted(set(tracked + untracked))


def staged_paths() -> list[str]:
    return lines(git("diff", "--cached", "--name-only", "--no-renames"))


def ensure_hooks() -> None:
    """Свежий worktree не наследует core.hooksPath при extensions.worktreeConfig — подключаем, как start.sh."""
    if os.environ.get("CI") or config("core.hooksPath"):
        return
    scope = "--worktree" if config("extensions.worktreeConfig") == "true" else "--local"
    git("config", scope, "core.hooksPath", ".githooks")
    print("checks: подключён хук .githooks/pre-commit (core.hooksPath был пуст).")


def check_env() -> dict[str, str]:
    """Без GIT_*: под pre-commit git песочницы теста писал бы в репозиторий. `python3` тестов — тот же, что у checks.py."""
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env["PATH"] = os.pathsep.join([str(Path(PY).parent), env.get("PATH", os.defpath)])
    return env


def run_one(check: Check) -> tuple[Check, int, float, str]:
    started = time.monotonic()
    result = subprocess.run(check.command, cwd=ROOT, capture_output=True, text=True, env=check_env())
    return check, result.returncode, time.monotonic() - started, result.stdout + result.stderr


def run(checks: list[Check]) -> int:
    ci = bool(os.environ.get("GITHUB_ACTIONS"))
    failed = []
    with ThreadPoolExecutor(max_workers=max(len(checks), 1)) as pool:
        for future in as_completed([pool.submit(run_one, c) for c in checks]):
            check, code, seconds, output = future.result()
            print(f"{'ok  ' if code == 0 else 'FAIL'} {seconds:6.1f}s  {check.name}", flush=True)
            if ci:
                print(f"::group::{check.name}\n{output}\n::endgroup::", flush=True)
            if code:
                failed.append((check, output))
    for check, output in failed:
        print(f"\n— {check.name} —\n" + "\n".join(output.splitlines()[-40:]), file=sys.stderr)
    if failed:
        print(f"\nchecks: упало {len(failed)} из {len(checks)}.", file=sys.stderr)
    return 1 if failed else 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    scope = parser.add_mutually_exclusive_group(required=True)
    scope.add_argument("--changed", action="store_true", help="правки от merge-base с --base и рабочая копия")
    scope.add_argument("--staged", action="store_true", help="файлы в индексе")
    scope.add_argument("--all", action="store_true", help="весь набор")
    parser.add_argument("--base", default="origin/main", help="база для --changed (по умолчанию origin/main)")
    parser.add_argument("--list", action="store_true", help="показать выбор и не запускать")
    args = parser.parse_args(argv)

    if args.all:
        checks = list(CHECKS)
        print("checks: весь набор.")
    else:
        paths = staged_paths() if args.staged else changed_paths(args.base)
        checks = select(paths)
        groups = sorted(set().union(*(groups_for(p) for p in paths))) if paths else []
        print(f"checks: {len(paths)} изменённых путей, группы: {', '.join(groups) or 'нет'}.")
    for check in checks:
        print(f"  · {check.name}")
    if args.list or not checks:
        return 0
    ensure_hooks()
    return run(checks)


if __name__ == "__main__":
    sys.exit(main())
