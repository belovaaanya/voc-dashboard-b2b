#!/usr/bin/env python3
"""Guard против выгрузок в git: проверяет пути и размеры blob, содержимое не читает.

Режимы:
  --staged         файлы индекса, добавленные или изменённые в коммите (pre-commit);
  --tree           все файлы индекса — в CI это всё дерево checkout;
  --range A..B     каждый файл, добавленный или изменённый в коммитах диапазона:
                   выгрузка, удалённая следующим коммитом, всё равно осталась в истории.

Код выхода 1 и список «путь — причина», если что-то нарушает правило data-model §8.
"""
import argparse
import subprocess
import sys

SYNTHETIC_BOOKS = {"data/voc-dashboard.xlsx"}
# Синтетика весит ~1,5 МБ; книга крупнее похожа на реальную выгрузку.
MAX_BOOK_BYTES = 5_000_000
BOOK_SUFFIXES = (".xlsx", ".xlsm", ".xls")
FORBIDDEN_DIRS = {
    "data/local/": "каталог реальных выгрузок",
    "site/data/": "артефакт сборки",
}


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True).stdout


def blob_sizes(shas):
    unique = sorted(set(shas))
    if not unique:
        return {}
    out = subprocess.run(
        ["git", "cat-file", "--batch-check=%(objectname) %(objectsize)"],
        input="\n".join(unique).encode() + b"\n",
        check=True, capture_output=True,
    ).stdout.decode()
    sizes = {}
    for line in out.splitlines():
        sha, size = line.split(" ", 1)
        sizes[sha] = int(size) if size.isdigit() else 0
    return sizes


def index_entries(only=None):
    """(path, blob sha) из индекса; only — ограничить этими путями."""
    entries = []
    for record in git("ls-files", "-s", "-z").split(b"\0"):
        if not record:
            continue
        meta, path = record.split(b"\t", 1)
        path = path.decode()
        if only is None or path in only:
            entries.append((path, meta.split()[1].decode()))
    return entries


def staged_entries():
    names = git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z")
    return index_entries({n.decode() for n in names.split(b"\0") if n})


def range_entries(spec):
    # --raw -z: «:old new oldsha newsha status\0path\0» на каждый файл каждого коммита
    raw = git("log", "--raw", "-z", "--no-abbrev", "--no-renames",
              "--diff-filter=ACM", "--format=", spec).split(b"\0")
    entries, i = [], 0
    while i < len(raw):
        head = raw[i].strip(b"\n")
        if head.startswith(b":"):
            entries.append((raw[i + 1].decode(), head.split()[3].decode()))
            i += 2
        else:
            i += 1
    return entries


def violation(path, size):
    lower = path.lower()
    for prefix, reason in FORBIDDEN_DIRS.items():
        if path.startswith(prefix):
            return reason
    if lower.endswith(".csv"):
        return "CSV — формат реальных выгрузок, в git их нет"
    if lower.endswith(BOOK_SUFFIXES):
        if path not in SYNTHETIC_BOOKS:
            return "книга вне пути синтетики " + ", ".join(sorted(SYNTHETIC_BOOKS))
        if size > MAX_BOOK_BYTES:
            return f"{size} байт, больше {MAX_BOOK_BYTES}"
    return None


def find_violations(entries):
    sizes = blob_sizes(sha for _, sha in entries)
    found = {}
    for path, sha in entries:
        reason = violation(path, sizes.get(sha, 0))
        if reason:
            found[path] = reason
    return found


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--staged", action="store_true")
    mode.add_argument("--tree", action="store_true")
    mode.add_argument("--range", metavar="A..B")
    args = parser.parse_args(argv)

    if args.staged:
        entries = staged_entries()
    elif args.tree:
        entries = index_entries()
    else:
        entries = range_entries(args.range)

    found = find_violations(entries)
    if not found:
        return 0
    print("check_repo_data: в git похоже на реальную выгрузку (docs/data-model.md §8):", file=sys.stderr)
    for path, reason in sorted(found.items()):
        print(f"  {path} — {reason}", file=sys.stderr)
    if args.staged:
        print("Убрать из индекса: git restore --staged <файл>", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
