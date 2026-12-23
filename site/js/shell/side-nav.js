/*
  J-115: боковое меню — разделы дашборда, данные выгрузки и методика. Сворачивается до иконок:
  подписи уходят в подсказку и доступное имя, данные выгрузки — в подсказку иконки. Свёрнутость —
  удобство зрителя в localStorage. По умолчанию меню свёрнуто (решение 10.12, отменяет встречу 9.12), запоминается только
  раскрытое; без хранилища — свёрнуто. Ранний скрипт в index.html ставит атрибут до первой отрисовки, чтобы страница не прыгала.
*/

import { bindShortWords, formatCount, formatDate, formatDateRange, formatDays } from '../core/format.js';
import { staleDays } from '../core/freshness.js';
import { element } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { SOURCE_FIXTURE } from '../io/loader.js';
import { methodologyItems } from '../core/methodology.js';
import { bindPopover, popoverPanel } from '../ui/popover.js';
import { copyButton } from '../components/copy-button.js';
import { animateNav } from './nav-motion.js';
import { BETA, DEV, blockShown, pageShown, pageStatus } from '../core/features.js';
import { isDeveloperAllowed, isDeveloperMode, isViewingAsProduct, setViewAsProduct } from '../state/developer-mode.js';
import { switchControl } from '../components/switch.js';
import { VOC_10, VOC_21 } from '../core/voc-weighted.js';
import { tag } from '../components/tag.js';
import { roleAvatar } from '../components/role-avatar.js';
import { COMPARE_PAGE, HOME_PAGE, ROLE_PAGES } from '../state/url-state.js';
import { pageLink } from './page-link.js';

export { pageHref } from './page-link.js';

/* Метка статуса — у пункта меню и в шапке карточки: «Бета» видят все, «В разработке» — режим разработчика (core/features.js) */
const STATUS_MARKS = {
  [BETA]: { text: 'Бета', tone: 'neutral', hint: 'Бета: раздел в разработке, вид и расчёты могут измениться' },
  [DEV]: { text: 'В разработке', tone: 'orange', hint: 'В разработке: продакты эту страницу не видят' },
};

export function statusTag(status) {
  const mark = STATUS_MARKS[status];
  if (!mark) return null;
  const node = tag(mark.text, mark.tone);
  if (status === BETA) node.title = mark.hint;
  return node;
}

export const NAV_KEY = 'voc.nav';
const COLLAPSED = 'collapsed';
const EXPANDED = 'expanded';
/*
  J-151: страницы — пункты меню, страница живёт в URL (`page`). Продакты видят «Главную» (роли канала, домик), четыре
  страницы ролей с портретом вместо иконки, «Раскатки АБМ» и «Сравнение выборок»; остальное — режим разработчика (core/features.js).
  `hint` — чем пункт отличается от соседнего: подсказка в обоих состояниях меню
*/
export const SECTIONS = [
  { id: 'roles', label: 'Главная', icon: 'home', hint: 'VOC ролей канала за период: категории негатива, драйверы и динамика' },
  ...Object.entries(ROLE_PAGES).map(([id, role]) => ({ id, label: role, role })),
  { id: 'features', label: 'Раскатки АБМ', icon: 'gantt', hint: 'Раскатки фич по версиям АБМ: когда фича дошла до 10 тыс., 100 тыс. и всех клиентов' },
  { id: 'rollout', label: 'Сравнение выборок', icon: 'rollout', hint: 'Сравнение клиентов раскатки и остальных по списку пинов' },
  { id: 'digest', label: 'VOC-дайджест', icon: 'digest', hint: 'Месяц канала на одном экране: VOC, сегменты, категории негатива и триггеры' },
  { id: 'voc', label: 'Для продакта', icon: 'grid', hint: 'Прежняя главная по всем ролям канала' },
  /* Та же главная в режиме аналитика: продвинутые разрезы и колонки блоков (`context.analyst`) */
  { id: 'analyst', label: 'Для аналитика', icon: 'analyst', hint: 'Главная с продвинутыми режимами: урон, влияние, все типы событий и колонки' },
  { id: 'roles2', label: 'Роли 2', icon: 'users', hint: 'Выбранная роль: динамика, события, ключевые срезы и проблемы' },
  { id: 'incidents', label: 'Подбор инцидентов', icon: 'sliders', hint: 'Пороги правил на всей выгрузке: сколько инцидентов даст каждое' },
  { id: COMPARE_PAGE, label: 'VOC 1.0 и 2.1', icon: 'compare', hint: 'Сверка двух версий VOC: каналы, роли, триггеры и категории негатива' },
];

