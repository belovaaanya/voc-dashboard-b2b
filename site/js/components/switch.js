/* Переключатель «вкл / выкл» дорожкой: «С кэшбеком» в шапке и «VOC 2.1» в боковом меню */
import { element } from '../ui/dom.js';

export function switchControl({ label, checked, action, onChange, labelClass = '' }) {
  const item = element('label', 'filters__switch');
  const input = element('input', 'filters__switch-input');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.dataset.action = action;
  input.checked = checked;
  input.addEventListener('change', () => onChange?.(input.checked));
  const track = element('span', 'filters__switch-track');
  track.setAttribute('aria-hidden', 'true');
  item.append(input, track, element('span', `filters__switch-label ${labelClass}`.trim(), label));
  return item;
}
