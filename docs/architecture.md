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
- **Состояние — в URL.** Любое действие пишет состояние в query; перерисовываются
  только блоки, чьи прочитанные входы изменились, остальные стоят как были
  ([ui-shell — Обновление на месте](ui-shell.md#обновление-на-месте)); одинаковые
  входы отдаются из кэшей ([ui-shell — Скорость](ui-shell.md#скорость)).
- **Один контекст на отрисовку.** Блоки получают одну ссылку на срез и не могут
  разойтись в том, что считают ([контракт блока](ui-shell.md#контракт-блока)).

## Состав репозитория

```
.
├── site/                  статический сайт: его отдают Pages и десктопное приложение
│   ├── index.html            только хосты блоков, вся разметка строится в JS; modulepreload генерируется
│   ├── css/tokens.css        единственный файл, где цвет задан литералом
│   ├── css/shell.css         сетка, карточки, шапка, состояния
│   ├── css/components/       стили общих компонентов: переключатель, индикаторы, легенда, sparkline
│   ├── css/blocks/           по файлу стилей на блок; index.html подключает каждый после каркаса
│   ├── architecture.html     каркас решения схемой: поток данных и слои js/
│   ├── js/boot.js            ранний старт загрузки данных, без зависимостей дашборда
│   ├── js/main.js            сборка, реестр блоков и построение контекста
│   ├── js/core/              чистые функции: расчёты, format.js, recent.js (кэши, [ui-shell — Скорость](ui-shell.md#скорость)), сборка xlsx
│   ├── js/state/             url-state.js, resolve-state.js (состояние из URL), controls.js, selection.js (единый global/local select), выбор на графике, события среза
│   ├── js/io/                loader.js — единственный модуль загрузки данных; LLM; мост десктопа
│   ├── js/ui/                dom.js (element(), appendAll()), icons.js, popover.js, motion.js, page-height.js
│   ├── js/components/        общие компоненты: переключатель и масштаб, выбор периода, фильтр, поиск, порции, панель пустого состояния, индикаторы, легенда, sparkline
│   ├── js/shell/             block.js (карточка и три служебных состояния), шапка, боковое меню, ссылки на страницы, переключатель ролей, тема, импорт
│   ├── js/blocks/            по модулю на блок, каждый экспортирует render(block, context)
│   ├── dev/contrast.html     самопроверка контраста токенов
│   ├── fonts/                Manrope woff2 и лицензия OFL.txt
│   └── fixture/              синтетические данные по контракту, в git
├── app/                   десктопное приложение (desktop-app.md)
├── release-site/          страница скачивания релизов
├── data/                  xlsx — source of truth, только синтетика
├── docs/                  документация; карта — AGENTS.md
│   └── design/reference/  экспорт макета 1:1 для сверки без Figma
├── tools/                 импорт, проверки и конвертер данных, локальный сервер, визуальная сверка
├── test/                  node --test
└── start.sh               локальный запуск
```

`site/data/` — JSON сборки из `xlsx`, не в git; `site/img/` — изображения блоков.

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
       ui/                        примитивы DOM: element(), иконки, popover, анимации, удержание высоты страницы
        │            io/          сеть и среда: загрузка данных, LLM, мост десктопа
        │             │
        │          state/         состояние экрана: URL, срез, период и фильтры, выбор на графике
        │             │
        └──────── core/           чистые функции: расчёты, форматирование, сборка xlsx
```

| Слой | Что лежит | Вправе импортировать |
| --- | --- | --- |
| `core/` | расчёты ([calc-core](calc-core.md)), `features` — статусы страниц и блоков «в проде» / «бета» / «в разработке» ([ui-shell](ui-shell.md#в-проде-и-в-разработке)), `format.js` (`D-20`), `dates.js` — разбор и сдвиг ISO-дат, справочники измерений и подписей, листы и сборка `xlsx`, вход LLM `conclusion-payload` | только `core/` |
| `state/` | `url-state`, `resolve-state` — полное состояние из запрошенного в URL, без DOM; `selection`, `controls`, выбор дней и событий (`chart-selection`, `detail-event`), `driver-pick` — выбранный антидрайвер, `rollouts` — сохранённые списки пинов раскаток ([blocks-rollout](blocks-rollout.md)), `developer-mode` — режим разработчика и вид продакта ([ui-shell](ui-shell.md#в-проде-и-в-разработке)), `focus` — срез выбранной даты, `event-analysis` — события среза с кэшем | `core/` |
| `io/` | `loader` — единственный модуль, который ходит за данными; `llm-conclusion` — запрос к LLM; `pin-file` — чтение списка пинов из CSV и Excel; `desktop` | `core/`, `state/` |
| `ui/` | `dom`, `icons`, `popover`, `motion`, `page-height` — удержание высоты страницы при перерисовке ([ui-shell](ui-shell.md)), `download` — скачивание `xlsx` | `core/` |
| `components/` | виджеты без знания о блоках: `segmented`, `switch` — вкл / выкл, `scale-tabs` и `platform-tabs`, `period-picker`, `month-picker` — месяц дайджеста, `filter-popover`, `search-field`, `check-chips` — несколько вариантов с галочками, `slider` — числовой порог, `paging`, `status-panel`, индикаторы (`badge`, `delta`, `tag`, `status-dot`, `legend`), `sparkline`, `share-pie`, `funnel-flow` — воронка этапами-колонками с чипами долей и итогом, `chart-timeline` — таймлайн выбора периода, `compare-lines` — две линии VOC с просветом, `gap-table` — таблица сравнения двух величин с полосками, `chart-tooltip` — подсказка на графике, `heat-cell` — ячейка тепловой карты, `emotion-icon` — иконка эмоции, `role-avatar` — портрет роли, `pointer-glow` — свечение карточки за курсором, `stage-observer` — перерисовка графика по размеру сцены, `hover-tooltip`, `rule-hint` — «i» с правилом подсчёта, `copy-button`, `side-toggle`, `trigger-choices`, `notice-bar` — служебная строка над заголовком страницы; `value-delta` — значение и дельта неразрывной парой, `empty-value` — прочерк «нет значения», `few-ratings` — «*» и сноска «Мало оценок», `h-scroll` — горизонтальная прокрутка с затуханием краёв; чипы выбора `focus-chip`, `driver-chip`, `detail-event-chip` (каталог — [ui-library](ui-library.md)) | `core/`, `state/`, `ui/` |
| `shell/` | `block` (карточка и служебные состояния), `header`, `header-ambient` — пятна подсветки на стекле шапки, `header-compact` — компактная шапка при прокрутке, `side-nav`, `page-link` — ссылка на страницу с текущим срезом, `role-switch` — переключатель страниц ролей, `theme`, `snow` — новогодние снежинки, `data-import`, `feedback`, `app-update` | всё ниже, кроме `blocks/` |
| `blocks/` | блоки дашборда; `metric-card` — общая карточка метрик | всё ниже |
| корень | `main.js`, `boot.js` | всё |

Каждый слой импортирует и свои модули. Направление проверяет
`test/architecture.test.js`: импорт вверх по слоям, путь импорта не
относительный или вычисляемый (`import(` с шаблоном или переменной), модуль в корне `site/js/`
кроме точек входа и обращение `core/` к `document` (и как значению по умолчанию),
`window.` и `window[`, `globalThis`, `self`, `fetch`, хранилищу, `Blob`, `URL.createObjectURL`
или таймерам браузера валят `node --test`. Форматирование строк в `core/` вне
`format.js` и `round.js` ловит `test/boundaries.test.js` (`AC-22`), расчёт и
форматирование выше ядра — `test/blocks-contract.test.js` (`AC-26`, `AC-27`).

**Новый модуль** кладётся в нижний слой, которому хватает его зависимостей.
Функция нужна двум слоям — она уезжает вниз, а не импортируется вверх: так
расчёт событий переехал из блока календаря в `state/event-analysis.js`, когда
его стали брать «Главный вывод» и LLM (`J-178`).

### Формулы и согласование

Формула решает, из каких оценок и как получается число. Что показывать, кому и в каком виде, — решение
продукта. Правку формул одобряет другой участник до слияния; список путей — `.github/CODEOWNERS`.

| Зона | Файлы `core/` | Правка |
| --- | --- | --- |
| Формулы | `metrics`, `breakdown`, `cashback`, `plan`, `period`, `forecast`, `impact`, `conversion`, `voc-weighted`, `firings`, `round`, `sufficiency` | одобряет другой участник |
| Смешанные: расчёт рядом с логикой блока или отбором | урон и доли — `antidrivers`, `verbatim`, `digest`; точки графиков — `timeseries`, `segment-trend`; факторы вывода — `conclusions`, `analytical-causes`; сравнения — `rating-path`, `rollout`, `voc-compare`, `call-stats`; подписи — `labels`; отбор оценок среза — `state/selection.js` | правку самой формулы или отбора одобряет другой участник, об этом пишут в PR; под автоматическое правило попадут, когда формулы вынесут отдельно |
| Продукт | остальные: события календаря, геометрия графиков, форматы, экспорт; прочее вне `core/` | обычный порядок; пороги событий, которые видят все, обсуждают вместе |

GitHub не даёт слить PR без одобрения, только если в правиле ветки `main` включено «Require review from
Code Owners». Без этого список лишь запрашивает review, а порядок держится на договорённости.
`test/formula-approval.test.js` следит, что пути существуют, совпадают с таблицей и формулы не зависят от
остальных расчётов.

### Правила исходников

Запреты, которые ловит `test/rules.test.js`, — по строке на правило. Строка
теста несёт файлы, шаблон, образец нарушения и корректного кода; исключение —
с причиной и числом вхождений в файле: новое вхождение в исключённом файле —
нарушение, а исключение, которое нарушает реже записанного, сокращается. Новое правило — одна
строка в `RULES` и одна строка здесь.

| Правило | Что запрещено | Почему |
| --- | --- | --- |
| `html-sink` | `innerHTML`, `outerHTML`, `insertAdjacentHTML` в `site/js/` | в DOM попадает текст клиентов: только `textContent` и `element()` |
| `no-eval` | `eval`, `new Function` в `site/js/` и `tools/` | код из строки обходит проверки и guard'ы слоёв |
| `llm-provider` | `anthropic`, `claude` в `tools/`, `app/` и `site/js/` | LLM — внутренний шлюз банка ([blocks-conclusion — LLM](blocks-conclusion.md#llm)) |
| `colour-literal-css` | hex, `rgb()`, `hsl()` и другие цвета литералом в стилях вне `tokens.css` | только токены ([visual-style §10](visual-style.md#10-чек-лист-перед-сдачей)) |
| `colour-literal-js` | то же в `site/js/` | то же |
| `label-halo-paint-order` | `paint-order: stroke` в стилях — ореол подписи обводкой самого текста | с трекингом Safari и окно приложения на macOS красят ореол каждого знака поверх соседнего, широкий ореол срезает буквы; ореол — отдельной копией текста под подписью ([blocks-trigger-drift](blocks-trigger-drift.md#композиция-и-состояния)) |
| `raw-px` | `px` литералом в отступах и скруглениях вне `tokens.css`, включая стили страниц | шаг и радиусы — токены ([ui-system](ui-system.md#1-базовые-значения)) |
| `fixed-background` | `background-attachment: fixed`, `fixed` в `background` и в `--ambient-attachment` в стилях | перерисовка страницы на каждом кадре прокрутки: закреплённый за окном фон — слой `position: fixed` ([ui-shell — Скорость](ui-shell.md#скорость)) |
| `tabular-nums-copy` | `font-variant-numeric`, `tabular-nums` в `font-variant` или `tnum` в `font-feature-settings` — в стилях вне `shell.css` и страницы архитектуры (на ней нет `shell.css`) | моноширинные цифры уже у любого элемента в каркасе (`C-01`); копия в блоке ничего не меняет, а при правке каркаса расходится ([ui-library](ui-library.md#общие-классы-каркаса)) |
| `tabular-nums-script` | `fontVariantNumeric`, `fontFeatureSettings` или эти свойства строкой в JS | моноширинные цифры уже у любого элемента в каркасе (`C-01`); копия в блоке ничего не меняет, а при правке каркаса расходится ([ui-library](ui-library.md#общие-классы-каркаса)) |
| `focus-ring-copy` | `outline`, `outline-width` или `outline-style` со значением кроме `none`/`0` в стилях вне `shell.css` и страницы архитектуры; `outline` в дашборде — только кольцо фокуса, выделение рисуют рамкой или `box-shadow` | кольцо фокуса одно — глобальное `:focus-visible` каркаса; блок его не повторяет, а меняет только `outline-offset` и `outline-color` ([ui-library](ui-library.md#общие-классы-каркаса)) |
| `focus-ring-off` | `outline`, `outline-width` или `outline-style` со значением `none` или `0` в любом правиле: правило блока грузится позже `shell.css` и гасит кольцо | без кольца фокус с клавиатуры не виден (WCAG 2.4.7); исключение — строка с рамкой и подложкой фокуса и фигура SVG с обводкой ([ui-library](ui-library.md#общие-классы-каркаса)) |
| `column-bars-copy` | класс `column-bars` (и его элементы) в разметке JS вне `components/column-bars.js` | столбики ряда с подписями собирает один `columnBars`: подпись значения в потоке над столбиком не обрезается сверху, прореживание подписей (`labelledColumns`) одно на все графики ([ui-library](ui-library.md#индикаторы)) |
| `sort-button-copy` | класс `sort-button` в разметке или выбор треугольника направления `? 'triangle-up' : 'triangle-down'` в JS вне `components/sort-button.js` | кнопку сортировки в шапке таблицы собирает один `sortButton`: вид, треугольник активной колонки и имя с направлением после нажатия одинаковы у всех таблиц ([ui-library](ui-library.md#выбор-и-ввод)) |
| `selection-chip-copy` | класс `focus-chip` (на любом месте в списке классов) в JS вне `components/focus-chip.js` | чип выбора собирает один `selectionChip`: вид, подпись для экранного диктора и сброс одинаковы у всех чипов ([ui-library](ui-library.md#выбор-и-ввод)) |
| `search-field-input-copy` | поле `type="search"` в JS вне `components/search-field.js` | поле поиска собирает `searchField`: имя — скрытым текстом label, вид — общий (`J-182`, [ui-library](ui-library.md#выбор-и-ввод)) |
| `slider-copy` | поле `type="range"` в JS вне `components/slider.js` | ползунок собирает `slider`: подпись, значение и озвучка одинаковы, узел не пересобирается во время перетаскивания ([ui-library](ui-library.md#выбор-и-ввод)) |
| `search-field-style-copy` | `::placeholder` поля поиска, `[type=search]` или правило вида поля (круглые края, `--control-surface` и внутренняя тень) в стилях вне `components/search-field.css` | вид поля поиска один — `search-field.css`; блок задаёт только ширину поля ([ui-library](ui-library.md#выбор-и-ввод)) |
| `glass-bar-copy` | размер `var(--status-dot-size)` или `var(--glass-bar-height)` в `css/blocks/` | полоска и её точки — общие классы `.glass-bar` и `.glass-bar-point`: «Раскатки АБМ» и «Где разница» выглядят одинаково ([ui-library](ui-library.md#общие-классы-каркаса)) |
| `row-hover-copy` | `var(--row-hover)` в стилях вне `components/hover-row.css` | строка списка с наведением — общий класс `.hover-row`: рамка, подложка и фокус одинаковы во всех блоках ([ui-library](ui-library.md#общие-классы-каркаса)) |
| `funnel-flow-copy` | классы `funnel-flow`, `funnel-chip`, `funnel-summary`, `funnel-step`, `funnel__*` в JS вне `components/funnel-flow.js` | поток, ступени, чип доли и итог воронки собирает `funnel-flow`: «Конверсия опроса в оценку» и «Статистика обзвона» не расходятся видом ([ui-library](ui-library.md#индикаторы)) |
| `notice-bar-copy` | класс `notice-bar` или прежний `app-update` в JS вне `components/notice-bar.js` | служебную строку над заголовком страницы собирает `noticeBar`: роль `status`, скрытие и вид кнопки одинаковы у обновления приложения и данных ([ui-library](ui-library.md#служебная-строка)) |
| `paging-label-copy` | подпись «Показать ещё» (и со счётчиком) в JS вне `components/paging.js` | кнопки порции собирает `pagingButtons`: одна высота, фокус после перерисовки и подписи для экранного диктора у всех блоков (`J-182`, [ui-library](ui-library.md#выбор-и-ввод)) |
| `paging-style-copy` | правило для класса `…__more` / `…-more` / `…__collapse` / `…-collapse` в стилях вне `components/paging.css` | вид кнопок порции — `css/components/paging.css`; класс блока у кнопки — только адрес для фокуса и тестов ([ui-library](ui-library.md#выбор-и-ввод)) |
| `component-style-in-block` | правило в `css/blocks/`, которое начинается с класса компонента или ставит его после тега и `:is()` (`.summary-tooltip`, `td .heatmap-cell`, `:is(.badge)`); корни компонентов тест берёт из `css/components/*.css`, хосты блока — `COMPONENT_HOSTS`; правило от класса блока (`.heatmap td .heatmap-cell`) проходит — его содержимое проверяет review | стили компонента — в его `css/components/*.css`; блок ставит компонент в свою сетку через свой класс ([ui-library](ui-library.md#правила)) |
| `popover-panel-copy` | класс `control-popover` / `control-popover--end` или заголовок `control-popover__title` в JS вне `ui/popover.js` | окно у контрола собирает `popoverPanel`: стекло, заголовок, имя для диктора и выравнивание одинаковы у всех окон ([ui-library](ui-library.md#графики-прокрутка-подсказки)) |
| `status-panel-copy` | строка `state__title` / `state__detail`, свой `p` / `td` с классом `*__none` / `*__empty` или прежний `p.summary-note` / `p.role-card__none` в JS вне `components/status-panel.js` | «здесь пусто» собирает `statusPanel` (вид `look`: `quiet`, `text`) или `stateText`, пустую строку таблицы — `emptyTableRow`: диктор слышит состояние, вид один ([ui-library](ui-library.md#каркас-карточки)) |
| `side-toggle-host-copy` | класс `side-toggle-host--collapsed` в JS вне `components/side-toggle.js` | свёрнутый вид контейнера и скрытие колонки ставит `sideToggle` по `host` и `panel`: календарь событий не синхронизирует их вручную ([ui-library](ui-library.md#выбор-и-ввод)) |
| `legend-marker-copy` | класс `legend-item*` / `legend-list` или строка класса, начатая своим `*__swatch`, в JS вне `components/legend.js` | знак ключа собирает `legendMarker` / `legendItem`: форма и тон одни у графиков, heatmap и «Дней плана» ([ui-library](ui-library.md#индикаторы)) |
| `h-scroll-style-copy` | `overflow-x: auto` / `scroll`, `overflow: auto <y>` (первое значение — ось x) или маска `--h-scroll-mask-*` в `css/blocks/` | широкую таблицу и heatmap прокручивает `hScroll`: место полосе, затухание краёв и вариант `fade` — в `indicators.css`, блок задаёт только место ([ui-library](ui-library.md#графики-прокрутка-подсказки)) |
| `h-scroll-state-copy` | запись `scrollLeft` (и `+=`), `scrollTo` / `scrollBy` по горизонтали (объектом или числами), `dataset.fadeStart` / `fadeEnd` или строка `data-fade-*` в JS вне `components/h-scroll.js` | прокрутку через перерисовку держит `rememberScroll`, края ставит `markEdges`: блок не повторяет их ([ui-library](ui-library.md#графики-прокрутка-подсказки)) |
| `value-delta-copy` | `figureNode`, класс `metric__figure` или строка класса `value-delta*` в JS вне `components/value-delta.js` | число и дельту собирает `valueDelta` (`wrap` — с переносом дельты под число): пара одна у карточек шапки, плиток, дайджеста и ролей ([ui-library](ui-library.md#индикаторы)) |
| `empty-value-copy` | строка «—» целиком в JS блоков и каркаса | нет значения в ячейке или карточке — `emptyValue`: один цвет и имя «нет данных» для screen reader ([ui-library](ui-library.md#каркас-карточки)) |
| `segmented-caption-copy` | своя подпись в `append(…, segmented(…))` или класс `*__label` бывших подписей переключателя | подпись перед табами — вариант `caption` у `segmented` ([ui-library](ui-library.md#выбор-и-ввод)) |
| `role-avatar-copy` | путь `img/roles/` или классы `role-avatar__*` / `--*` вне компонента `role-avatar` | портрет роли собирает `roleAvatar`: карточка роли, заголовок страницы роли и меню берут одни фото ([ui-library](ui-library.md#индикаторы)) |
| `pointer-glow-copy` | класс `pointer-glow` или запись `--pointer-lean-x/y` вне компонента `pointer-glow`; карточка ставит только `pointer-lean-host` и `--corner` | слой, обработчик и отключение свечения за курсором — одни на страницу ([ui-library](ui-library.md#каркас-карточки)) |
| `emotion-icon-copy` | классы `emotion-icon__*` / `--*` или `var(--emotion-*)` иконки вне компонента `emotion-icon` | иконку эмоции собирает `emotionIcon`, оттенки эмоций — только у неё (`D-63`, [ui-library](ui-library.md#индикаторы)) |
| `heat-cell-copy` | класс `heatmap-cell` (с модификатором) или `--heat-strength` в JS вне `components/heat-cell.js` | ячейку тепловой карты собирает `heatCell`: тон, сила и вид одинаковы у ключевых срезов, дайджеста и «Топ проблем» ([ui-library](ui-library.md#индикаторы)) |
| `chart-tooltip-copy` | `--tooltip-x` / `--tooltip-y` или класс `chart-tooltip` (`heatmap-tooltip`) с модификатором в JS вне `components/chart-tooltip.js` | подсказку на графике собирает и ставит `chartTooltip`: отражение у края, `aria-hidden` и стекло одинаковы у графика, heatmap и таймлайна ([ui-library](ui-library.md#графики-прокрутка-подсказки)) |
| `chart-tooltip-style-copy` | `var(--tooltip-x/y)` или правило для `.chart-tooltip` / `.heatmap-tooltip` с модификатором в стилях вне `components/chart-tooltip.css` | вид и место подсказки — `chart-tooltip.css`; блок задаёт только строки подсказки ([ui-library](ui-library.md#графики-прокрутка-подсказки)) |
| `plural` | число в шаблонной строке и существительное после него руками | согласование — `plural()` и `formatRatings()` ([ui-texts §9](ui-texts.md#9-числа-даты-единицы)) |
| `blocks-module-let` | модульный `let` в `blocks/` вне таблицы ниже | состояние — в URL ([память UI](#память-ui-блоков)) |

### Память UI блоков

Состояние экрана живёт в URL ([ui-shell — Состояние в URL](ui-shell.md#состояние-в-url)).
Модульный `let` в `blocks/` — только память интерфейса, которой нет места в
ссылке: она живёт до закрытия страницы и не меняет срез. Каждый такой `let`
записан здесь; `blocks-module-let` в `test/rules.test.js` падает и на
незаписанный `let`, и на строку, у которой `let` уже нет. Проверяются объявления `let` и `var`
с начала строки, включая `export`, списки и деструктуризацию; изменяемый
объект в модульном `const` правило не видит.

| Модуль | `let` | Что помнит |
| --- | --- | --- |
| `blocks/antidrivers.js` | `selectedAntidriverDimension` | выбранный разрез: триггер, продукт, ДКО или версия |
| `blocks/antidrivers.js` | `selectedCategoryHighlight` | показатель разреза «ДКО»: частотность, доля или урон |
| `blocks/antidrivers.js` | `selectedHeatmapHighlight` | режим подсветки heatmap: «План» или «Урон» |
| `blocks/antidrivers.js` | `selectedVersionOs` | ОС разреза «Версии»: обе, Android или iOS |
| `blocks/antidrivers.js` | `titleWidth` | ширину колонки названий, которую потянул пользователь |
| `blocks/digest.js` | `dkoMetric` | метрику антидрайверов ДКО: доля жалоб или урон (`J-153`) |
| `blocks/digest.js` | `roleScale` | шаг линии на плитках ролей: недели или месяцы |
| `blocks/dynamics.js` | `selectedMode` | режим графика: VOC или урон |
| `blocks/dynamics.js` | `chartSequence` | счётчик отрисовок: id SVG-узлов графика не повторяются |
| `blocks/rollout.js` | `draft` | открытую форму раскатки: название и список до сохранения |
| `blocks/rollout.js` | `storedFailed` | что список не записался на компьютер |
| `blocks/rollout.js` | `selectedCut` | что сравнить: продукты, триггеры, проблемы, категории или версии |
| `blocks/rollout.js` | `selectedOs` | платформу версий: обе, Android или iOS |
| `blocks/rollout.js` | `shownRows` | сколько строк сравнения раскрыто |
| `blocks/rollout.js` | `latest` | контекст последней отрисовки для кнопок открытой формы |
| `blocks/feature-rollouts.js` | `expandedVersions` | раскрытые версии диаграммы раскаток фич |
| `blocks/feature-rollouts.js` | `featureQuery` | запрос поиска фичи |
| `blocks/feature-rollouts.js` | `featureRange` | период шкалы с таймлайна; `null` — вся история |
| `blocks/feature-rollouts.js` | `selectedOs` | платформу диаграммы: iOS или Android; `null` — первая из данных |
| `blocks/rollout.js` | `preparing` | сообщение о подготовке пинов |
| `blocks/voc-compare.js` | `selectedRole` | роль «Триггеров» и «Категорий негатива» на странице «VOC 1.0 и 2.1» |
| `blocks/verbatim-cards.js` | `selectedCut` | разрез «Топ проблем» |
| `blocks/verbatim-cards.js` | `selectedDynamics` | что показывает «Динамика» (`J-142`, `J-150`) |
| `blocks/verbatim-cards.js` | `revealSteps` | прокрутить таблицу к шагам после смены динамики (`J-146`) |
| `blocks/verbatim-cards.js` | `selectedScale` | шаг частотности: недели или месяцы (`J-114`) |
| `blocks/verbatim-cards.js` | `problemSort` | колонку и направление сортировки таблицы проблем (кликом в шапке) |
| `blocks/verbatim-cards.js` | `problemQuery` | запрос поиска по проблемам (`J-130`) |
| `blocks/call-stats.js` | `selectedMonth` | месяц воронки статистики обзвона |
| `blocks/call-stats.js` | `detailsOpen` | раскрыта ли таблица «Подробнее по месяцам» |
| `blocks/trigger-drift.js` | `selectedCut` | разрез «Сдвига за квартал»: триггеры, продукты, роли или версии |
| `blocks/role-tiles.js` | `refocusRole` | роль, плитке которой вернуть фокус после перерисовки |
| `blocks/voc-segment.js` | `refocusCode` | сегмент, карточке которого вернуть фокус после перерисовки |

### Покрытие документацией

`test/docs-coverage.test.js` проверяет обратную сторону документации: код без
описания валит `node --test`. Модуль `blocks/` назван в своём `docs/blocks-*.md`,
модуль `components/` и `state/` — в таблице слоёв выше или в
[ui-shell](ui-shell.md), поле контекста блока из `main.js` — строкой таблицы
[контракта блока](ui-shell.md#объект-контекста), запись `BLOCKS` — строкой
[«Блоков реестра»](ui-shell.md#блоки-реестра) и наоборот.

### Новый блок

`node tools/new_block.mjs <id> [--title "Название"] [--host <колонка>]` создаёт
`site/js/blocks/<id>.js` с `render<Id>(block, context)`, `site/css/blocks/<id>.css`
и `<link>` на него в `index.html`, `docs/blocks-<id>.md`, `test/<id>.test.js`,
строку реестра `BLOCKS` с импортом в `main.js`, статус «в разработке» в
`core/features.js` и строку в [«Блоках реестра»](ui-shell.md#блоки-реестра). Колонка по умолчанию —
`analyst-top`; страница записи берётся из `page-view`, где лежит колонка (колонка с
`data-mode="analyst"`, как `analyst-top` и `full`, — блок только режима аналитика, `page: ANALYST_PAGE`). Затем
скрипт обновляет `modulepreload` и печатает шаблон строки журнала правок.
`test/new-block.test.js` запускает его в копии репозитория и прогоняет на
заготовке контракт, правила исходников и покрытие документацией.

## Сборка и проверки

- `site/` публикуется как есть, bundler нет ([README — Стек](../README.md#стек)).
  `modulepreload` в `index.html` генерирует `node tools/module_preload.mjs --write`
  из графа импортов точек входа; устаревший список ловит `test/perf-cache.test.js`.
- Проверки — раздел «Проверки» в [AGENTS.md](../AGENTS.md#проверки); гейт слайса —
  [slice-gate](slice-gate.md).
- Пути модулей в записях журнала до `J-178` — до разделения на слои: файл с тем
  же именем лежит теперь в своём слое.