const root = () => globalThis.document?.documentElement ?? null;

export function isNavCollapsed() {
  return root()?.dataset?.nav === COLLAPSED;
}

export function setNavCollapsed(collapsed) {
  const html = root();
  if (html?.dataset) {
    if (collapsed) html.dataset.nav = COLLAPSED;
    else delete html.dataset.nav;
  }
  try {
    if (collapsed) globalThis.localStorage?.removeItem(NAV_KEY);
    else globalThis.localStorage?.setItem(NAV_KEY, EXPANDED);
  } catch {
    /* Хранилище недоступно — состояние живёт до перезагрузки */
  }
}

/* Подпись пункта — текстом в развёрнутом меню, в свёрнутом — подсказкой; screen reader читает текст всегда */
function navLabel(text) {
  return element('span', 'side-nav__label', text);
}

/*
  Кнопка сворачивания — последний пункт меню, в одной точке в обоих состояниях: у логотипа она меняла место
  при сворачивании. Стрелки показывают, куда двинется край меню; в развёрнутом — с подписью
*/
function toggleButton(nav) {
  const button = element('button', 'side-nav__link side-nav__toggle');
  button.type = 'button';
  button.dataset.action = 'nav-toggle';
  button.setAttribute('aria-controls', 'side-nav');
  const describe = () => {
    const collapsed = isNavCollapsed();
    const label = collapsed ? 'Развернуть меню' : 'Свернуть меню';
    button.setAttribute('aria-expanded', String(!collapsed));
    button.setAttribute('aria-label', label);
    /* Подсказка — только в свёрнутом: в развёрнутом подпись видна, как у остальных пунктов */
    if (collapsed) button.title = label;
    else button.removeAttribute('title');
    button.replaceChildren(icon(collapsed ? 'chevrons-right' : 'chevrons-left', 'side-nav__icon'), navLabel(label));
  };
  button.addEventListener('click', () => {
    animateNav(nav, document.querySelector?.('.workspace'), () => {
      setNavCollapsed(!isNavCollapsed());
      describe();
      syncTitles(nav);
    });
  });
  describe();
  return button;
}

/* В свёрнутом меню подписи скрыты визуально — название пункта остаётся подсказкой; пояснение пункта (`hint`) — в обоих */
function syncTitles(nav) {
  for (const node of nav.querySelectorAll('[data-nav-title]')) {
    const hint = node.dataset.navHint;
    if (isNavCollapsed()) node.title = hint ? `${node.dataset.navTitle} — ${hint}` : node.dataset.navTitle;
    else if (hint) node.title = hint;
    else node.removeAttribute('title');
  }
}

function sourceLine(source, dataError) {
  if (source !== SOURCE_FIXTURE) return element('span', 'source-note', 'Данные выгрузки');
  /* Явная пометка: молчаливый fallback маскирует сломанный pipeline */
  const note = element('span', 'source-note source-note--demo');
  note.append(element('span', 'source-note__mark', 'Демо-данные'));
  note.append(element('span', null, dataError ? 'выгрузка недоступна, показана фикстура' : 'показана фикстура'));
  return note;
}

/*
  D-35: свежесть — дата последней оценки, а не время сборки: пересобранная старая выгрузка выглядела свежей.
  Каналы с разной датой — каждый своей строкой, отставание дальше порога — спокойной подписью под ней; у демо-данных её нет
*/
function freshnessLines(lastRatings, today, demo) {
  if (!lastRatings.length) return [];
  const single = lastRatings.length === 1;
  const lagNote = ({ date, channels }) => {
    const lag = demo || !today ? null : staleDays(date, today);
    if (lag === null) return [];
    const text = single ? `Данные отстают от сегодня на ${formatDays(lag)}` : `${channels.join(', ')} ${channels.length > 1 ? 'отстают' : 'отстаёт'} на ${formatDays(lag)}`;
    return [{ text, note: true }];
  };
  if (single) return [{ text: `Последняя оценка — ${formatDate(lastRatings[0].date)}` }, ...lagNote(lastRatings[0])];
  return [{ text: 'Последняя оценка:' }, ...lastRatings.flatMap((group) => [{ text: `${group.channels.join(', ')} — ${formatDate(group.date)}` }, ...lagNote(group)])];
}

