# Архитектура

Каркас решения: откуда приходят данные, как из них получается экран и в какой
слой кладётся новый модуль. Детали каждого слоя — в документах по ссылкам;
здесь только границы между ними. Та же схема картинкой — `site/architecture.html`.

## Поток данных

```
data/voc-dashboard.xlsx ── tools/check_data.py ── tools/xlsx_to_json.py ──▶ site/data/*.json
   (аналитик правит)          (инварианты)          (build, deploy)          manifest + файлы с хэшем
                                                                                    │
браузер ─ boot.js ─ io/loader.js ◀──────────────────────────────────────────────────┘
                         │ rows, reference; verbatim — по требованию
                         ▼
URL ─ state/url-state ─▶ main.js ─ state/selection: срез и контекст ─▶ blocks/*: render(block, context)
 ▲                         (composition root, один контекст на отрисовку)        │ считают ядром core/
 └──────────────── setState(next): запись в URL и перерисовка ◀─────────────────┘ рисуют ui/ и components/

«Главный вывод» ─ io/llm-conclusion ─▶ tools/local_server.py ─▶ внутренний LLM-шлюз банка
                  (только агрегаты среза)  (токен — на сервере)
```

- **Источник правды — `xlsx`**, браузер читает готовый JSON: parser `xlsx`
  тяжелее всех данных ([data-model](data-model.md), [README](../README.md#данные)).
- **Backend нет.** Сайт — статика на GitHub Pages; локальный сервер нужен только
  для LLM и импорта выгрузки в десктопном приложении ([desktop-app](desktop-app.md)).
- **Состояние — в URL.** Любое действие пишет состояние в query и перестраивает
  весь дашборд; одинаковые входы отдаются из кэшей ([ui-shell — Скорость](ui-shell.md#скорость)).
- **Один контекст на отрисовку.** Блоки получают одну ссылку на срез и не могут
  разойтись в том, что считают ([контракт блока](ui-shell.md#контракт-блока)).

## Слои `site/js/`

```
 main.js · boot.js                точки входа: сборка, реестр блоков, ранний старт загрузки
        │
     blocks/                      по модулю на блок: render(block, context)
        │
     shell/                       каркас страницы: карточка блока, шапка, меню, тема, импорт, обратная связь
        │
  components/                     общие виджеты: переключатель, выбор периода, фильтр, поиск, порции, sparkline
        │
       ui/                        примитивы DOM: element(), иконки, popover, анимации
        │            io/          сеть и среда: загрузка данных, LLM, мост десктопа
        │             │
        │          state/         состояние экрана: URL, срез, период и фильтры, выбор на графике
        │             │
        └──────── core/           чистые функции: расчёты, форматирование, сборка xlsx
```

| Слой | Что лежит | Вправе импортировать |
| --- | --- | --- |
| `core/` | расчёты ([calc-core](calc-core.md)), `format.js` (`D-20`), `dates.js` — разбор и сдвиг ISO-дат, справочники измерений и подписей, листы и сборка `xlsx`, вход LLM `conclusion-payload` | только `core/` |
| `state/` | `url-state`, `resolve-state` — полное состояние из запрошенного в URL, без DOM; `selection`, `controls`, выбор дней и событий, `focus` — срез выбранной даты, `event-analysis` — события среза с кэшем | `core/` |
| `io/` | `loader` — единственный модуль, который ходит за данными; `llm-conclusion` — запрос к LLM; `desktop` | `core/`, `state/` |
| `ui/` | `dom`, `icons`, `popover`, `motion`, `download` — скачивание `xlsx` | `core/` |
| `components/` | виджеты без знания о блоках: `segmented` и `scale-tabs`, `period-picker`, `filter-popover`, `search-field`, `paging`, `status-panel`, индикаторы, `sparkline` ([visual-style §6](visual-style.md)) | `core/`, `state/`, `ui/` |
| `shell/` | `block` (карточка и служебные состояния), `header`, `side-nav`, `theme`, `data-import`, `feedback`, `app-update` | всё ниже, кроме `blocks/` |
| `blocks/` | блоки дашборда; `metric-card` — общая карточка метрик | всё ниже |
| корень | `main.js`, `boot.js` | всё |

Каждый слой импортирует и свои модули. Направление проверяет
`test/architecture.test.js`: импорт вверх по слоям, путь импорта не
относительный или вычисляемый (`import(` с шаблоном или переменной), модуль в корне `site/js/`
кроме точек входа и обращение `core/` к `document` (и как значению по умолчанию),
`window.`, `globalThis`, `self`, `fetch`, хранилищу, `Blob`, `URL.createObjectURL`
или таймерам браузера валят `node --test`. Форматирование строк в `core/` вне
`format.js` и `round.js` ловит `test/boundaries.test.js` (`AC-22`), расчёт и
форматирование выше ядра — `test/blocks-contract.test.js` (`AC-26`, `AC-27`).

**Новый модуль** кладётся в нижний слой, которому хватает его зависимостей.
Функция нужна двум слоям — она уезжает вниз, а не импортируется вверх: так
расчёт событий переехал из блока календаря в `state/event-analysis.js`, когда
его стали брать «Главный вывод» и LLM (`J-178`).

## Сборка и проверки

- `site/` публикуется как есть, bundler нет ([README — Стек](../README.md#стек)).
  `modulepreload` в `index.html` генерирует `node tools/module_preload.mjs --write`
  из графа импортов точек входа; устаревший список ловит `test/perf-cache.test.js`.
- Проверки — раздел «Проверки» в [AGENTS.md](../AGENTS.md#проверки); гейт слайса —
  [slice-gate](slice-gate.md).
- Пути модулей в записях журнала до `J-178` — до разделения на слои: файл с тем
  же именем лежит теперь в своём слое.
