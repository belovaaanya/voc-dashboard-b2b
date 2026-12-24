"""Генератор синтетической выгрузки → data/voc-dashboard.xlsx.

Репозиторий публичный: реальная выгрузка сюда попасть не может
(docs/data-model.md §8), поэтому первый xlsx собирается из выдуманных строк
в структуре §3.

Данные внутренне непротиворечивы: VOC любого среза равен среднему
MARK1_VALUE по его строкам, доли распределения дают ровно 100 %, план
задан так, чтобы бейдж был правдив. Ориентиры макета, которые сами себе
противоречат, не воспроизводятся — V-13, V-14, V-22.

Детерминирован: один и тот же seed и фиксированные метаданные архива дают
байт-в-байт одинаковый файл, иначе тесты и git-диффы не воспроизводимы.
"""

from __future__ import annotations

import argparse
import math
import random
import re
import zipfile
from datetime import date, datetime, time, timedelta
from pathlib import Path

from voc_schema import (
    MARKS,
    DICTIONARY_COLUMNS,
    DICTIONARY_SCENARIO_COLUMNS,
    DICTIONARY_SHEET_PREFIX,
    EMOTION_FIELDS,
    FEATURE_COLUMNS,
    FEATURE_OPTIONAL_COLUMNS,
    FEATURES_SHEET,
    FIRING_REQUIRED,
    FIRINGS_SHEET,
    PIN_FIELDS,
    INCIDENT_COLUMNS,
    INCIDENTS_SHEET,
    INSIGHT_COLUMNS,
    INSIGHTS_SHEET,
    LABELS_COLUMNS,
    LABELS_SHEET,
    PAGE_COLUMN,
    PLAN_COLUMNS,
    PLAN_SHEET,
    PLAN_VERSION_COLUMN,
    RATING_COLUMNS,
    ROLE_COLUMN,
    ROLLOUT_COLUMNS,
    ROLLOUTS_SHEET,
    SCENARIO_COLUMN,
    SCREEN_COLUMN,
    VOC21_SUFFIX,
    as_screen,
)

SEED = 20260501
# Эмоция отзыва (`J-347`): разметка только за последний месяц сэмпла, как в выгрузке — только за ноябрь.
# Значения выдуманы и выводятся из index, не из rng: иначе сдвинулись бы оценки всего сэмпла.
EMOTION_MONTH = (2026, 5)
SAMPLE_EMOTIONS = ("Злость", "Разочарование", "Тревога", "Усталость", "Растерянность", "Недоверие")
DEFAULT_OUTPUT = Path("data/voc-dashboard.xlsx")

CURRENT_PERIOD = (date(2026, 5, 1), date(2026, 5, 31))
PREVIOUS_PERIOD = (date(2026, 4, 1), date(2026, 4, 30))

# requirements 3.2: «21.05 → VOC ↓ → платежи / выписка / лояльность ↓».
DIP_DAY = date(2026, 5, 21)

# Метаданные архива фиксированы ради детерминированности файла.
EXTRACT_TIMESTAMP = datetime(2026, 6, 1)

# (канал, период, сегмент) → (число оценок, VOC на карточке).
# Чем именно продиктован каждый набор — data-model §9.
BLOCKS = [
    ("АБМ", CURRENT_PERIOD, "ММБ", 6240, 4.92),
    ("АБМ", CURRENT_PERIOD, "СБ", 4207, 4.87),
    ("АБМ", CURRENT_PERIOD, "КИБ", 12, 4.83),
    ("АБМ", PREVIOUS_PERIOD, "ММБ", 5900, 4.83),
    ("АБМ", PREVIOUS_PERIOD, "СБ", 3994, 4.90),
    ("АБМ", PREVIOUS_PERIOD, "КИБ", 8, 4.75),
    ("НИБ", CURRENT_PERIOD, "ММБ", 2480, 4.74),
    ("НИБ", CURRENT_PERIOD, "СБ", 1620, 4.66),
    ("НИБ", CURRENT_PERIOD, "КИБ", 18, 4.61),
    ("НИБ", PREVIOUS_PERIOD, "ММБ", 2400, 4.80),
    ("НИБ", PREVIOUS_PERIOD, "СБ", 1567, 4.64),
]

# Выгрузка VOC 2.1 — своя: другие объёмы и оценки при тех же каналах, периодах и сегментах (§3.9).
BLOCKS_21 = [
    ("АБМ", CURRENT_PERIOD, "ММБ", 5310, 4.91),
    ("АБМ", CURRENT_PERIOD, "СБ", 3560, 4.88),
    ("АБМ", CURRENT_PERIOD, "КИБ", 10, 4.80),
    ("АБМ", PREVIOUS_PERIOD, "ММБ", 5020, 4.84),
    ("АБМ", PREVIOUS_PERIOD, "СБ", 3390, 4.89),
    ("АБМ", PREVIOUS_PERIOD, "КИБ", 8, 4.75),
    ("НИБ", CURRENT_PERIOD, "ММБ", 2270, 4.73),
    ("НИБ", CURRENT_PERIOD, "СБ", 1490, 4.67),
    ("НИБ", CURRENT_PERIOD, "КИБ", 15, 4.60),
    ("НИБ", PREVIOUS_PERIOD, "ММБ", 2190, 4.78),
    ("НИБ", PREVIOUS_PERIOD, "СБ", 1440, 4.65),
]
# В обычной выгрузке сценарий один на канал: по нему импорт отличает её от выгрузки VOC 2.1.
SHARED_SCENARIOS = {"АБМ": "Использование мобильного приложения", "НИБ": "Использование Интернет-Банка"}

CHANNEL_CODES = {"АБМ": "ABM", "НИБ": "NIB"}

