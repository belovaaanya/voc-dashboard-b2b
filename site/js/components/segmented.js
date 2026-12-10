/* Сегментный переключатель (C-03): одна сборка на все табы дашборда — каналы, масштаб, виды, сортировки */

import { element, withFullLabel } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { tag } from './tag.js';
import { slideSelection } from '../ui/motion.js';
import { holdDuring } from '../ui/page-height.js';

const STEPS = { ArrowRight: 1, ArrowLeft: -1 };

function selectedTab(host, label) {
  const group = [...host.querySelectorAll('.segmented[role="tablist"]')].find((node) => node.getAttribute('aria-label') === label);
  return group?.querySelector('[aria-selected="true"]');
}

/* Перерисованный блок уносит нажатый таб из DOM: фокус получает выбранный таб того же переключателя в той же карточке */
function restoreFocus(host, label, tab) {
  if (tab.isConnected || !host?.isConnected) return;
  selectedTab(host, label)?.focus();
}

export function targetIndex(event, index, count, disabled = () => false) {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  const step = event.key === 'Home' ? 1 : event.key === 'End' ? -1 : STEPS[event.key];
  if (!step) return null;
  let target = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : (index + step + count) % count;
  /* Недоступный таб клавиатура пропускает, как и клик */
  for (let tries = 0; tries < count && disabled(target); tries += 1) target = (target + step + count) % count;
  return disabled(target) ? null : target;
}

/*
  Подпись перед табами («Канал», «Цвет:», «Сначала частые:») — вариант `caption`: подпись и табы переносятся вместе.
  Имя для screen reader — у tablist (`label`), подпись видна глазу и не озвучивается дважды
*/
function withCaption(group, { caption, captionTone, className }) {
  const field = element('div', ['segmented-field', className].filter(Boolean).join(' '));
  const text = element('span', `segmented-field__caption${captionTone ? ` segmented-field__caption--${captionTone}` : ''}`, caption);
  text.setAttribute('aria-hidden', 'true');
  field.append(text, group);
  return field;
}

/* Табы по образцу ARIA APG: в порядке Tab один выбранный таб, стрелки влево и вправо, Home и End сразу выбирают таб */
/* `className` — у внешнего узла: у подписи с табами (`caption`), иначе у tablist */
/* У опции `disabled` — таб виден, но не выбирается; почему — его `title`, подсказкой при наведении */
export function segmented({ label, options, selected, onSelect, size = 'sm', caption, captionTone, className }) {
  const group = element('div', ['segmented', size === 'lg' && 'segmented--lg', !caption && className].filter(Boolean).join(' '));
  group.setAttribute('role', 'tablist');
  group.setAttribute('aria-label', label);
  const focusable = options.some(({ value }) => value === selected) ? selected : options[0]?.value;
  const tabs = [];
  /* Повторный выбор того же таба не пишет в историю браузера и не перерисовывает дашборд */
  const select = (index, origin) => {
    if (options[index].disabled) return;
    if (options[index].value === selected) {
      tabs[index].focus();
      return;
    }
    const host = group.closest('.card, #header');
    const from = group.querySelector('[aria-selected="true"]')?.getBoundingClientRect?.();
    holdDuring(group, () => {
      onSelect(options[index].value);
      restoreFocus(host, label, origin);
      if (!host?.isConnected) return;
      /* Движется только рамка выбора; содержимое встаёт на место без проявления (D-56) */
      slideSelection(from, selectedTab(host, label));
    });
  };

  options.forEach((option, index) => {
    /*
      J-135: значки смысла после подписи (треугольники урона и влияния) — в одной строке с ней; таб — колонка ради
      ширины под жирное начертание, поэтому подпись и значки в своей строке. Имя таба — по-прежнему подпись
    */
    /* `tag` — короткая метка после подписи («бета»): нейтральный тег со своей подсказкой, в одной строке с подписью */
    const content = option.icons?.length || option.tag ? element('span', 'segmented__row', option.label) : option.label;
    if (option.tag) {
      const mark = tag(option.tag.text, option.tag.tone ?? 'neutral');
      if (option.tag.title) mark.title = option.tag.title;
      content.append(mark);
    }
    if (option.icons?.length) {
      const marks = element('span', 'segmented__icons');
      marks.setAttribute('aria-hidden', 'true');
      for (const { name, tone } of option.icons) marks.append(icon(name, `segmented__icon${tone ? ` segmented__icon--${tone}` : ''}`));
      content.append(marks);
    }
    const button = typeof content === 'string' ? element('button', 'segmented__tab', content) : element('button', 'segmented__tab');
    if (typeof content !== 'string') button.append(content);
    const tab = withFullLabel(button, option.title);
    tab.type = 'button';
    tab.dataset.label = option.label;
    tab.tabIndex = option.value === focusable ? 0 : -1;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(option.value === selected));
    if (option.disabled) tab.setAttribute('aria-disabled', 'true');
    tab.addEventListener('click', () => select(index, tab));
    tab.addEventListener('keydown', (event) => {
      const target = targetIndex(event, index, options.length, (at) => options[at].disabled === true);
      if (target === null) return;
      event.preventDefault();
      select(target, tab);
    });
    tabs.push(tab);
    group.append(tab);
  });
  return caption ? withCaption(group, { caption, captionTone, className }) : group;
}
