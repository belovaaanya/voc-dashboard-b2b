# Дашборд VOC для PO B2B

Статическая страница на GitHub Pages, свёрстанная по макету из Figma. Данные
дашборд читает из файлов, которые лежат рядом с сайтом; backend отсутствует.

Дашборд отвечает не на вопрос «какой VOC», а на вопрос **«почему он такой»** —
связывает динамику метрики, антидрайверы и события в одну историю.

**Статус:** готов pipeline данных и каркас UI — токены, сетка, загрузка,
служебные состояния, шапка. Блоки с данными не свёрстаны.
Текущее состояние — [PROGRESS.md](PROGRESS.md).

---

## Документация

| Документ | О чём |
| --- | --- |
| [docs/requirements.md](docs/requirements.md) | Что должен делать дашборд, приоритеты P0/P1/P2, открытые вопросы |
| [docs/decisions.md](docs/decisions.md) | Решения по умолчанию (`D-xx`) с условиями пересмотра |
| [docs/design-validation.md](docs/design-validation.md) | Где макет нельзя воспроизводить и что делать вместо этого (`V-xx`) |
| [docs/design-spec.md](docs/design-spec.md) | Замеры сетки и блоков, палитра |
| [docs/data-model.md](docs/data-model.md) | Структура выгрузки, что из чего считается, подводные камни |
| [docs/ui-shell.md](docs/ui-shell.md) | Каркас UI: токены, сетка, слой загрузки, служебные состояния, состояние в URL |
| [docs/anomaly-table.md](docs/anomaly-table.md) | Таблица дневных аномалий VOC и частотности на вход агенту инсайтов |
| [docs/figma-sources.md](docs/figma-sources.md) | Node ID, доступы, как перечитать макет |
| [docs/slice-gate.md](docs/slice-gate.md) | Проверка в конце каждого слайса |
| [AGENTS.md](AGENTS.md) | Общие правила для Codex, Claude Code и других агентов |
| [CLAUDE.md](CLAUDE.md) | Точка входа Claude Code в общие правила |

Начинать чтение с `requirements.md`, перед вёрсткой любого блока —
`design-validation.md` и `decisions.md`.

---

## Структура

```
.
├── docs/                  требования, спека, модель данных
│   └── design/reference/  экспорт макета 1:1 для сверки без Figma
├── site/                  то, что публикуется на Pages
│   ├── css/, js/          токены, каркас, модули загрузки и форматирования
│   ├── dev/               самопроверка контраста токенов
│   ├── fixture/           синтетические данные по контракту (в git)
│   └── data/              JSON, генерируется из xlsx (не в git)
├── data/                  xlsx — source of truth, только синтетика
├── tools/                 генератор, проверка и конвертер данных
└── PROGRESS.md            чеклист по всей задаче
```

---

## Данные

`xlsx` правит аналитик, браузер читает JSON:

```
data/voc-dashboard.xlsx  ──tools/xlsx_to_json.py──▶  site/data/*.json
        (в git)                                        (артефакт)
```

Разбор xlsx вынесен в deploy, потому что parser для `.xlsx` весит больше, чем
все данные дашборда, а сами данные меняются редко и одинаковы для всех.
Подробно — [docs/data-model.md](docs/data-model.md).

```
pip install -r tools/requirements.txt

python3 tools/make_sample_data.py   # перегенерировать синтетику в data/
python3 tools/check_data.py --sample  # инварианты выгрузки, падает при нарушении
python3 tools/xlsx_to_json.py       # site/data/*.json для страницы
python3 tools/test_pipeline.py      # ломает каждый инвариант намеренно
python3 tools/test_import.py        # aliases, порядок колонок и значения
node tools/anomaly_table.mjs        # dist/anomalies.* для агента инсайтов
node tools/visual_audit.mjs         # снимки и проверки вёрстки, dist/visual-audit/
```

`check_data.py`, `xlsx_to_json.py` и `node --test test/agent-sample.test.js`
запускаются в deploy-workflow до публикации: непротиворечивость выгрузки и
ответов агента в сэмпле дешевле поймать там, чем в браузере.
Флаг `--sample` добавляет проверки, осмысленные только для синтетики —
ориентиры карточек и наличие ловушек.

Листы оценок поддерживают исходные и новые названия колонок в любом порядке.
Сопоставление и смысл значений — [data-model §3.1](docs/data-model.md#31-листы-оценок).
Пустой `mark1` означает отсутствие оценки и не участвует в расчётах.

В `data/` попадает **только синтетика**: репозиторий публичный, а `xlsx`
версионируется — реальная выгрузка, попавшая в историю, необратима
([data-model §8](docs/data-model.md#8-репозиторий-публичный)).

---

## Стек

**Без framework и без bundler** — ES-модули, CSS custom properties, данные
через `fetch` JSON. Обоснование:

- дашборд — один экран с сильно кастомной графикой; framework здесь почти
  ничего не переиспользует;
- график (плановый коридор, линия, меняющая цвет при переходе через коридор,
  подписи на точках) проще нарисовать своим SVG, чем перекрашивать chart-библиотеку,
  поэтому chart-зависимость тоже не нужна;
- Pages деплоит `site/` как есть, единственный tooling — конвертер данных.

Если понадобится TypeScript или сборка токенов, добавляется Vite — deploy
меняется на одну сборочную step.

---

## Deploy

Опубликовано: **https://belovaaanya.github.io/voc-dashboard-b2b/**

Содержимое `site/` публикуется при push в `main` —
[.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml),
source в настройках Pages — GitHub Actions.

Репозиторий публичный: на бесплатном плане Pages для private-репозитория
недоступен, а публикация страницы была нужна.