# Общие триггеры ведут к разным КП и продуктам: на этом различии проявляется
# join только по триггеру, без канала (§3.2).
DICTIONARIES = {
    "АБМ": [
        ("Отправка платежа", "Платежи и переводы", "Платежи", "Платёж контрагенту"),
        ("Подтверждение платежа", "Платежи и переводы", "Платежи", "Платёж контрагенту"),
        ("Экспорт выписки из раздела", "Отчётность", "Выписки", "Выгрузка выписки"),
        ("Просмотр выписки", "Отчётность", "Выписки", "Просмотр выписки"),
        ("Вход в приложение", "Доступ", "Аутентификация", "Вход по коду"),
        ("Смена лимитов карты", "Обслуживание карт", "Карты", "Настройка карты"),
        ("Открытие счёта", "Онбординг", "Расчётный счёт", "Открытие счёта"),
        ("Заявка на кредит", "Кредитование", "Кредиты", "Заявка на кредит"),
        ("Обращение в поддержку", "Поддержка", "Поддержка", "Чат с поддержкой"),
        ("Программа лояльности", "Лояльность", "Лояльность", "Начисление баллов"),
        ("Валютный контроль", "ВЭД", "Валютный контроль", "Валютные документы"),
        ("Зарплатный проект", "Зарплатный проект", "Зарплата", "Выплата зарплаты"),
    ],
    "НИБ": [
        ("Отправка платежа", "Платежи (web)", "Платёжное поручение", "Платёж контрагенту"),
        ("Импорт реестра платежей", "Платежи (web)", "Платёжное поручение", "Загрузка реестра"),
        ("Экспорт выписки из раздела", "Документооборот", "Выписки", "Выгрузка выписки"),
        ("Подписание документа", "Документооборот", "ЭЦП", "Подписание документа"),
        ("Вход в приложение", "Доступ", "Вход по сертификату", "Вход по сертификату"),
        ("Открытие счёта", "Онбординг", "Расчётный счёт", "Открытие счёта"),
        ("Заявка на кредит", "Кредитование", "Кредиты", "Заявка на кредит"),
        ("Обращение в поддержку", "Поддержка", "Поддержка", "Чат с поддержкой"),
        ("Программа лояльности", "Лояльность", "Лояльность", "Начисление баллов"),
        ("Валютный контроль", "ВЭД", "Валютный контроль", "Валютные документы"),
    ],
}

# Пары триггеров, которые в справочнике сходятся в один продукт: на них
# проверяется обязательная дедупликация по VOC_CCODE внутри группы (§5.2).
COLLAPSING_PAIRS = {
    "АБМ": ("Отправка платежа", "Подтверждение платежа"),
    "НИБ": ("Отправка платежа", "Импорт реестра платежей"),
}

PROBLEMS = {
    "Платежи": [
        ("Ошибка", "Платёж висит в обработке"),
        ("Долго", "Платёж уходит дольше обещанного"),
        ("Непонятно", "Непонятен статус платежа"),
    ],
    "Выписки": [
        ("Ошибка", "Выписка выгружается без НДС"),
        ("Не нашёл", "Не удаётся выгрузить выписку по счёту за период более 30 дней в формате 1С"),
        ("Долго", "Выписка формируется несколько минут"),
    ],
    "Доступ": [
        ("Ошибка", "Не приходит SMS-код"),
        ("Отказ", "Вход блокируется без объяснения причины"),
    ],
    "Карты": [
        ("Не нашёл", "Не нашёл, где менять лимиты"),
        ("Отказ", "Отказ в смене лимита"),
    ],
    "Кредиты": [
        ("Отказ", "Отказ без объяснения причины"),
        ("Долго", "Заявка рассматривается неделю"),
    ],
    "Поддержка": [
        ("Долго", "Оператор отвечает больше часа"),
        ("Непонятно", "Ответ не по существу вопроса"),
    ],
    "Лояльность": [
        ("Непонятно", "Непонятно, как начисляются баллы"),
        ("Отказ", "Баллы не начислились за операцию"),
    ],
    "ВЭД": [
        ("Долго", "Валютный контроль запрашивает документы повторно"),
        ("Непонятно", "Непонятен перечень документов"),
    ],
    "Документооборот": [
        ("Ошибка", "Документ не подписывается ЭЦП"),
        ("Не нашёл", "Не нашёл отправленный документ"),
    ],
}

# Смещение VOC триггера и его вес в объёме, по периодам: ими задан антидрайвер
# периода для рейтинга P0 №5.
TRIGGER_TREND = {
    "АБМ": {
        "Экспорт выписки из раздела": {"previous": (-0.05, 1.0), "current": (-0.45, 2.4)},
        "Просмотр выписки": {"previous": (-0.03, 1.0), "current": (-0.30, 1.6)},
        "Валютный контроль": {"previous": (-0.05, 1.0), "current": (-0.35, 1.4)},
        "Программа лояльности": {"previous": (-0.02, 1.0), "current": (-0.12, 1.0)},
        "Отправка платежа": {"previous": (-0.08, 1.0), "current": (+0.04, 0.9)},
        "Вход в приложение": {"previous": (-0.10, 1.2), "current": (+0.06, 0.8)},
    },
    "НИБ": {
        "Подписание документа": {"previous": (-0.04, 1.0), "current": (-0.40, 1.8)},
        "Импорт реестра платежей": {"previous": (-0.06, 1.0), "current": (-0.28, 1.3)},
        "Отправка платежа": {"previous": (-0.05, 1.0), "current": (+0.05, 0.9)},
    },
}

# Триггеры просадки и их вес в ней: порядок обязан читаться, а не выигрываться
# третьим знаком (requirements 3.2).
DIP_TRIGGERS = {
    "Отправка платежа": 1.0,
    "Экспорт выписки из раздела": 0.62,
    "Программа лояльности": 0.30,
}
DIP_DEPTH = 0.75

# Группа и категория негатива — своя разметка выгрузки, не связанная с domain/problem.
NEGATIVE_CATEGORIES = [
    ("Технические проблемы", "Ошибка при выполнении операции"),
    ("Технические проблемы", "Приложение зависает"),
    ("Скорость", "Долгое выполнение операции"),
    ("Интерфейс", "Не нашёл нужную функцию"),
    ("Сервис", "Ответ поддержки не помог"),
    ("Условия", "Не устраивают тарифы"),
]

# Роль клиента в компании: доля среди низких (1–3) и остальных оценок, %; часть оценок без роли — пустая ячейка выгрузки.
# Доли разные, чтобы плитки ролей «Главной» не показывали один и тот же VOC. ЛПР плитки не имеет — он в «Других ролях».
ROLE_SHARES = {
    "Предприниматель": (24, 36),
    "Бухгалтер": (36, 26),
    "Альфа-Босс": (10, 16),
    "Фин.эксперт": (20, 13),
    "ЛПР": (10, 9),
}

