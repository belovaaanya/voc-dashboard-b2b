/*
  Мини-график столбиками (J-120): ряд значений без осей, вид столбиков урона динамики VOC — красный градиент
  гаснет к оси, верх скруглён. Шкала задаётся снаружи (`peak`): у нескольких графиков рядом высоты сравнимы.
  Значение у столбика — в подсказке, весь ряд — в подписи для экранного диктора
*/

import { element } from '../dom.js';

/* Ненулевой столбик не ниже этой доли: иначе одна жалоба рядом с пиком не видна */
const MIN_SHARE = 8;

export function miniBars(values, { peak = Math.max(1, ...values), titles = [], label, tone = 'negative' }) {
  /* Тон — смысл ряда: жалобы красным, позитив зелёным (J-123) */
  const chart = element('div', `mini-bars mini-bars--${tone}`);
  chart.setAttribute('role', 'img');
  if (label) chart.setAttribute('aria-label', label);
  values.forEach((value, index) => {
    const bar = element('span', `mini-bars__bar${value ? '' : ' mini-bars__bar--empty'}`);
    if (value) bar.style.setProperty('--bar-height', `${Math.max(MIN_SHARE, Math.round((value / peak) * 100))}%`);
    if (titles[index]) bar.title = titles[index];
    chart.append(bar);
  });
  return chart;
}
