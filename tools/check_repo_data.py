#!/usr/bin/env python3
"""Guard против выгрузок в git: проверяет пути и размеры blob, содержимое не читает.

Режимы:
  --staged         файлы индекса, добавленные или изменённые в коммите (pre-commit);
  --tree           все файлы индекса — в CI это всё дерево checkout;
  --range A..B     каждый файл, добавленный или изменённый в коммитах диапазона:
                   выгрузка, удалённая следующим коммитом, всё равно осталась в истории;
  --new-commits R  то же для коммитов R, которых нет в других ветках origin (force-push).

Код выхода 1 и список «путь — причина», если что-то нарушает правило data-model §8.
"""
import argparse
import posixpath
import subprocess
import sys

# в data/ лежит только перечисленное: всё остальное (json, архив, любая выгрузка) — отказ
ALLOWED_DATA = {"data/voc-dashboard.xlsx"}
DATA_DIR = "data/"
FORBIDDEN_DIRS = {
    "data/local/": "каталог реальных выгрузок",
    "site/data/": "артефакт сборки",
}
TABLE_SUFFIXES = (".csv", ".tsv", ".xls", ".xlsx", ".xlsm", ".xlsb", ".ods", ".parquet", ".zip", ".7z", ".gz", ".tar", ".rar")
MAX_BLOB_BYTES = 5_000_000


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


def log_entries(*revs):
    # --raw -z: «:old new oldsha newsha status\0path\0» на каждый файл каждого коммита
    raw = git("log", "--raw", "-z", "--no-abbrev", "--no-renames",
              "--diff-filter=ACM", "--format=", *revs).split(b"\0")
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
    for prefix, reason in FORBIDDEN_DIRS.items():
        if path.startswith(prefix):
            return reason
    if size > MAX_BLOB_BYTES:
        return f"{size} байт, больше порога {MAX_BLOB_BYTES}"
    if path.startswith(DATA_DIR) and path not in ALLOWED_DATA:
        return "в data/ допустима только синтетика " + ", ".join(sorted(ALLOWED_DATA))
    if path not in ALLOWED_DATA and posixpath.basename(path).lower().endswith(TABLE_SUFFIXES):
        return "таблица или архив вне пути синтетики " + ", ".join(sorted(ALLOWED_DATA))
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
    mode.add_argument("--new-commits", metavar="REV")
    args = parser.parse_args(argv)

    if args.staged:
        entries = staged_entries()
    elif args.tree:
        entries = index_entries()
    elif args.range:
        entries = log_entries(args.range)
    else:
        entries = log_entries(args.new_commits, "--not", "--exclude=origin/main", "--exclude=origin/HEAD",
                              "--remotes=origin")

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