# Платформа и версия приложения есть только у мобильного канала.
MOBILE_CHANNEL = "АБМ"
APP_VERSIONS = ["5.10.0", "5.11.2", "5.12.0", "5.12.1"]

# Триггер → область (domain) для разметки проблемы.
TRIGGER_DOMAIN = {
    "Отправка платежа": "Платежи",
    "Подтверждение платежа": "Платежи",
    "Импорт реестра платежей": "Платежи",
    "Экспорт выписки из раздела": "Выписки",
    "Просмотр выписки": "Выписки",
    "Вход в приложение": "Доступ",
    "Смена лимитов карты": "Карты",
    "Открытие счёта": "Доступ",
    "Заявка на кредит": "Кредиты",
    "Обращение в поддержку": "Поддержка",
    "Программа лояльности": "Лояльность",
    "Валютный контроль": "ВЭД",
    "Зарплатный проект": "Платежи",
    "Подписание документа": "Документооборот",
}

COMMENTS = {
    1: [
        "Второй день не могу отправить платёж, поддержка молчит.",
        "Всё сломано, работать невозможно.",
        "Деньги списались, платёж не ушёл. Никто не может объяснить, где они.",
        "Третье обращение по одной и той же проблеме, результата нет.",
    ],
    2: [
        "Работает, но приходится делать лишние шаги.",
        "Долго и непонятно, где искать нужный раздел.",
        "Каждый раз приходится звонить в поддержку, чтобы завершить операцию.",
        "Обещали решить за сутки, идёт четвёртый день.",
    ],
    3: [
        "В целом нормально, но есть к чему придраться.",
        "Пользоваться можно, удобства не хватает.",
        "Половина операций проходит с первого раза, половина — со второго.",
        "Сойдёт, но коллеги в другом банке делают то же самое быстрее.",
    ],
    4: [
        "Удобно, но хотелось бы быстрее.",
        "Почти всё устроило, мелкие шероховатости остались.",
        "Работает предсказуемо, не хватает только уведомления о статусе.",
        "Хорошо, но выгрузку приходится перепроверять руками.",
    ],
    5: [
        "Всё быстро и понятно, спасибо.",
        "Удобно, ничего лишнего.",
        "Пользуюсь каждый день, вопросов нет.",
        "Разобрался без инструкции, это лучшая похвала.",
        "Перешли из другого банка и не пожалели.",
    ],
}

# Длинный многострочный комментарий: на коротких однострочных фразах не
# проверить ни перенос, ни обрезку в карточке и таблице.
LONG_COMMENT = (
    "Выгружаю выписку для бухгалтерии каждый месяц, и каждый раз приходится "
    "делать это в три приёма, потому что за период больше тридцати дней файл "
    "не формируется.\n"
    "В формате 1С часть операций теряется — из-за этого сверка занимает лишний "
    "день, и это единственное, что меня всерьёз раздражает в остальном удобном "
    "банке."
)

# План ведётся на канал, сегменты читаются по коридору канала (R-32). У НИБ за
# текущий период плана нет — на нём проверяется отсутствие бейджа (D-04).
PLAN = [
    ("АБМ", None, CURRENT_PERIOD, 4.88, 4.95),
    ("АБМ", None, PREVIOUS_PERIOD, 4.80, 4.88),
    ("НИБ", None, PREVIOUS_PERIOD, 4.70, 4.80),
]

# План VOC 2.1 — свой, на канал, общий для ролей: задан так, чтобы среди плиток были роли выше, ниже и в плане.
PLAN_21 = [
    ("АБМ", None, CURRENT_PERIOD, 4.89, 4.94),
    ("АБМ", None, PREVIOUS_PERIOD, 4.80, 4.88),
    ("НИБ", None, CURRENT_PERIOD, 4.66, 4.76),
    ("НИБ", None, PREVIOUS_PERIOD, 4.68, 4.78),
]

# Срабатывания триггеров опроса — веса VOC 2.1: число в будний день у роли с долей 1.
FIRINGS_PER_DAY = {
    "Отправка платежа": 900,
    "Подтверждение платежа": 420,
    "Импорт реестра платежей": 160,
    "Подписание документа": 380,
    "Экспорт выписки из раздела": 310,
    "Просмотр выписки": 540,
    "Вход в приложение": 1200,
    "Смена лимитов карты": 90,
    "Открытие счёта": 40,
    "Заявка на кредит": 60,
    "Обращение в поддержку": 130,
    "Программа лояльности": 110,
    "Валютный контроль": 70,
    "Зарплатный проект": 150,
}
CHANNEL_FIRINGS = {"АБМ": 1.0, "НИБ": 0.45}
# Доля роли в срабатываниях и триггеры, которые она запускает чаще: у ролей разные веса сценариев.
ROLE_FIRINGS = {
    "Предприниматель": (1.0, {"Отправка платежа": 1.5, "Программа лояльности": 1.6}),
    "Бухгалтер": (0.8, {"Экспорт выписки из раздела": 3.0, "Импорт реестра платежей": 2.5, "Зарплатный проект": 2.0}),
    "Альфа-Босс": (0.4, {"Просмотр выписки": 1.8, "Вход в приложение": 1.4}),
    "Фин.эксперт": (0.35, {"Валютный контроль": 5.0, "Подписание документа": 2.0}),
    "ЛПР": (0.2, {"Подтверждение платежа": 2.0}),
}

# Экран перед оценкой, выдуманный: имя экрана АБМ и страница НИБ. У триггера первый экран — обычный, второй — «больной»:
# низкие оценки чаще приходят с него; третий общий с соседним триггером. Подписи есть только у экранов АБМ.
SCREENS = {
    "MAIN_OPEN": ("main_s", "/dashboard/", "Главная"),
    "LOGIN_CODE": ("loginCode_s", "/login/code", "Код входа"),
    "PAYMENT_FORM": ("paymentForm_s", "/payment/new/", "Форма платежа"),
    "SIGN_LIST": ("signList_s", "/sign", "На подпись"),
    "PAYMENT_DETAILS": ("paymentDetails_s", "/payment/1042/", "Детали платежа"),
    "FEED_SCROLL": ("operationsFeed_s", "/operations", "Лента операций"),
    "STATEMENT_FORMAT": ("statementFormat_s", "/statement/export", "Формат выписки"),
    "STATEMENT_OPEN": ("statement", "/statement/", "Выписка"),
    "CARD_LIMITS": ("cardLimits_s", "/cards/limits", "Лимиты карты"),
    "CHAT_OPEN": ("chat_s", "/chat", "Чат"),
    "ASSISTANT_LINK": ("assistantDialog_s", "/assistant", "Нейропомощник"),
    "SHOWCASE_OPEN": ("showcase_s", "/products", "Витрина продуктов"),
    "LOAN_FORM": ("loanForm_s", "/loans/form", "Анкета на кредит"),
    "CASHBACK_OPEN": ("cashback_s", "/cashback", "Кэшбэк"),
    "CURRENCY_DOC": ("currencyDoc_s", "/currency/documents", "Валютные документы"),
    "STAFF_LIST": ("staffList_s", "/payroll/staff", "Список сотрудников"),
}