/* В свёрнутом меню всё это — подсказкой иконки */
function dataPanel({ manifest, source, dataError, rowsInSlice, page, lastRatings = [], today }) {
  const lines = [
    ...freshnessLines(lastRatings, today, source === SOURCE_FIXTURE),
    { text: `Выгрузка: ${formatDateRange(manifest.period?.from, manifest.period?.to)}` },
    /* У дайджеста и подбора инцидентов среза нет — число по периоду шапки спорило бы с содержимым страницы */
    ...(['digest', 'incidents', COMPARE_PAGE].includes(page) ? [] : [{ text: `Оценок в срезе: ${formatCount(rowsInSlice)}` }]),
  ];
  const panel = element('section', 'side-nav__data');
  panel.setAttribute('aria-label', 'Данные выгрузки');
  panel.dataset.navTitle = lines.map(({ text }) => text).join('\n');
  const mark = icon('database', 'side-nav__icon side-nav__data-icon');
  const body = element('div', 'side-nav__data-body');
  body.append(sourceLine(source, dataError), ...lines.map(({ text, note }) => element('span', note ? 'side-nav__data-note' : null, text)));
  panel.append(mark, body);
  return panel;
}

/* J-43: методика в popover; с J-115 вход в неё — пункт внизу меню, подпись короткая «Справка», заголовок popover полный */
function methodControl() {
  const item = element('div', 'side-nav__method');
  const trigger = element('button', 'side-nav__link');
  trigger.type = 'button';
  trigger.dataset.action = 'methodology';
  trigger.dataset.navTitle = 'Справка';
  trigger.append(icon('book', 'side-nav__icon'), navLabel('Справка'));
  const panel = popoverPanel({ id: 'method-popover', title: 'Как считаются данные', className: 'method-popover' });
  const list = element('dl', 'method-popover__list');
  for (const [term, text] of methodologyItems()) {
    list.append(element('dt', 'method-popover__term', term), element('dd', 'method-popover__text', bindShortWords(text)));
  }
  panel.append(list);
  item.append(trigger, panel);
  bindPopover(item, trigger, panel);
  return item;
}

/* J-44: ссылка на срез — текущий адрес со срезом; пункт меню на каждой странице, подпись — начало доступного имени */
export function copyLinkControl(copy) {
  const label = 'Поделиться: скопировать ссылку на срез';
  const item = copyButton({
    label,
    caption: 'Поделиться',
    captionClass: 'side-nav__label',
    iconName: 'link',
    iconClass: 'side-nav__icon',
    className: 'side-nav__link',
    text: () => location.href,
    ...(copy ? { copy } : {}),
  });
  item.classList.add('side-nav__copy');
  const button = item.querySelector('.side-nav__link');
  button.dataset.action = 'copy-link';
  button.dataset.navTitle = label;
  return item;
}

/*
  J-?: только где режим разработчика разрешён — переключатель «Вид продакта» ↔ «Вид разработчика» (с меткой «Вид продакта»).
  Вид продакта — ровно то, что видят продакты; выбор помнится в этом окне. `onChange` перерисовывает дашборд,
  без него (меню пустого приложения) страница перезагружается
*/
export function viewModeControl(onChange) {
  const asProduct = isViewingAsProduct();
  /* Подпись короткая — в строку меню; что сейчас на экране, говорит метка второй строкой */
  const label = asProduct ? 'Вид разработчика' : 'Вид продакта';
  const button = element('button', asProduct ? 'side-nav__link side-nav__view side-nav__view--product' : 'side-nav__link side-nav__view');
  button.type = 'button';
  button.dataset.action = 'view-mode';
  button.dataset.navTitle = label;
  button.dataset.navHint = asProduct ? 'Сейчас видно только то, что видят продакты. Вернуть всё «В разработке»' : 'Скрыть всё «В разработке», как у продактов';
  button.append(icon('eye', 'side-nav__icon'), navLabel(label));
  if (asProduct) {
    const mark = element('span', 'side-nav__dev');
    mark.append(tag('Вид продакта', 'orange'));
    button.append(mark);
  }
  button.addEventListener('click', () => {
    setViewAsProduct(!asProduct);
    globalThis.location?.reload();
  });
  return button;
}

