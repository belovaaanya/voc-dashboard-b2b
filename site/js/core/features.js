/*
  J-?: статусы страниц меню и крупных блоков — что видят продакты. Единственное место правки:
  «выпускаем X» = смена DEV на BETA или PROD здесь и строка журнала (docs/ui-shell.md#в-проде-и-в-разработке).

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
};

/* Крупные блоки внутри страниц; блок без строки — в проде вместе со своей страницей */
export const BLOCK_STATUS = {
  'call-stats': DEV,
  emotions: DEV,
  'rating-path': BETA,
  'trigger-drift': DEV,
  'voc-21': DEV,
};

export const pageStatus = (page) => PAGE_STATUS[page] ?? DEV;
export const blockStatus = (id) => BLOCK_STATUS[id] ?? PROD;

/** Видна ли страница: в проде и бета — всем, в разработке — только в режиме разработчика, отложенная — никому. Неизвестная — только ему. */
export const pageShown = (page, developer) => pageStatus(page) !== OFF && (developer || pageStatus(page) !== DEV);
export const blockShown = (id, developer) => developer || blockStatus(id) !== DEV;