TRIGGER_SCREENS = {
    "Отправка платежа": ("PAYMENT_FORM", "SIGN_LIST", "PAYMENT_DETAILS"),
    "Подтверждение платежа": ("PAYMENT_DETAILS", "SIGN_LIST", "PAYMENT_FORM"),
    "Импорт реестра платежей": ("PAYMENT_FORM", "PAYMENT_DETAILS", "FEED_SCROLL"),
    "Подписание документа": ("SIGN_LIST", "LOGIN_CODE", "CURRENCY_DOC"),
    "Экспорт выписки из раздела": ("STATEMENT_OPEN", "STATEMENT_FORMAT", "FEED_SCROLL"),
    "Просмотр выписки": ("FEED_SCROLL", "ASSISTANT_LINK", "STATEMENT_OPEN"),
    "Вход в приложение": ("MAIN_OPEN", "LOGIN_CODE", "FEED_SCROLL"),
    "Смена лимитов карты": ("CARD_LIMITS", "ASSISTANT_LINK", "MAIN_OPEN"),
    "Открытие счёта": ("SHOWCASE_OPEN", "CHAT_OPEN", "MAIN_OPEN"),
    "Заявка на кредит": ("SHOWCASE_OPEN", "LOAN_FORM", "CHAT_OPEN"),
    "Обращение в поддержку": ("CHAT_OPEN", "ASSISTANT_LINK", "MAIN_OPEN"),
    "Программа лояльности": ("CASHBACK_OPEN", "MAIN_OPEN", "SHOWCASE_OPEN"),
    "Валютный контроль": ("CURRENCY_DOC", "CHAT_OPEN", "PAYMENT_FORM"),
    "Зарплатный проект": ("STAFF_LIST", "SIGN_LIST", "PAYMENT_FORM"),
}


def _sample_screen(trigger, mark, index):
    """Ключ SCREENS — из index, не из rng, иначе сдвинулся бы весь сэмпл; у каждой 17-й оценки пусто."""
    if index % 17 == 0:
        return None
    usual, sore, shared = TRIGGER_SCREENS[trigger]
    share = index * 37 % 100
    if mark <= 3:
        return sore if share < 65 else usual if share < 85 else shared
    return usual if share < 62 else shared if share < 85 else sore


def _sample_role(mark, index):
    """Роль — из index, не из rng, иначе сдвинулся бы весь сэмпл; у каждой 23-й оценки пусто."""
    if index % 23 == 0:
        return None
    left = index // 7 * 61 % 100
    for role, shares in ROLE_SHARES.items():
        left -= shares[0 if mark <= 3 else 1]
        if left < 0:
            return role
    raise ValueError("доли ролей не дают 100 %")


def _screen_cells(channel, key):
    """Ячейки SCREEN_COLUMN и PAGE_COLUMN: заполнена только колонка своего канала."""
    if key is None:
        return None, None
    name, page, _ = SCREENS[key]
    return (None, page) if channel == "НИБ" else (name, None)


# Часть типов проблем подписи не имеет: на них проверяется fallback D-02.
LABELS = [
    ("канал", "АБМ", "Мобильный банк для бизнеса"),
    ("канал", "НИБ", "Интернет-банк для бизнеса"),
    ("сегмент", "ММБ", "Малый и микробизнес"),
    ("сегмент", "СБ", "Средний бизнес"),
    ("сегмент", "КИБ", "Крупный и инвестиционный бизнес"),
    ("тип проблемы", "Ошибка", "Техническая ошибка"),
    ("тип проблемы", "Не нашёл", "Не нашёл нужное"),
    *(("экран", as_screen(name), label) for name, _, label in SCREENS.values()),
]

# Ответ агента инсайтов: ключ и значение — строки `node tools/anomaly_table.mjs` по этому сэмплу (D-51);
# разрез каждой строки набирает не меньше MIN_EVENT_RATINGS оценок за период, иначе блок её не покажет (R-25).
AGENT_INSIGHTS = [
    (DIP_DAY, "АБМ", "voc", "channel", "Мобильный банк для бизнеса", 4.73,
     "Просели платежи", "high"),
    (DIP_DAY, "АБМ", "voc", "trigger", "Отправка платежа", 4.57,
     "Платежи уходят дольше обещанного", "high"),
    (DIP_DAY, "АБМ", "frequency", "problem", "Выписка выгружается без НДС", 12,
     "Всплеск жалоб на выписку без НДС", "high"),
    (DIP_DAY, "НИБ", "voc", "trigger", "Отправка платежа", 4.11,
     "Та же просадка платежей, что в мобильном банке", "medium"),
    (date(2026, 5, 28), "АБМ", "frequency", "problem", "Выписка выгружается без НДС", 1,
     "Единичное упоминание — на тренд не тянет", "low"),
]