/*
  Расчёт VOC — один на весь дашборд, поэтому над страницами, а не в шапке одной из них. Вид — как у «С кэшбеком»;
  в свёрнутом меню остаётся дорожка, название и состояние — в подсказке
*/
function versionControl({ vocVersion, onVersionChange }) {
  const weighted = vocVersion !== VOC_10;
  const item = switchControl({ label: 'VOC 2.1', checked: weighted, action: 'voc-version', onChange: (on) => onVersionChange?.(on ? VOC_21 : VOC_10), labelClass: 'side-nav__label' });
  item.classList.add('side-nav__version');
  item.dataset.navTitle = weighted ? 'VOC 2.1 включён' : 'VOC 2.1 выключен';
  item.dataset.navHint = 'VOC сценариев по числу срабатываний. Выключен — VOC 1.0, средняя оценка. Продакты переключатель не видят: у них всегда VOC 2.1';
  return item;
}

/* Перерисовка меню не сбрасывает прокрутку списка; текущий пункт, если он за краем списка, — на виду */
function keepListScroll(list, scrolled) {
  list.scrollTop = scrolled;
  const current = list.querySelector('[aria-current="page"]')?.getBoundingClientRect();
  const box = list.getBoundingClientRect();
  if (!current) return;
  if (current.bottom > box.bottom) list.scrollTop += current.bottom - box.bottom;
  else if (current.top < box.top) list.scrollTop -= box.top - current.top;
}

export function renderSideNav(host, context) {
  if (!host) return;
  const scrolled = host.querySelector('.side-nav__list')?.scrollTop ?? 0;
  const focusedAction = host.contains(document.activeElement) ? document.activeElement.dataset?.action : null;
  const brand = element('div', 'side-nav__brand');
  const logo = element('span', 'side-nav__logo');
  logo.append(element('strong', null, 'VOC'), element('span', 'side-nav__label', ' Dashboard'));
  brand.append(logo);

  const list = element('ul', 'side-nav__list scroll-area');
  const page = context?.page ?? HOME_PAGE;
  const developer = isDeveloperMode();
  /* J-?: страница «в разработке» вне режима разработчика — без пункта меню */
  for (const section of SECTIONS.filter(({ id }) => pageShown(id, developer))) {
    const status = pageStatus(section.id);
    const mark = STATUS_MARKS[status];
    const item = element('li');
    const link = pageLink(section.id, 'side-nav__link', { onNavigate: context?.onNavigate, current: page });
    link.dataset.navTitle = section.label;
    if (section.hint || mark) link.dataset.navHint = status === BETA && section.hint ? `${section.hint}. ${mark.hint}` : mark?.hint ?? section.hint;
    if (mark) link.classList.add('side-nav__link--dev');
    if (status === BETA) link.classList.add('side-nav__link--beta');
    link.dataset.action = `page-${section.id}`;
    link.append(section.role ? roleAvatar(section.role, 'side-nav__icon side-nav__avatar') : icon(section.icon, 'side-nav__icon'), navLabel(section.label));
    if (mark) {
      const line = element('span', 'side-nav__dev');
      line.append(statusTag(status));
      link.append(line);
    }
    item.append(link);
    list.append(item);
  }

  const version = context && blockShown('voc-toggle', developer) ? [versionControl(context)] : [];
  const foot = element('div', 'side-nav__foot');
  if (context) foot.append(dataPanel(context), copyLinkControl(), methodControl());
  if (isDeveloperAllowed()) foot.append(viewModeControl());
  foot.append(toggleButton(host));
  host.replaceChildren(brand, ...version, list, foot);
  keepListScroll(list, scrolled);
  syncTitles(host);
  if (focusedAction) host.querySelector(`[data-action="${focusedAction}"]`)?.focus();
}
