#!/usr/bin/env bash
# Локальный build и просмотр без вопросов. Источник — CSV-фрагменты data/local/csv/,
# иначе книга data/local/voc-dashboard.xlsx (обе вне git), иначе синтетика data/voc-dashboard.xlsx.
set -Eeuo pipefail

STEP="Переход в папку проекта"
trap 'code=$?; printf "\nОшибка: %s, код %s.\n" "$STEP" "$code" >&2; exit "$code"' ERR
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

STEP="Проверка окружения"
command -v python3 >/dev/null || { printf 'Ошибка: нужен python3.\n' >&2; exit 1; }
command -v node >/dev/null || { printf 'Ошибка: нужен Node.js.\n' >&2; exit 1; }
if [[ -n "$(find data/local/csv -maxdepth 1 -type f -iname '*.csv' ! -name '.*' ! -name '~$*' -print 2>/dev/null || true)" ]]; then
  SOURCE=data/local/csv
  SOURCE_KIND="локальные CSV-фрагменты"
elif [[ -f data/local/voc-dashboard.xlsx ]]; then
  SOURCE=data/local/voc-dashboard.xlsx
  SOURCE_KIND="локальная выгрузка"
elif [[ -f data/voc-dashboard.xlsx ]]; then
  SOURCE=data/voc-dashboard.xlsx
  SOURCE_KIND="синтетика"
else
  printf 'Ошибка: source-missing — нет data/local/voc-dashboard.xlsx и data/voc-dashboard.xlsx в папке проекта.\n' >&2
  exit 1
fi

# pre-commit (автор, выгрузки, тесты): подключается один раз, если не задан свой hooksPath.
if [[ -f .githooks/pre-commit ]] && command -v git >/dev/null \
   && [[ "$(git rev-parse --show-toplevel 2>/dev/null)" == "$(pwd -P)" ]] \
   && [[ -z "$(git config --get core.hooksPath || true)" ]]; then
  git config core.hooksPath .githooks
  printf 'Git: подключён хук .githooks/pre-commit — автор, выгрузки и тесты перед коммитом.\n'
fi
printf 'Книга: %s (%s).\n' "$SOURCE" "$SOURCE_KIND"

STEP="Подготовка Python"
printf '%s…\n' "$STEP"
if [[ ! -x .venv/bin/python3 ]]; then
  python3 -m venv .venv >/dev/null 2>&1
fi
export PATH="$PWD/.venv/bin:$PATH"
if ! python3 -c 'from importlib.metadata import version; assert version("openpyxl") == "3.1.5"' >/dev/null 2>&1; then
  STEP="Установка зависимостей"
  printf '%s…\n' "$STEP"
  python3 -m pip install --disable-pip-version-check --no-input -r tools/requirements.txt >/dev/null 2>&1
fi

STEP="Проверка книги"
printf '%s…\n' "$STEP"
# Кэш разбора в каталоге вне git: книгу читает только первый шаг первого запуска.
CACHE_DIR=data/local/.cache
python3 tools/check_data.py --source "$SOURCE" --local --safe-report --cache-dir "$CACHE_DIR"

STEP="Сборка JSON для сайта"
printf '%s…\n' "$STEP"
python3 tools/xlsx_to_json.py --source "$SOURCE" --local --out site/data --cache-dir "$CACHE_DIR" >/dev/null 2>&1

STEP="Расчёт таблицы аномалий"
printf '%s…\n' "$STEP"
node tools/anomaly_table.mjs --source data --out dist/anomalies >/dev/null 2>&1

STEP="Запуск локального просмотра"
printf '\nДанные сайта: site/data/\nАномалии: dist/anomalies/anomalies.json и anomalies.csv\n'
LLM_STATE="$(python3 tools/llm_gateway.py --status 2>/dev/null || true)"
case "$LLM_STATE" in
  on) printf 'LLM для «Главного вывода»: включена, настройки из .env или окружения.\n' ;;
  on-noverify) printf 'LLM для «Главного вывода»: включена, проверка сертификата выключена (LLM_VERIFY_TLS=0) — только во внутренней сети.\n' ;;
  *) printf 'LLM для «Главного вывода»: выключена — впишите SYSTEM_ID, AUTH_TOKEN и LLM_API_URL в файл .env в папке проекта; без них вывод расчётный.\n' ;;
esac
python3 tools/local_server.py