# События календаря (R-39): раскатка на 10k у АБМ, событие всех каналов (пустой канал), эффект и долей, и процентами.
ROLLOUTS = [
    ("АБМ", date(2026, 5, 14), 10000, "Новый экран платежей"),
    ("АБМ", date(2026, 4, 22), 2500, "Шаблоны выписки"),
    ("НИБ", date(2026, 5, 19), 4000, None),
    (None, date(2026, 5, 6), 15000, "Обновлённый вход"),
]
# Вехи раскатки фич АБМ (rollouts_data): название, версия как в выгрузке, область, команда, платформа,
# день старта от FEATURE_START, сколько вех пройдено (0–3), плановая дата «на всех», «не планируется на всех».
FEATURE_START = date(2026, 3, 2)
FEATURES = [
    ("Шаблоны платежей", "12.1", "Платежи", "Платежи", "all", 0, 3, None, False),
    ("Повтор платежа из истории", "12.1", "Платежи", "Платежи", "all", 5, 3, None, False),
    ("Тёмная тема", "12.1", "Оформление", "Платформа", "ios", 9, 3, None, False),
    ("Push о поступлениях", "12.1", "Уведомления", "Каналы", "android", 12, 2, None, False),
    ("Новая авторизация по биометрии", "12.2", "Вход", "Платформа", "all", 16, 3, None, False),
    ("Выписка в PDF", "12.2", "Счета", "Счета", "all", 19, 3, None, False),
    ("Фильтры в истории операций", "12.2", "Счета", "Счета", "all", 23, 2, date(2026, 6, 15), False),
    ("Подпись пачки платёжек", "12.2", "Платежи", "Платежи", "all", 26, 1, None, False),
    ("Курсы валют на главной", "12.3", "Валютный контроль", "ВЭД", "all", 30, 3, None, False),
    ("Онлайн-чат с менеджером", "12.3", "Поддержка", "Каналы", "all", 33, 2, None, False),
    ("Сканер QR для оплаты", "12.3", "Платежи", "Платежи", "android", 36, 3, None, False),
    ("Виджет остатка на счёте", "12.3", "Счета", "Счета", "ios", 38, 1, None, False),
    ("Контрагенты из ЕГРЮЛ", "12.3.1", "Платежи", "Платежи", "all", 41, 2, None, False),
    ("Автоплатёж налогов", "12.3.1", "Налоги", "Налоги", "all", 43, 1, date(2026, 7, 1), False),
    ("Новый экран платежей", "12.4", "Платежи", "Платежи", "all", 47, 3, None, False),
    ("Зарплатный проект в приложении", "Релиз 12.4", "Зарплата", "Зарплата", "all", 49, 2, None, False),
    ("Запрос справок онлайн", "12.4", "Документы", "Документы", "all", 52, 1, None, False),
    ("Карта бизнес-кешбэка", "12.4", "Карты", "Карты", "ios", 54, 1, None, True),
    ("Напоминания о налогах", "12.4", "Налоги", "Налоги", "all", 56, 2, None, False),
    ("Обновлённый вход", "12.5", "Вход", "Платформа", "all", 60, 2, date(2026, 6, 20), False),
    ("Шаблоны выписки", "12.5", "Счета", "Счета", "all", 63, 1, None, False),
    ("Голосовой помощник", "12.5 beta", "Поддержка", "Каналы", "android", 66, 1, None, False),
    ("Документы на подпись", "12.5", "Документы", "Документы", "all", 69, 1, None, False),
    ("Лимиты по картам сотрудников", "12.10", "Карты", "Карты", "all", 72, 1, None, False),
    ("Экспорт в 1С", "12.10", "Интеграции", "Интеграции", "all", 74, 1, None, False),
    ("Онбординг нового клиента", None, "Онбординг", "Каналы", "all", 20, 3, None, False),
    ("Рекомендации продуктов", "-", "Продажи", "Продажи", "all", 45, 1, None, True),
    ("Опрос после платежа", None, "Обратная связь", "Каналы", "all", 58, 2, None, False),
    ("Сравнение тарифов", "12.6", "Тарифы", "Продажи", "all", 80, 0, date(2026, 8, 1), False),
    ("Мультивалютный счёт", None, "Валютный контроль", "ВЭД", "all", 85, 0, None, False),
]
# Дни от старта до охвата 100 тыс. и всех клиентов
FEATURE_STAGE_DAYS = (0, 8, 20)


def _feature_rows() -> list[list[object]]:
    """Вехи — текстом с миллисекундами, как в выгрузке; невыпущенная веха — пустая ячейка.

    Платформа — в названии, как в выгрузке: фича «all» — строка iOS и строка Android, Android позже и иногда на ступень
    отстаёт; каждая пятая раскатка идёт сразу с 10 тыс. на всех, без 100 тыс. Версии iOS нумеруются отдельно: 12.x → 6.x.
    """
    rows = []
    for index, (name, version, area, team, platform, start, stages, planned, not_planned) in enumerate(FEATURES):
        variants = [("iOS", 0, stages), ("Android", 3, stages - (index % 3 == 0 and stages > 1))] if platform == "all" \
            else [({"ios": "iOS", "android": "Android"}[platform], 0, stages)]
        for os, shift, reached in variants:
            launched = FEATURE_START + timedelta(days=start + shift)
            milestones = [f"{launched + timedelta(days=days)} 1{index % 10}:00:00.000" if stage < reached else None
                          for stage, days in enumerate(FEATURE_STAGE_DAYS)]
            if index % 5 == 0 and reached == 3:
                milestones[1] = None
            status = "active_all" if reached == 3 else "in_progress" if reached else "planned"
            release = re.sub(r"\b12\.", "6.", version, count=1) if os == "iOS" and version else version
            rows.append([f"{name} ({os})", release, *milestones, status, None, team, area,
                         f"Синтетическое описание: {name.lower()}", planned, "true" if not_planned else "false"])
    return rows


INCIDENTS = [
    ("АБМ", DIP_DAY, 0.12, "Сбой отправки платежей"),
    (None, date(2026, 4, 15), 5, "Недоступен вход"),
    ("НИБ", date(2026, 5, 27), 0.03, None),
]


# Доли низких оценок пропорциональны параметру s, поэтому среднее линейно по s:
# так срезу задаётся нужный VOC без подбора долей руками.
LOW_SHARES = [0.010, 0.008, 0.018, 0.090]
LOW_LOSS = sum(share * (5 - mark) for share, mark in zip(LOW_SHARES, [1, 2, 3, 4]))
MAX_SCALE = 7.0

DAY_WAVE = 0.06


def shape(target_voc: float) -> list[float]:
    """Веса оценок 1…5, дающие среднее `target_voc`."""
    scale = min(max((5 - target_voc) / LOW_LOSS, 0.0), MAX_SCALE)
    low = [share * scale for share in LOW_SHARES]
    return low + [1 - sum(low)]


def period_key(period: tuple[date, date]) -> str:
    return "current" if period == CURRENT_PERIOD else "previous"


