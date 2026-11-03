/**
 * Приёмник обратной связи десктопного приложения (docs/desktop-app.md, «Обратная связь»).
 *
 * Разворачивается один раз в Google Таблице владельца: «Расширения» → «Apps Script»,
 * вставить этот файл, указать OWNER_EMAIL, «Начать развертывание» → «Веб-приложение»,
 * «Выполнять от имени: меня», «У кого есть доступ: все». Адрес веб-приложения — в
 * переменную репозитория FEEDBACK_URL (Settings → Secrets and variables → Actions → Variables).
 *
 * Каждый отзыв — строка листа «Отзывы» и письмо на OWNER_EMAIL.
 */

const OWNER_EMAIL = 'you@example.com';
const SHEET = 'Отзывы';
const HEADER = ['Получен', 'Отправлен', 'Версия', 'ОС', 'Контакт', 'Комментарий', 'Канал и фильтры', 'Период данных', 'Листы', 'Действия', 'Контекст (JSON)'];
const MAX_COMMENT = 4000;
// Адрес веб-приложения зашит в публичную сборку: лимит защищает почту и таблицу от заливки.
const MAX_PER_HOUR = 30;

// Строка с `= + - @` в начале — формула: отзыв не должен выполниться в таблице.
function cell_(value) {
  const text = String(value == null ? '' : value);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function overLimit_() {
  const cache = CacheService.getScriptCache();
  const key = 'feedback-' + new Date().toISOString().slice(0, 13);
  const count = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(count), 3600);
  return count > MAX_PER_HOUR;
}

function sheet_() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = book.getSheetByName(SHEET) || book.insertSheet(SHEET);
  if (sheet.getLastRow() === 0) sheet.appendRow(HEADER);
  return sheet;
}

function reply_(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(event) {
  let record;
  try {
    record = JSON.parse(event.postData.contents);
  } catch (error) {
    return reply_({ ok: false, error: 'json' });
  }
  const comment = String(record.comment || '').slice(0, MAX_COMMENT);
  if (!comment.trim()) return reply_({ ok: false, error: 'comment' });
  if (overLimit_()) return reply_({ ok: false, error: 'rate-limit' });
  const context = record.context || {};
  const actions = (context.actions || []).map((item) => `${item.at} ${item.action} ${item.detail}`.trim()).join('\n');

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_().appendRow([
      new Date(), record.sent_at, record.app_version, record.platform, record.contact,
      comment, context.url_state, JSON.stringify(context.data_period || ''), (context.sheets || []).join(', '),
      actions, JSON.stringify(context),
    ].map((value, index) => (index === 0 ? value : cell_(value))));
  } finally {
    lock.releaseLock();
  }

  MailApp.sendEmail({
    to: OWNER_EMAIL,
    subject: `VOC Dashboard: отзыв${record.contact ? ' от ' + record.contact : ''}`,
    body: `${comment}\n\n—\nВерсия: ${record.app_version} (${record.platform})\nСрез: ${context.url_state || '—'}\n`
      + `Таблица: ${SpreadsheetApp.getActiveSpreadsheet().getUrl()}`,
  });
  return reply_({ ok: true });
}
