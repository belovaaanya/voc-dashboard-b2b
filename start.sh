#!/usr/bin/env bash
# Локальный build и просмотр без вопросов; книга всегда из data/ проекта.
set -Eeuo pipefail

STEP="Переход в папку проекта"
trap 'code=$?; printf "\nОшибка: %s, код %s.\n" "$STEP" "$code" >&2; exit "$code"' ERR
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

STEP="Проверка окружения"
command -v python3 >/dev/null || { printf 'Ошибка: нужен python3.\n' >&2; exit 1; }
command -v node >/dev/null || { printf 'Ошибка: нужен Node.js.\n' >&2; exit 1; }
if [[ ! -f data/voc-dashboard.xlsx ]]; then
  printf 'Ошибка: source-missing — нет data/voc-dashboard.xlsx в папке проекта.\n' >&2
  exit 1
fi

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

LLM_STATE="off"
if [[ -n "${ANTHROPIC_API_KEY:-}" ]]; then
  STEP="Подготовка LLM"
  printf '%s…\n' "$STEP"
  if python3 -c 'from importlib.metadata import version; assert version("anthropic") == "1.9.0"' >/dev/null 2>&1 \
    || python3 -m pip install --disable-pip-version-check --no-input -r tools/requirements-llm.txt >/dev/null 2>&1; then
    LLM_STATE="on"
  else
    LLM_STATE="no-sdk"
  fi
fi

STEP="Проверка книги"
printf '%s…\n' "$STEP"
python3 tools/check_data.py --source data/voc-dashboard.xlsx --local --safe-report

STEP="Сборка JSON для сайта"
printf '%s…\n' "$STEP"
python3 tools/xlsx_to_json.py --source data/voc-dashboard.xlsx --local --out site/data >/dev/null 2>&1

STEP="Расчёт таблицы аномалий"
printf '%s…\n' "$STEP"
node tools/anomaly_table.mjs --source data --out dist/anomalies >/dev/null 2>&1

STEP="Запуск локального просмотра"
printf '\nДанные сайта: site/data/\nАномалии: dist/anomalies/anomalies.json и anomalies.csv\n'
case "$LLM_STATE" in
  on) printf 'LLM для «Главного вывода»: включена, ключ из ANTHROPIC_API_KEY, модель %s.\n' "${VOC_LLM_MODEL:-по умолчанию}" ;;
  no-sdk) printf 'LLM для «Главного вывода»: выключена — не установился SDK из tools/requirements-llm.txt; вывод расчётный.\n' ;;
  *) printf 'LLM для «Главного вывода»: выключена — задайте ANTHROPIC_API_KEY перед запуском; без неё вывод расчётный.\n' ;;
esac
python3 tools/local_server.py