def trend(channel: str, period: tuple[date, date], trigger: str) -> tuple[float, float]:
    """Смещение VOC и вес в объёме для триггера в этом периоде."""
    return TRIGGER_TREND.get(channel, {}).get(trigger, {}).get(period_key(period), (0.0, 1.0))


def day_target(target_voc: float, day: date) -> float:
    """VOC дня: волна вокруг среднего среза.

    Волна нужна, чтобы линия графика выходила за плановый коридор в обе
    стороны — иначе смену цвета на выходе из коридора не проверить.
    """
    return target_voc + DAY_WAVE * math.sin(2 * math.pi * (day.toordinal() % 9) / 9)


def slot_shift(operations: list[str], offsets: dict, day: date) -> float:
    """Смещение VOC строки: тренд её триггеров плюс просадка дня.

    Просадка ложится на триггеры пропорционально их весу, а не ровным слоем
    на весь день: иначе её не объяснить разрезом, а requirements 3.2 требует
    именно объяснения.
    """
    trend_shift = sum(offsets.get(trigger, 0.0) for trigger in operations) / len(operations)
    if day != DIP_DAY:
        return trend_shift
    return trend_shift - DIP_DEPTH * max(DIP_TRIGGERS.get(t, 0.0) for t in operations)


def solve_marks(slots: list[float], target_voc: float, rng) -> list[int]:
    """Оценки среза: по одной на слот, со средним, дающим `target_voc` при
    округлении до двух знаков (D-21).

    Сумма подгоняется точно: «примерно то же среднее» на карточке читается
    как ошибка расчёта, а не как свойство тестовых данных.
    """
    count = len(slots)
    required_sum = round(target_voc * count)
    if not count <= required_sum <= 5 * count:
        raise ValueError(f"VOC {target_voc} недостижим на {count} оценках")

    marks = [rng.choices(MARKS, weights=shape(target))[0] for target in slots]

    # Порядок обхода случайный: по порядку строк остаток смещал бы ранние дни.
    order = list(range(count))
    rng.shuffle(order)
    position = 0
    while sum(marks) != required_sum:
        step = 1 if sum(marks) < required_sum else -1
        for _ in range(count + 1):
            if position >= 6 * count:
                raise ValueError("не удалось подогнать сумму оценок")
            index = order[position % count]
            position += 1
            candidate = marks[index] + step
            if 1 <= candidate <= 5:
                marks[index] = candidate
                break

    actual = round(sum(marks) / count, 2)
    if actual != round(target_voc, 2):
        raise ValueError(f"среднее среза {actual} вместо {target_voc}")
    return marks


def day_weights(period: tuple[date, date]) -> list[tuple[date, float]]:
    """Оценки по дням: в выходные их заметно меньше, чем в будни."""
    start, end = period
    days = []
    day = start
    while day <= end:
        days.append((day, 0.25 if day.weekday() >= 5 else 1.0))
        day += timedelta(days=1)
    return days


