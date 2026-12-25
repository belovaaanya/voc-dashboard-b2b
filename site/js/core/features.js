/*
  J-?: статусы страниц меню и крупных блоков — что видят продакты. После ответа
  участника «открываем X»: смена DEV на BETA или PROD здесь, APPROVED в test/features.test.js и строка журнала (docs/ui-shell.md#в-проде-и-в-разработке).

  PROD — видят все. BETA — видят все, с меткой «Бета»: ещё дорабатывается. DEV — только в режиме разработчика (файл-флаг приложения или локальный start.sh,
  docs/desktop-app.md#режим-разработчика): в обычном режиме страницы нет в меню, прямая ссылка открывает «Главную»,
  блок не рисуется. OFF — страница отложена: её нет ни у кого, даже в режиме разработчика, код остаётся в сборке.
*/

export const PROD = 'prod';
export const BETA = 'beta';
export const DEV = 'dev';
export const OFF = 'off';

/* Каждая страница меню — с явным статусом: новая страница без строки здесь валит test/features.test.js */
export const PAGE_STATUS = {
  roles: PROD,
  'role-owner': PROD,
  'role-accountant': PROD,
  'role-finexpert': PROD,
  'role-boss': PROD,
  features: BETA,
  rollout: BETA,
  digest: DEV,
  voc: DEV,
  analyst: DEV,
  roles2: OFF,
  incidents: DEV,
  'voc-compare': DEV,
};

/* Каждый блок реестра и отдельный срез внутри блока; без строки — «в разработке»: новое не видно продактам, пока его не согласовали */
export const BLOCK_STATUS = {
  'voc-channel': PROD,
  'voc-segment-1': PROD,
  'voc-segment-2': PROD,
  'voc-segment-3': PROD,
  'plan-days': PROD,
  distribution: PROD,
  summary: PROD,
  dynamics: PROD,
  antidrivers: PROD,
  'verbatim-cards': PROD,
  insights: PROD,
  'rating-path': BETA,
  'trigger-drift': DEV,
  'call-stats': DEV,
  emotions: DEV,
  'verbatim-table': PROD,
  rollout: PROD,
  'rollout-compare': PROD,
  'rollout-dynamics': PROD,
  'rollout-cuts': PROD,
  'digest-summary': PROD,
  'digest-segment-1': PROD,
  'digest-segment-2': PROD,
  'digest-segment-3': PROD,
  'digest-dko': PROD,
  'digest-products': PROD,
  'digest-stability': PROD,
  roles: PROD,
  'role-1': PROD,
  'role-2': PROD,
  'role-3': PROD,
  'role-4': PROD,
  'roles-other': PROD,
  'role-tile-1': PROD,
  'role-tile-2': PROD,
  'role-tile-3': PROD,
  'role-tile-4': PROD,
  'incident-rules': PROD,
  'incident-plan': PROD,
  'incident-series': PROD,
  'incident-drop': PROD,
  'incident-decline': PROD,
  'feature-rollouts': PROD,
  'voc-toggle': DEV,
  'compare-roles': DEV,
  'compare-triggers': DEV,
  'compare-categories': DEV,
};

export const pageStatus = (page) => PAGE_STATUS[page] ?? DEV;
export const blockStatus = (id) => BLOCK_STATUS[id] ?? DEV;

/** Видна ли страница: в проде и бета — всем, в разработке — только в режиме разработчика, отложенная — никому. Неизвестная — только ему. */
export const pageShown = (page, developer) => pageStatus(page) !== OFF && (developer || pageStatus(page) !== DEV);
export const blockShown = (id, developer) => developer || blockStatus(id) !== DEV;
