/*
  «Роли 2»: ряд плиток ролей — название, как считается, VOC периода с дельтой, оценки и сколько из них с обратной связью.
  Нажатие выбирает роль для блоков ниже; выбрана всегда одна. Документ — docs/blocks-role-focus.md
*/
import { ROLE_ORDER, roleRule } from '../core/digest.js';
import { formatCount, formatShare, formatVoc } from '../core/format.js';
import { negativeFeedback, voc, vocDelta } from '../core/metrics.js';
import { planFor } from '../core/plan.js';
import { emptyValue } from '../components/empty-value.js';
import { hoverTooltip } from '../components/hover-tooltip.js';
import { statusPanel } from '../components/status-panel.js';
import { appendAll, element } from '../ui/dom.js';
import { ruleCaption } from './digest.js';
import { roleAvatar } from '../components/role-avatar.js';
import { countGroupNode, forecastNode, leadNode, metaRowNode, pairNode, planToneValue, sufficiencyNode, valueNode } from './metric-card.js';

/* Выбор перерисовывает плитки: фокус клавиатуры возвращается на выбранную */
let refocusRole = null;

function feedbackNode(rows) {
  const { count, share } = negativeFeedback(rows);
  const node = element('span', 'metric__meta role-tile__feedback');
  if (count === null) {
    node.append(emptyValue('признак не вычислен'), ' с ОС');
    return node;
  }
  node.textContent = `${formatCount(count)} с ОС`;
  hoverTooltip(node, [share === null ? 'Оценок 1–3 нет' : `${formatShare(share)} от оценок 1–3`,
    'Входят: комментарий клиента или обзвон', 'с установленной причиной снижения']);
  return node;
}

export const roleTile = (index) => (block, context) => {
  const role = ROLE_ORDER[index];
  const { state, setState, period, reference } = context;
  const { match, rule, external } = roleRule(state.channel, role);
  block.setTitle(role);
  block.setHead({ marker: roleAvatar(role), note: ruleCaption(rule) });
  const selected = state.roleFocus === role;
  block.element.classList.toggle('inverse-card', selected);
  if (external) {
    block.setContent(valueNode(null));
    return;
  }

  const all = context.selectAllRoles();
  const rows = all.rows.filter(match);
  const previous = all.previous.filter(match);
  const toggle = element('button', 'metric metric__toggle role-tile');
  toggle.type = 'button';
  toggle.setAttribute('aria-pressed', String(selected));
  toggle.addEventListener('click', () => {
    if (selected) return;
    refocusRole = document.activeElement === toggle ? role : null;
    setState({ ...state, roleFocus: role, detailEvent: null });
  });

  if (!rows.length) toggle.append(statusPanel('role-tile__none', { title: 'Нет оценок за период', look: 'quiet' }));
  else {
    const plan = planFor(reference?.plan, { channel: state.channel, from: period.from, to: period.to });
    const warning = sufficiencyNode(rows);
    const forecast = forecastNode(rows.length, previous.length, period);
    const value = voc(rows);
    appendAll(toggle,
      planToneValue(pairNode(formatVoc(value), leadNode(vocDelta(rows, previous), { strong: true }), undefined, { hint: forecast }), value, plan),
      metaRowNode(countGroupNode(rows.length, previous.length, period, { warning, unfinishedDelta: false }), feedbackNode(rows)));
  }
  /* Название роли — в шапке вне кнопки: вместе с числами оно входит в доступное имя */
  toggle.prepend(element('span', 'visually-hidden', `${role}. `));
  block.setContent(toggle);
  if (refocusRole === role) {
    refocusRole = null;
    toggle.focus();
  }
};