def allocate_days(count: int, period: tuple[date, date]) -> list[date]:
    """Распределяет `count` оценок по дням методом наибольших остатков.

    Пока оценок больше, чем дней, заполнен каждый календарный день — дыры в
    графике за месяц выглядели бы дефектом расчёта. На срезах вроде `КИБ`
    оценок меньше, чем дней, и разреженность там неизбежна.
    """
    days = day_weights(period)
    if count < len(days):
        return [days[index * len(days) // count][0] for index in range(count)]

    total_weight = sum(weight for _, weight in days)
    exact = [(count - len(days)) * weight / total_weight for _, weight in days]
    counts = [1 + int(value) for value in exact]
    remainders = sorted(
        range(len(days)), key=lambda index: (-(exact[index] - int(exact[index])), index)
    )
    for index in remainders[: count - sum(counts)]:
        counts[index] += 1

    result: list[date] = []
    for (day, _), day_count in zip(days, counts):
        result.extend([day] * day_count)
    return result


def pick_operations(triggers, weights, collapsing, day, index, rng) -> list[str]:
    if day == DIP_DAY and index % 3 == 0:
        available = [t for t in DIP_TRIGGERS if t in triggers]
        return [rng.choices(available, weights=[DIP_TRIGGERS[t] for t in available])[0]]
    if index % 23 == 0:
        # Триггеры, сходящиеся в один продукт: оценка обязана посчитаться в
        # продукте один раз (§5.2).
        return list(collapsing)
    if index % 37 == 0:
        return rng.sample(triggers, 3)
    if index % 11 == 0:
        return rng.sample(triggers, 2)
    return [rng.choices(triggers, weights=weights)[0]]


def build_ratings(rng, blocks=BLOCKS, scenario_of=None) -> dict[str, list[list[object]]]:
    """Строки листов оценок; `scenario_of(канал, триггер)` — сценарий ДКО, без него у канала один общий."""
    scenario_of = scenario_of or (lambda channel, _trigger: SHARED_SCENARIOS[channel])
    sheets: dict[str, list[list[object]]] = {channel: [] for channel in DICTIONARIES}
    counters = {channel: 0 for channel in DICTIONARIES}

    for channel, period, segment, count, target_voc in blocks:
        triggers = [trigger for trigger, *_ in DICTIONARIES[channel]]
        offsets = {t: trend(channel, period, t)[0] for t in triggers}
        weights = [trend(channel, period, t)[1] for t in triggers]
        collapsing = COLLAPSING_PAIRS[channel]

        days = allocate_days(count, period)
        operations = [
            pick_operations(triggers, weights, collapsing, day, index, rng)
            for index, day in enumerate(days)
        ]
        shifts = [slot_shift(ops, offsets, day) for day, ops in zip(days, operations)]
        # Смещения триггеров центрируются: иначе средним среза уезжает весь
        # блок, и подгонка суммы съедает ровно ту структуру, которую задали.
        centre = target_voc - sum(shifts) / len(shifts)
        slots = [
            min(day_target(centre, day) + shift, 5.0)
            for day, shift in zip(days, shifts)
        ]
        marks = solve_marks(slots, target_voc, rng)

        for index, (day, ops, mark) in enumerate(zip(days, operations, marks)):
            counters[channel] += 1
            sheets[channel].append(
                [*_rating_row(channel, segment, day, mark, ops, index, counters[channel], rng), scenario_of(channel, ops[0])]
            )

    for channel in sheets:
        sheets[channel].sort(key=lambda row: (row[1], row[0]))
    return sheets


def build_ratings_21() -> dict[str, list[list[object]]]:
    """Листы «АБМ 2.1» и «НИБ 2.1». Свой rng: общий сдвинул бы оценки обычной выгрузки."""
    scenarios = {(channel, trigger): scenario for channel, entries in DICTIONARIES.items() for trigger, *_, scenario in entries}
    sheets = build_ratings(random.Random(SEED + 5), BLOCKS_21, lambda channel, trigger: scenarios[channel, trigger])
    return {channel + VOC21_SUFFIX: rows for channel, rows in sheets.items()}


# Обзвон оценок 1–3 (выдуманные формулировки в форме выгрузки): каждая третья — недозвон, изредка — отказ от ОС
NO_ANSWER = "Выявить причину снижения не удалось: клиент не ответил на звонок"
REFUSED = "Выяснить причину снижения не удалось — клиент отказался от обратной связи"
NO_REASON_EXPERTISE = (NO_ANSWER, REFUSED)


def _sample_expertise(mark, operations, index):
    """Экспертиза обзвона: у 1–3 чаще, чем раз в 17 оценок, — со «Статистикой обзвона» есть что показать."""
    if mark <= 3 and index % 3 == 0:
        return REFUSED if index % 97 == 0 else NO_ANSWER
    if (mark <= 3 and index % 5 == 0) or index % 17 == 0:
        return f"Экспертиза оператора: обращение отнесено к теме «{operations[0]}»."
    return None


def _rating_row(channel, segment, day, mark, operations, index, counter, rng):
    code = f"{CHANNEL_CODES[channel]}-{day:%Y%m}-{counter:06d}"

    # Разметка идёт за комментарием: без прямой речи размечать нечего, поэтому
    # такие оценки попадают в группу «Без разметки» (D-11).
    comment = None
    domain = None
    problem_type = None
    problem = None
    if mark <= 4 or index % 3 == 0:
        comment = LONG_COMMENT if index % 401 == 0 else rng.choice(COMMENTS[mark])
        domain = TRIGGER_DOMAIN[operations[0]]
        if mark <= 4 and index % 13 != 0:
            problem_type, problem = rng.choice(PROBLEMS[domain])

    expertise = _sample_expertise(mark, operations, index)
    # Недозвон без комментария — не обратная связь (J-134): у половины недозвонов текста нет, разметки тоже.
    # rng выше уже вызван, поэтому снятый комментарий остальную синтетику не сдвигает
    if expertise in NO_REASON_EXPERTISE and index % 2 == 0:
        comment = domain = problem_type = problem = None

    # Признаки выводятся из index, а не из rng: иначе сдвинулись бы оценки всего сэмпла.
    category_group = category = None
    if comment and mark <= 4 and index % 11 != 0:
        category_group, category = NEGATIVE_CATEGORIES[index % len(NEGATIVE_CATEGORIES)]
    device_os = app_version = None
    if channel == MOBILE_CHANNEL and index % 19 != 0:
        device_os = "and" if index % 5 < 3 else "ios"
        app_version = APP_VERSIONS[(index // 3) % len(APP_VERSIONS)]
    role = _sample_role(mark, index)
    comment, emotion = _sample_emotion(day, mark, comment, index)
    # Пины клиента (`J-349`) — явно фиктивные, с ведущими нулями; у части оценок пусто
    pins = [None, None] if index % 29 == 0 else [f"ТЕСТ-U-{index:07d}", f"ТЕСТ-X-{index:07d}"]

    return [
        code,
        # Время опроса — у цитат «Топ проблем»; выводится из index, как признаки, чтобы не сдвигать rng
        datetime.combine(day, time(8 + index % 12, index * 7 % 60)),
        day + timedelta(days=index % 3),
        channel,
        segment,
        ";".join(operations),
        mark,
        comment,
        expertise,
        domain,
        problem_type,
        problem,
        category_group,
        category,
        device_os,
        app_version,
        role,
        *emotion,
        *pins,
        *_screen_cells(channel, _sample_screen(operations[0], mark, index)),
    ]


# Текст отзыва в месяце с эмоциями — по тону разметки, чтобы лента не ставила «Почти всё устроило»
# в зону накала 3. Накал 0 — сухая констатация, 1 — мягкая претензия, 2–3 — пулы низких оценок.
TONE_COMMENTS = {
    0: [
        "Выписка за прошлый месяц пришла на день позже обычного.",
        "Статус платежа обновился только после перезахода.",
        "Уведомление о списании комиссии пришло без суммы.",
    ],
    1: [
        "Хорошо, но выгрузку приходится перепроверять руками.",
        "В целом удобно, только поиск по контрагентам каждый раз сбрасывается.",
        "Пользоваться можно, удобства не хватает.",
        "Всё работает, но подтверждение по СМС приходит не с первого раза.",
    ],
    2: COMMENTS[2],
    3: COMMENTS[1],
}
WISH_COMMENTS = [
    "Добавьте, пожалуйста, шаблоны для повторяющихся платежей.",
    "Было бы удобно видеть статус платежа прямо в списке.",
    "Хочется выгрузку выписки сразу в формате 1С.",
]
# Доля негатива по оценке и накалы, из которых он выбирается: у низких оценок накал выше,
# у 4–5★ негатив редкий и скрытый; накал 0 есть везде, чтобы зона 0 была видна.
NEGATIVE_BY_MARK = {
    1: (88, (3, 3, 3, 2, 2, 1, 0)),
    2: (80, (3, 3, 2, 2, 2, 1, 0)),
    3: (50, (2, 1, 1, 1, 0)),
    4: (10, (1, 1, 0)),
    5: (4, (1, 0)),
}


def _sample_emotion(day, mark, comment, index):
    """Выдуманная разметка эмоции и подобранный под неё текст: за последний месяц, часть пустых; у оценок
    без комментария — «Нет»/0, которые импорт обязан превратить в «нет данных». Доли — из index, не rng."""
    if (day.year, day.month) != EMOTION_MONTH or index % 9 == 0:
        return comment, [None] * len(EMOTION_FIELDS)
    if not comment:
        return comment, ["Нет", 0, 0, 0, 0, 0, None] if index % 5 == 0 else [None] * len(EMOTION_FIELDS)
    pick = lambda pool: pool[index // 7 % len(pool)]
    negative_share, intensities = NEGATIVE_BY_MARK[mark]
    share = index * 37 % 100
    if share >= negative_share:
        rest = (share - negative_share) / (100 - negative_share)
        if mark >= 4 and rest < 0.55:
            emotion, comment = "Удовлетворение", pick(COMMENTS[5])
        elif mark >= 3 and rest < 0.85:
            emotion = "Нет"
        else:
            emotion, comment = "Пожелание", pick(WISH_COMMENTS)
        return comment, [emotion, 0, 0, 0, 0, 0, None]
    intensity = intensities[index * 53 % 100 % len(intensities)]
    if comment != LONG_COMMENT:
        comment = pick(TONE_COMMENTS[intensity])
    words = comment.split()
    quote = " ".join(words[: 3 + index % 4]) if len(words) >= 3 else None
    return comment, [SAMPLE_EMOTIONS[index % len(SAMPLE_EMOTIONS)], intensity,
                     int(intensity >= 2 and index % 4 == 0), int(index % 6 == 0),
                     int(intensity >= 2 and index % 10 == 0), int(index % 15 == 0), quote]


def build_firings() -> list[list[object]]:
    """Счётчик срабатываний за каждый день обоих периодов. Свой rng: общий сдвинул бы оценки всего сэмпла."""
    rng = random.Random(SEED + 1)
    rows = []
    for day, weekday_share in day_weights(PREVIOUS_PERIOD) + day_weights(CURRENT_PERIOD):
        for channel, entries in DICTIONARIES.items():
            for role, (role_share, frequent) in ROLE_FIRINGS.items():
                for trigger, *_ in entries:
                    expected = (FIRINGS_PER_DAY[trigger] * CHANNEL_FIRINGS[channel] * role_share
                                * frequent.get(trigger, 1.0) * weekday_share)
                    rows.append([channel, day, role, trigger, round(expected * rng.uniform(0.85, 1.15))])
    return rows


def write_workbook(path: Path, ratings: dict[str, list[list[object]]]) -> None:
    from openpyxl import Workbook
    from openpyxl.styles import Font

    workbook = Workbook()
    workbook.remove(workbook.active)
    header_font = Font(bold=True)

    def add_sheet(title: str, columns: list[str], rows) -> None:
        sheet = workbook.create_sheet(title)
        sheet.append(columns)
        for cell in sheet[1]:
            cell.font = header_font
        sheet.freeze_panes = "A2"
        for row in rows:
            sheet.append(row)

    for channel, rows in ratings.items():
        add_sheet(channel, [*RATING_COLUMNS, ROLE_COLUMN, *EMOTION_FIELDS, *PIN_FIELDS, SCREEN_COLUMN, PAGE_COLUMN, SCENARIO_COLUMN], rows)
    for channel, entries in DICTIONARIES.items():
        add_sheet(DICTIONARY_SHEET_PREFIX + channel, [*DICTIONARY_COLUMNS, DICTIONARY_SCENARIO_COLUMNS[0]], entries)
    add_sheet(
        PLAN_SHEET,
        [*PLAN_COLUMNS, PLAN_VERSION_COLUMN],
        [
            [channel, segment, period[0], period[1], minimum, maximum, version]
            for version, rows in ((None, PLAN), ("2.1", PLAN_21))
            for channel, segment, period, minimum, maximum in rows
        ],
    )
    add_sheet(LABELS_SHEET, LABELS_COLUMNS, LABELS)
    add_sheet(INSIGHTS_SHEET, INSIGHT_COLUMNS, AGENT_INSIGHTS)
    add_sheet(ROLLOUTS_SHEET, ROLLOUT_COLUMNS, ROLLOUTS)
    add_sheet(INCIDENTS_SHEET, INCIDENT_COLUMNS, INCIDENTS)
    add_sheet(FEATURES_SHEET, FEATURE_COLUMNS + FEATURE_OPTIONAL_COLUMNS, _feature_rows())
    add_sheet(FIRINGS_SHEET, list(FIRING_REQUIRED.values()), build_firings())

    for sheet in workbook.worksheets:
        for column, width in zip("ABCDEFGHIJKL", (22, 13, 13, 14, 20, 46, 12, 60, 60, 16, 16, 46)):
            sheet.column_dimensions[column].width = width

    workbook.properties.created = workbook.properties.modified = EXTRACT_TIMESTAMP
    workbook.properties.creator = workbook.properties.lastModifiedBy = "tools/make_sample_data.py"
    path.parent.mkdir(parents=True, exist_ok=True)
    workbook.save(path)
    _freeze_archive(path)


def _freeze_archive(path: Path) -> None:
    """Убирает из файла время прогона: openpyxl ставит текущее время в записи
    zip и в `dcterms:modified`, поэтому без этого два прогона дают разные
    байты и xlsx шумит в git при каждой перегенерации."""
    source = zipfile.ZipFile(path)
    entries = [(info, source.read(info.filename)) for info in source.infolist()]
    source.close()

    stamp = EXTRACT_TIMESTAMP.strftime("%Y-%m-%dT%H:%M:%SZ").encode()
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as target:
        for info, payload in entries:
            if info.filename == "docProps/core.xml":
                payload = re.sub(
                    rb"(<dcterms:modified[^>]*>)[^<]*(</dcterms:modified>)",
                    rb"\g<1>" + stamp + rb"\g<2>",
                    payload,
                )
            frozen = zipfile.ZipInfo(info.filename, date_time=(1980, 1, 1, 0, 0, 0))
            frozen.compress_type = zipfile.ZIP_DEFLATED
            frozen.external_attr = info.external_attr
            target.writestr(frozen, payload)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, default=DEFAULT_OUTPUT)
    arguments = parser.parse_args()

    rng = random.Random(SEED)
    ratings = {**build_ratings(rng), **build_ratings_21()}
    write_workbook(arguments.out, ratings)

    total = sum(len(rows) for rows in ratings.values())
    print(f"{arguments.out}: {total} оценок, {arguments.out.stat().st_size / 1024:.0f} КБ")
    for channel, rows in ratings.items():
        print(f"  {channel}: {len(rows)}")


if __name__ == "__main__":
    main()
