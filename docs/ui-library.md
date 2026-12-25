# Библиотека UI

Каталог общих компонентов дашборда: что взять для задачи, где модуль и где его
стили. Читать **перед вёрсткой любого элемента** — новый элемент сначала ищется
здесь. Принципы стиля — [visual-style](visual-style.md), отступы, радиусы и
роли текста — [ui-system](ui-system.md), слои — [architecture](architecture.md#слои-sitejs).

## Правила

1. **Есть компонент — берём его.** Своя разметка или свои стили того же
   элемента в блоке, каркасе или странице — копия, даже если сегодня выглядит
   так же: завтра копии разойдутся.
2. **Нет нужного вида — расширяем компонент.** Новый вариант — флаг или
   модификатор (`size`, `tone`, `--end`) в модуле `js/components/` и в его
   `css/components/*.css`, а не класс блока поверх компонента.
3. **Новый смысл — новый компонент.** Модуль в `js/components/` (слой — по
   [architecture](architecture.md#слои-sitejs)), стили в `css/components/`, строка
   в каталоге ниже и правило в `test/rules.test.js`, которое ловит копию.
4. Стили компонента живут рядом с ним. Блок задаёт только место компонента в
   своей сетке: отступ, колонку, ширину — не поверхность, рамку, шрифт и
   состояния; правило блока для компонента начинается с класса блока
   (`.problem-spotlight--side .column-bars__column`, `.heatmap td .heatmap-cell`), а не с
   класса компонента. Guard видит только начало селектора: что правило от класса
   блока задаёт место, а не вид, проверяет review.

Строку каталога для каждого модуля `js/components/` требует
`test/rules.test.js`; копии, убранные при сведении, ловят его правила
([Правила исходников](architecture.md#правила-исходников)).

## Каталог

### Каркас карточки

| Задача | Компонент | Модуль | Стили |
| --- | --- | --- | --- |
| шапка карточки: заголовок, период, табы, действия, метка AI | `setHead` / `createBlock` | `js/shell/block.js` | `shell.css` `.card__*` |
| служебное состояние: загрузка, нет данных, ошибка | `setState(LOADING / EMPTY / ERROR)` | `js/shell/block.js` | `shell.css` `.state*` |
| пусто внутри блока и почему, с действием, которое снимает причину; строка служебного состояния; пустая строка таблицы | `statusPanel` (role=status, заголовок, пояснение, кнопка; `J-182`; `look`: `quiet` — подпись третьего уровня в малом месте (портрет роли), `text` — строка текста в списке (вывод)), `stateText`, `emptyTableRow(columns, text, className)` | `js/components/status-panel.js` | `shell.css` `.state*` |
| нет значения в ячейке или карточке | `emptyValue` — прочерк с именем «нет данных»; число карточки (`valueNode`, `pairNode`) без значения ставит его само | `js/components/empty-value.js` | `indicators.css` `.value-empty` |
| мало оценок у строки списка (`D-25`): «*» после названия и одна сноска на блок | `fewRatingsMark`, `FEW_RATINGS_NOTE` | `js/components/few-ratings.js` | `indicators.css` `.few-ratings` |
| крупное число цветом плана: ниже — красным, в плане и выше — зелёным, слово — в подсказке | `planToneValue(pair, value, plan)` | `js/blocks/metric-card.js` | `metrics.css` `.metric__value--plan-below`, `--plan-met`; токены `--value-gradient-below`, `--value-gradient-met` |
| угол карточки слегка тянется к курсору | модификаторы `pointer-lean-host pointer-lean-host--corner` у карточки с `card--plan-glow`; блок задаёт зону `--pointer-lean-zone` и предел сдвига `--pointer-lean-reach` и строит `--card-plan-shape` с центром `--pointer-lean-at` и шириной не больше `--pointer-lean-width`. Без тона плана — нейтральный угол при наведении | `js/components/pointer-glow.js` | `pointer-glow.css` |
| свечение карточки тянется к курсору | модификатор `pointer-lean-host`: компонент пишет сдвиг курсора от середины нижней кромки в `--pointer-lean-x/y` карточки, на уходе плавно возвращает к нулю (`--motion-return`); блок сам решает, что сдвигать, — у «Главного вывода» центр купола; `pointerGlow()` каркас вызывает один раз на страницу | `js/components/pointer-glow.js` | стили блока |

### Служебная строка

| Задача | Компонент | Модуль | Стили |
| --- | --- | --- | --- |
| служебная строка над заголовком страницы: новая версия приложения, обновление данных | `noticeBar({ action, label })` → `{ item, text, button }`; узел скрыт, `role="status"`; стеклянная плашка `.glass` шириной до `--notice-width`, у левого края, справа — нейтральная кнопка-пилюля без акцента; длинный текст переносится | `js/components/notice-bar.js` | `notice-bar.css` |

### Выбор и ввод

| Задача | Компонент | Модуль | Стили |
| --- | --- | --- | --- |
| переключатель вариантов: табы, разрезы, гранулярность, каналы; подпись перед ним | `segmented` `sm` / `lg` (`C-03`); `caption` — подпись слева, табы и подпись переносятся вместе; у опции `icons` — значки смысла, `tag` — короткая метка `{ text, tone, title }` после подписи (тегом `tag`, например «бета»), `disabled` — таб виден, но не выбирается ни кликом, ни стрелками, почему — его `title` (канал на «Раскатках АБМ») | `js/components/segmented.js` | `segmented.css` |
| вкл / выкл дорожкой: «С кэшбеком», «VOC 2.1» | `switchControl({ label, checked, action, onChange, labelClass })` — `role="switch"`, фокус переживает перерисовку по `action` | `js/components/switch.js` | `shell.css` `.filters__switch*` |
| масштаб графика: дни, недели, месяцы | `scaleTabs` на `segmented`; ручной масштаб помнится для периода — `periodScaleMemory` (`J-182`) | `js/components/scale-tabs.js` | `segmented.css` |
| быстрый выбор ОС: «Все / Android / iOS» | `platformTabs({ dimensions, filters, onChange, size })` на `segmented` — пишет фильтр `os`; нет обеих ОС — `null` | `js/components/platform-tabs.js` | `segmented.css` |
| период блока и шапки | `periodPicker` | `js/components/period-picker.js` | `shell.css` `.control-popover*` |
| месяц дайджеста в шапке | `monthPicker` | `js/components/month-picker.js` | `shell.css` `.control-popover*` — те же кнопки-пресеты, что у периода |
| фильтр с checkbox-списком: шапка, колонка таблицы | `filterPopover` (заголовок, draft, «Сбросить» / «Применить», `J-182`) | `js/components/filter-popover.js` | `shell.css` `.control-popover*` |
| выбор значений с группами: продукты → триггеры, группы негатива → категории ДКО | `groupedChoices` (группы, чекбокс группы с промежуточным состоянием, раскрытие, `search` — поиск по группе и значению); `triggerChoices`, `triggerGroups` — триггеры по продуктам | `js/components/trigger-choices.js` | `trigger-choices.css` |
| несколько независимых вариантов, каждый включается сам («Искать снижение») | `checkChips({ label, caption, allLabel, options, selected, onChange })`: последний включённый не выключается, `allLabel` — чип «включить всё»; один вариант из нескольких — `segmented` | `js/components/check-chips.js` | `check-chips.css`, галочка — `shell.css` `.control-popover__checkbox` |
| числовой порог перетаскиванием | `slider({ label, min, max, step, value, format, onInput, onChange })` → `{ field, input, setValue, setRange, setProfile }`: `onInput` — каждый шаг, `onChange` — отпускание; обновлять через `setValue`, `setRange` и `setProfile` (столбики над дорожкой — что даст порог), не пересобирая узел | `js/components/slider.js` | `slider.css` |
| поиск в блоке | `searchField` (имя — скрытым текстом label, без `aria-label`; placeholder — пример запроса; `J-182`) | `js/components/search-field.js` | `search-field.css`; у блока — только ширина поля |
| выбранная дата, событие, антидрайвер, дни, фильтры среза над карточками метрик — с крестиком | `focusChip`, `detailEventChip`, `driverChip`; любой другой чип выбора — `selectionChip({ caption, value, label, title?, action?, onClear })`, подсказка по умолчанию — `label` (`J-46`) | `js/components/focus-chip.js`, `detail-event-chip.js`, `driver-chip.js` | `focus-chip.css` |
| порции списка: «Показать ещё» / «Скрыть» | `pagingButtons` (фокус на новый узел; клавиатура прокручивает к нему, указатель — нет; `J-182`) | `js/components/paging.js` | `paging.css` |
| сортировка таблицы кликом в шапке колонки | `sortButton({ label, name, direction, next, onSort, className })` — имя колонки кнопкой, у активной (`direction`) — треугольник направления; `next` — направление после нажатия, звучит в имени кнопки; `aria-sort` ставит ячейка шапки | `js/components/sort-button.js` | `sort-button.css` |
| спрятать и вернуть боковую колонку (календарь событий) | `sideToggle({ label, controls, isHidden, onToggle, host, panel, hostClass, around })`: с `host` и `panel` сама ставит `side-toggle-host--collapsed` (и `hostClass` блока) и прячет колонку, `around` оборачивает переключение; круг со стрелкой в правом верхнем углу контейнера в обоих видах, одна стрелка поворачивается (вправо — спрятать, влево — вернуть); свёрнутая колонка — полоса у правого края с подписью под кругом (подпись видна, подсказки у кнопки нет); линию раздела не пересекает; зона нажатия не меньше `--space-8`, `aria-expanded`; геометрию проверяют `toggle-*` в `visual_audit` | `js/components/side-toggle.js` | `side-toggle.css` |
| скопировать ссылку или текст | `copyButton` (текстом, иконкой или иконкой с видимой подписью `caption` — пункт меню «Поделиться»; итог в live-region, `J-44`) | `js/components/copy-button.js` | `copy-button.css` |
| кнопка-иконка действия карточки | слот `actions` шапки (`{ id, label, icon, onClick }`) | `js/shell/block.js` | `shell.css` `.card__action` |

### Индикаторы

Блок передаёт текст и тон, стили живут в `css/components/` (`C-04`, `C-05`;
[ui-shell — Индикаторы](ui-shell.md#шапка-карточки)).

| Задача | Компонент | Модуль | Стили |
| --- | --- | --- | --- |
| изменение числа | `delta` (стрелка или треугольник, тон по смыслу роста; со стрелкой знак числа снимает сам, направление — словом для screen reader; `arrowOnly` — только стрелка, число в подсказке и для screen reader), тон вклада по знаку — `signTone` | `js/components/delta.js` | `indicators.css` `.delta` |
| значение и его дельта в одной строке | `valueDelta(значение, delta(), { wrap })` — `wrap`: не помещаясь, дельта уходит под число | `js/components/value-delta.js` | `indicators.css` `.value-delta` |
| статус в шапке | `statusDot` | `js/components/status-dot.js` | `indicators.css` `.status-dot` |
| портрет роли — круг перед названием роли: шапка карточки роли, заголовок страницы роли, пункт меню | `roleAvatar(role, className)` — фото роли, без фото — круг с иконкой; оформление (`alt=""`): роль названа рядом текстом. Размер — `--role-avatar-size` от хоста (по умолчанию 56), приближение фото внутри круга — `--role-avatar-zoom` (ховер портрета-ссылки) | `js/components/role-avatar.js` | `role-avatar.css` |
| эмоция отзыва — знак при подписи | `emotionIcon(emotion)`: залитая цветная иконка `16` со своими формой и чертами у каждой эмоции, незнакомая — `null`; от screen reader скрыта, без подписи не ставится (`D-63`) | `js/components/emotion-icon.js` | `emotion-icon.css` |
| категория, тип события | `tag` | `js/components/tag.js` | `indicators.css` `.tag` |
| состояние плана | `badge` (pill с рамкой тона) | `js/components/badge.js` | `indicators.css` `.badge` |
| ключ серии, подсветки; знак ключа без подписи в своей сетке блока | `legendItem`, `legendList(items, className, { stacked })` — `stacked`: по строке на ключ шрифтом подсказки, список в подсказке графика; `legendMarker(tone, shape, { large })` — `large`: крупная точка без поля ключа («Дни плана»); форма `diamond` — ромб, второй вид точек на одном графике; `ring` — кольцо, пустая точка («Фичи АБМ»: веха 10 тыс.); `up` / `down` — треугольник, направление сдвига без цвета | `js/components/legend.js` | `legend.css` |
| тренд в строке или карточке | `sparkline` — `wide`, `fill`, `band` (коридор плана), `crispBand`: коридор ровной полосой с границами-линиями на шкале, `label(value, index)` (null — без подписи), `labelBelow(index)`: подпись под точкой, `axis`, `halo`: размытая копия линии тем же тоном поверх заливки, `endRule`: тонкая вертикаль последней точки во всю высоту, `level`: тихий пунктир уровня, только внутри шкалы ряда, `planFill`: заливка как у графика динамики — зелёная под линией выше коридора плана до его края, красная над линией ниже коридора, в коридоре и без плана заливки нет; коридор — общие стопы: прозрачный → `--color-plan-band-mid` к 30 % → `--color-plan-band` с 75 %, размытие прогрессивное — `planBandLayers` (его же берёт график динамики): размытая и чёткая копии полосы под дополняющими масками, слева мягко, справа чётко; `crispBand`, `flatBand` и ступени — без размытия; блок задаёт размер точки `--sparkline-dot`, красит заливку «выше плана» цветом коридора (`--sparkline-plan-fill-positive: var(--sparkline-corridor)`, `--sparkline-plan-fill-positive-opacity`), даёт место над пиком `--sparkline-label-room` и наименьшую высоту `fill` — `--sparkline-min-height` | `js/components/sparkline.js` | `sparkline.css` |
| ряд по шагам столбиками с числом над каждым: динамика выбранной проблемы «Топ проблем» | `columnBars(values, { tone, label(value, index), axis, title(index) })` — высота — доля максимума ряда, подпись значения — в потоке над столбиком (у самого высокого не обрезается), нет значения — без столбика; `labelledColumns(values, limit)` — какие подписи показать: максимум, последний, первый и сетка, соседние не ближе шага; дорожка — `--column-bars-track` | `js/components/column-bars.js` | `column-bars.css` |
| воронка этапами-колонками: поток сужается по толщинам ступеней, у ступени — чип доли, над потоком — итог | `funnelFlow(heights, columns, { id, className, flat })` — высоту строки не задаёт (`contain: size`) и растягивается по ней сам (`align-self: stretch`; `height: 100%` в WebKit окна приложения считался от всей сетки), прогрессивное размытие от левого края до первой колонки, где поток вдвое тоньше (`FLOW_BLUR` — радиусы копий, лежащих стопкой: снизу чёткая, над ней всё размытее); `flat` — ровный тон заглушки; внутренний слой серым по колонкам от светлого к тёмному (`FLOW_TONES` тонов, токены `--funnel-fill-*`), два внешних непрозрачных: тон, смешанный с подложкой (`--funnel-layer-*`), без цвета; `funnelChip(parts, { quiet, compact })` — чип доли инверсной заливкой (`inverse-card`), `quiet` — ступень вне потока рамкой, `compact` — узкая колонка; `funnelSummary({ value, context, label, change, base, compact })` — одной строкой: главная доля, короткий контекст, изменение справа; `label` — полное название в подсказке и для screen reader (контекст и изменение видны в строке и в подсказке не повторяются), `compact` — узкая карточка: доля кеглем числа ступени, контекст и база только в подсказке. `flowHeights(steps, base)` — толщины по числам: корень доли от базы, не тоньше нити; `funnelShare(share)` — текст доли: меньше 1 % — два знака; `funnelStep({ name, title, figure, chip, caption, note, branch })` — ступень: число, чип, подпись, второстепенная строка `note`; `branch` — не следующая ступень, а ответвление вне потока, отступом и приглушённо; `funnelLayout({ summary, flow, steps, className, notes, decorative })` — сетка целиком: `notes` — строка под подписями, `decorative` — каркас заглушки без озвучивания. Блок задаёт тексты ступеней, доли колонок (`grid-template-columns` своего класса — те же, что у `funnelFlow`) и наименьшую высоту потока `--funnel-flow-min` | `js/components/funnel-flow.js` | `funnel-flow.css` |
| доля кругом | `sharePie` | `js/components/share-pie.js` | `share-pie.css` |
| значение по силе — ячейка тепловой карты | `heatCell({ tone, muted, strength, clickable, className, content })`: pill тона, сила — свечением, `muted` — только рамка, `clickable` — выбираемая ячейка: кнопка, рука и обводка при наведении | `js/components/heat-cell.js` | `heat-cell.css` |

### Графики, прокрутка, подсказки

| Задача | Компонент | Модуль | Стили |
| --- | --- | --- | --- |
| таймлайн выбора периода под графиком: drag и стрелки применяют период на каждом кадре, одна запись истории на жест (`setState(next, { gesture })`); своя полоса (`series`) и своё применение окна (`onRange`) — для страниц со своей шкалой, как «Фичи АБМ» | `chartTimeline` | `js/components/chart-timeline.js` | `chart-timeline.css` |
| две группы за один период: линии VOC с закрашенным просветом, подсказка по шагу | `compareChart({ points, scale, names, label, coloured })` — значения у точек подписаны, где есть место, ключ групп — `compareLegend(names, shapes)` | `js/components/compare-lines.js` | `compare-lines.css` |
| таблица сравнения двух величин: числа по краям, стеклянная полоска на общей шкале, разница | `gapTable({ caption, head, rows, scale, empty })`, полоска — `gapNode({ inside, outside }, scale, tone, { zero })`, число с подписью — `gapValue`, подпись — `gapNote`; шкалу считает `gapScale`; ширину колонок названия и полосок блок меняет через `--gap-table-name` и `--gap-table-chart` | `js/components/gap-table.js` | `gap-table.css` |
| подсказка на графике: у точки сбоку, а без места справа — слева; над ячейкой по центру, у края — прижата | `chartTooltip({ centered, spoken })` — `spoken: true`, если в подсказке есть то, чего нет в имени метки, `showChartTooltip(tip, { x, y, content })`; строки — `chart-tooltip__value`, `__hint`, `__title` | `js/components/chart-tooltip.js` | `chart-tooltip.css` |
| перерисовка графика по размеру сцены | `observeStage` | `js/components/stage-observer.js` | — |
| широкая таблица или heatmap с затуханием краёв | `hScroll(content, { className, label, fade })` — `fade: 'end'` у таблицы с закреплённой колонкой, `'none'` — затухание рисует блок; с `label` — область в порядке Tab с кольцом фокуса, в фокусе без маски; снизу место полосе (детализация, «Топ проблем», ключевые срезы); `scrollEdges`, `markEdges`, `rememberScroll` — прокрутка через перерисовку | `js/components/h-scroll.js` | `indicators.css` `.h-scroll`, `shell.css` `.scroll-area` |
| подсказка при наведении на строку или значение | `hoverTooltip(target, lines, { follow, anchor })`, `closeHoverTooltip` (стекло): открывается у курсора, с клавиатуры — у цели; у длинной цели и строк списка `follow` ведёт подсказку за курсором и не перехватывает мышь на пути к следующей строке, `anchor()` — у чего встать при фокусе; атрибут `title` на любом узле показывает тем же стеклом и сразу `titleTooltips` — `main.js` подключает его на весь документ, свою браузер выводит с задержкой; полный текст обрезанной подписи ставит `overflowTitle(node, text)` (`js/ui/dom.js`; `withOverflowTitle` — через неё): подсказка открывается, только пока текст обрезан (`shownInFull`); открыта одна подсказка за раз | `js/components/hover-tooltip.js` | `hover-tooltip.css` |
| «i» с правилом подсчёта в подсказке — у заголовка карточки (на плитке роли правило — видимой подписью) | `ruleHint` | `js/components/rule-hint.js` | `indicators.css` |
| всплывающее окно: открыть, закрыть по Escape и клику мимо, одно за раз | `popoverPanel({ id, title, label, className, align })` — стекло, заголовок `h2` и имя для диктора, `align: 'end'` — правым краем к контролу; `bindPopover` — открытие и закрытие; `closePopoverIn(root)` — закрыть окно, если его контрол внутри `root` | `js/ui/popover.js` | `shell.css` `.control-popover*`, `.glass` |
| иконка | `icon(name, class)` — только из `icons.js`, линией в размере `--icon-size` (`16`), крупные — `--icon-size-lg` (`22`), мелкие — `--icon-size-sm` (`12`); символы шрифта вместо иконок (стрелки, звёзды) не используются | `js/ui/icons.js` | — |

### Общие классы каркаса

Не модули, а общие классы (`shell.css` и стили без модуля в `css/components/`), которые блок ставит, а не повторяет.

| Класс | Что |
| --- | --- |
| `:focus-visible` (глобально) | кольцо фокуса `--focus-ring`; блок его не повторяет и не гасит, а меняет только `outline-offset` и `outline-color` |
| `.glass` | стекло всплывающих окон и подсказок (`R-50`) |
| `.control-popover`, `--end` | окно контрола: поверхность, заголовок, опции; `--end` — по правому краю якоря |
| `.visually-hidden` | текст только для screen reader |
| `.scroll-area` | полоса прокрутки |
| `tabular-nums` (глобально) | моноширинные цифры у любой роли (`C-01`) |
| `.inverse-card` (`inverse-card.css`) | выбранная карточка инверсной заливкой: белая в тёмной теме, чёрная в светлой; цвета содержимого — токены `--inverse-*`; им же — чип доли воронки (`funnelChip`) |
| `.glass-bar` (`glass-bar.css`) | невысокая стеклянная полоска с мягким градиентом (`__fill`, `--open` гаснет к концу) и точки на её концах: `.glass-bar-point` с тоном `tone--*`, `--ring` — кольцо, `--halo` — ореол выделенной. Место и длину задаёт блок: «Раскатки АБМ» — даты вех, «Где разница» — значения групп (`D-64`) |
| `.hover-row` (`hover-row.css`) | строка списка, которую можно выбрать: рамка и подложка `--row-hover` при наведении и фокусе; фокус — рамкой, без кольца; обёртка `.hover-row-host` держит наведение строки, пока указатель на соседней кнопке поверх неё (стрелка раскрытия аварии) |

## Инвентаризация

Сверка по всем страницам: главная, аналитик (`?page=analyst` —
режим главной без своей разметки), VOC-дайджест, VOC ролей, «Как считается»,
меню; десктопное приложение показывает тот же `site/`. Искались разметка и
стили в `js/blocks/`, `js/shell/`, страницах и `css/blocks/`, которые
повторяют компонент каталога или друг друга. Строка переходит из «Осталось
свести» в «Сведено», когда копия убрана; повтор ловит правило из колонки
«Правило», если копию можно узнать по шаблону.

### Сведено

| Копия | Где была | Стало | Правило |
| --- | --- | --- | --- |
| моноширинные цифры | свои `font-variant-numeric` в `distribution.css`, `metrics.css`, `verbatim.css`, `digest.css`, `sparkline.css` | глобальное правило `shell.css` | `tabular-nums-copy`, в JS — `tabular-nums-script` |
| кольцо фокуса | `verbatim.css` (строка «Топ проблем», лента), `insights.css` (кнопка справки), `antidrivers.css` (кнопка строки heatmap — оставлен только сдвиг внутрь) | глобальное `:focus-visible` | `focus-ring-copy`; погасить кольцо — `focus-ring-off` |
| мёртвые стили | `.summary-note--source`, `.summary-unavailable`, `.digest-segment__note`, `.tone--muted`, `.verbatim-card__head > .tag` — классы никто не ставит | удалены | — |
| подзаголовок дайджеста | `.digest-subhead` повторял `.digest-headline` | одно правило | — |
| чип выбора | `daysChip` в `insights.js` собирал `button.focus-chip` сам; `focusChip`, `detailEventChip`, `driverChip` повторяли сборку кнопки | `selectionChip` | `selection-chip-copy` |
| поле поиска | `.insight-search` (`insights.css`) и `.verbatim-search__input` (`verbatim.css`); во втором `:focus-visible` гасил кольцо, в первом не было внутренней тени | `search-field.css`: внутренняя тень у обоих, фокус — общее кольцо | `search-field-style-copy`, `search-field-input-copy` |
| строка с наведением | рамка, `--row-hover` и фокус повторены в `insights.css`, `conclusion.css`, `distribution.css` | `.hover-row` | `row-hover-copy` |
| служебная строка | `app-update.js` и `data-import.js` собирали строку `div.app-update` каждый сам, стили — в `shell.css` | `noticeBar`, `notice-bar.css` | `notice-bar-copy` |
| «Показать ещё» / «Скрыть» | вид кнопки повторён в `antidrivers.css` (`.heatmap-more`) и `verbatim.css` (`.verbatim-detail__more`), высота — отдельным правилом в `shell.css` | `paging.css` | `paging-label-copy`, `paging-style-copy` |
| подсказка на графике | `.chart-tooltip` (`dynamics.css`) и `.heatmap-tooltip` (`antidrivers.css`) — одно окно двумя копиями; `--tooltip-x/y` и отражение влево ставили `dynamics.js`, `antidrivers.js`, `chart-timeline.js` каждый сам; подсказка таймлайна у правого края уходила за сцену | `chartTooltip`, `chart-tooltip.css`; подсказка таймлайна отражается влево, как у графика | `chart-tooltip-copy`, `chart-tooltip-style-copy` |
| окно контрола | `div.control-popover.glass > h2` собирали руками справка календаря, «Как считается», импорт, настройки шапки, `filterPopover`, `periodPicker`; выравнивание правым краем повторено в `insights.css` и `shell.css` | `popoverPanel`, модификатор `--end` | `popover-panel-copy` |
| ячейка тепловой карты | кнопку ячейки ключевых срезов, `heatPill` дайджеста и шаг «Топ проблем» каждый собирал сам: классы `heatmap-cell tone-pill`, тон и `--heat-strength`; стили лежали в `antidrivers.css`, указатель-рука стоял и на пилюлях, которые не нажимаются | `heatCell`, `heat-cell.css`; рука и обводка при наведении — только у выбираемой ячейки-кнопки | `heat-cell-copy`, `component-style-in-block` |
| стили компонента в блоке | `hoverTooltip` — в `conclusion.css`, `chartTimeline` — в `dynamics.css`, `.delta--no-arrow` — в `verbatim.css` | `hover-tooltip.css`, `chart-timeline.css`, `indicators.css` | `component-style-in-block` |
| ключ легенды | `.plan-days__swatch` рисовал точку сам, в `metrics.css` | `legendMarker(…, { large: true })`, тон `tone--plan-in` | `legend-marker-copy` |
| горизонтальная прокрутка | `.heatmap-scroll` и `.problem-table-scroll` повторяли место полосы, маски и края; `antidrivers.js` и `verbatim-cards.js` сами ставили края и возвращали `scrollLeft`; детализация прокручивалась своим `overflow-x` без затухания | `hScroll` с `fade`, `markEdges`, `rememberScroll` | `h-scroll-style-copy`, `h-scroll-state-copy` |
| пусто в блоке | `conclusion.js`, `dynamics.js`, `digest.js` (`role-card__none`), `verbatim-table.js`, `main.js` — свой абзац; пустую строку таблицы собирали `verbatim-table.js` и `verbatim-cards.js` | `statusPanel`, `stateText`, `emptyTableRow` | `status-panel-copy` |
| синхронизация боковой колонки | `main.js` и `verbatim-cards.js` сами ставили `side-toggle-host--collapsed` и `hidden` колонке | `sideToggle({ host, panel, hostClass, around })` | `side-toggle-host-copy` |
| значение и дельта | `figureNode` (`metric__figure`) у плитки счётчика, итога, сегментов дайджеста и ролей рядом с `valueDelta` | `valueDelta`, вариант `wrap` — перенос дельты под число у плитки и итога | `value-delta-copy` |
| нет значения | прочерк строкой в таблице детализации, в доле оценок дайджеста, в группе «Топ проблем» и в числе карточек шапки, дайджеста и ролей | `emptyValue` | `empty-value-copy` |
| подпись переключателя | подпись перед `segmented` в шапке (`channel-switch__label`), и ключевых срезах (`heatmap-mode__label`) | вариант `caption` у `segmented` | `segmented-caption-copy` |
| кнопка сортировки в шапке | таблица детализации собирала `verbatim-head__sort` с треугольником сама; «Топ проблем» сортировал переключателем над таблицей | `sortButton`, `sort-button.css`; у детализации остаётся только кнопка фильтра рядом | `sort-button-copy` |

### Оставлено намеренно

| Что | Почему не копия |
| --- | --- |
| группа темы (`theme.js`) | переключатель с `aria-pressed`, не табы: `segmented` — tablist |
| кнопка снежинок (`snow.js`) | временная кнопка-иконка с `aria-pressed` в виде группы темы; уйдёт вместе со снегом |
| окно обратной связи (`feedback.js`) | диалог по центру окна, а не окно у контрола: заголовок `control-popover__title` общий, панель и закрытие свои |
| ячейка heatmap и кнопки выбора строки | выбираемая ячейка таблицы, а не чип |
| чипы видов событий календаря | фильтр-переключатель с точкой тона, а не выбор с крестиком |
| шапки таблиц | у каждой таблицы своя роль колонок |
| тихая подпись: `--color-text-tertiary` с `--type-caption` | это пара токенов роли текста, а не копия разметки: почти везде правило задаёт ещё раскладку элемента. Общий класс ничего не изменил бы на экране, а копию по шаблону не отличить от роли |
| аватар роли, звёзды оценки | один потребитель на вид |
| столбики дайджеста (`barsNode`) рядом с `columnBars` | у дайджеста свой вид: контур прогноза незаконченного месяца с «≈N», порог плана на дорожке, подпись под столбиком; общего с `columnBars` — только высота доли максимума |
| `title` у коротких подписей | полная подпись к коду (`D-53`) |
| «Сбросить фильтры» в шапке и в таблице | кнопка контрола шапки и ссылка в строке счётчика: разный уровень, вид не меняется (просьба заказчика не трогать стиль) |
| `.tone--*` календаря в `indicators.css` | палитра календаря `J-20`, `J-69`, `J-70` в области `.insights` |
