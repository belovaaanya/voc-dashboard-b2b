"""Тексты окна загрузки для продакта: что случилось и что сделать, без кодов и названий колонок выгрузки.

Схема и проверки пишут диагностику для разработчика, и в ней бывают значения ячеек. Здесь из неё
берутся только имя файла и номера строк: значения в окно не попадают.
"""

from __future__ import annotations

import re

MAX_ROWS = 3
# Меньше колонок не хватает — их можно назвать; больше — файл, скорее всего, не тот.
MAX_NAMED_COLUMNS = 3
COLUMN = re.compile(r"'([^']+)'")
LOCATED = re.compile(r"^([^:]+):(\d+): (.*)$", re.S)
SHEET = re.compile(r"лист «([^»]+)»")

UNKNOWN = "Данные в файле не прошли проверку. Выгрузите файл заново; если не поможет, напишите через «Оставить обратную связь»."
READ_ENCODING = "Не удалось прочитать файл. Откройте его в Excel, сохраните как «CSV UTF-8» и загрузите снова."
READ_TABLE = "Файл не читается как таблица. Откройте его в Excel, сохраните как CSV и загрузите снова."
NOT_CSV = "Можно загружать только файлы .csv."
SAME_SHEET = "Два выбранных файла относятся к одному листу. Оставьте один или переименуйте второй."

DATE = "нет даты или она не читается. Запишите дату как 31.10.2026."

# Формулировка проверки → совет. Порядок важен: первое совпадение; {channels} — каналы из оценок.
ADVICE = (
    # Аудитория и опрос — свои формулировки раньше общих: канал здесь не бывает «для всех каналов»
    (r"канал аудитории", "нужен канал из оценок: {channels}."),
    (r"сегмент аудитории", "сегмент должен быть ММБ, СБ, КИБ или пустым — тогда это весь канал."),
    (r"нечитаемый месяц аудитории", "месяц не читается. Запишите его как 2026-10 или датой первого дня: 01.10.2026."),
    (r"счётчик аудитории", "в колонках «mau», «получили опрос» и «сработал триггер» нужно целое число не меньше нуля или пустая ячейка."),
    (r"пустая строка аудитории", "заполните хотя бы «mau» или «получили опрос»."),
    (r"повтор строки аудитории", "такая строка уже есть выше: канал, сегмент и месяц повторяются. Оставьте одну."),
    (r"VOC_CCODE", "нет кода оценки. Выгрузите файл заново."),
    (r"APPEAL_DATE", "нет даты оценки или она не читается. Выгрузите файл заново."),
    (r"CHANNEL_NAME", "не указан канал. Выгрузите файл заново."),
    (r"OPERATION_NAME", "не указана операция. Выгрузите файл заново."),
    (r"MARK1_VALUE", "оценка должна быть целым числом от 1 до 5 или пустой."),
    (r"не встречается в оценках", "такого канала нет в оценках. Укажите {channels} или оставьте ячейку пустой — тогда событие будет для всех каналов."),
    (r"users =", "в колонке «пользователей» нужно целое число больше нуля или пустая ячейка."),
    (r"incident-invalid-effect", "в колонке эффекта нужна доля от 0 до 1 или проценты до 100."),
    (r"incident-invalid-date|нечитаемая дата", DATE),
    (r"incident-invalid-interval", "нужны и дата начала, и дата конца."),
    (r"incident-end-before-start", "дата конца раньше даты начала."),
    (r"incident-date-mismatch", "дата аварии не совпадает с датой начала."),
    (r"нечитаемый период|кончается раньше", "проверьте даты периода: начало и конец должны быть заполнены, конец не раньше начала."),
    (r"min/max не число", "границы плана должны быть числами."),
    (r"больше max", "нижняя граница плана больше верхней."),
    (r"пустое измерение или код", "заполните тип и код подписи."),
    (r"уже задана", "эта подпись уже есть выше. Оставьте одну."),
    (r"ответ на эту аномалию", "такой ответ уже есть выше. Оставьте один."),
)
GENERAL = {
    "ccode-unique": "Один код оценки встречается в файлах с разными данными. Выгрузите файлы заново.",
    "distribution": "Есть оценки вне шкалы от 1 до 5. Выгрузите файл заново.",
}


def _listed(names: list[str]) -> str:
    return ", ".join(names)


def schema_message(text: str) -> str:
    """Первая строка ошибки разбора — обычной фразой. Незнакомая ошибка не пересказывается наугад."""
    file = next(iter(SHEET.findall(text)), None)
    columns = COLUMN.findall(text)
    if "нет обязательных колонок" in text:
        if len(columns) <= MAX_NAMED_COLUMNS:
            return f"В файле «{file}» не хватает колонок: {_listed(columns)}. Добавьте их и загрузите файл снова."
        return f"Файл «{file}» не похож на лист оценок: в нём нет нужных колонок. Проверьте, что выгрузили нужный лист и правильно назвали файл."
    if "повтор колонки" in text:
        return f"В файле «{file}» колонка «{columns[-1]}» встречается дважды. Оставьте одну и загрузите файл снова."
    if "нужны колонки channelname" in text:
        return f"В файле «{file}» другие названия колонок. В первой строке должны быть: channelname или channel, product, operation."
    if "нужны колонки" in text:
        return f"В файле «{file}» другие названия колонок. В первой строке должны быть: {_listed(columns)}."
    if "неизвестное измерение" in text:
        row = re.search(r"строка (\d+)", text)
        return f"Файл «labels», строка {row.group(1)}: непонятный тип в первой колонке. Выгрузите файл заново."
    if "нет ни одного листа оценок" in text:
        return "Нет файлов с оценками. Загрузите их вместе с остальными, например АБМ.csv и НИБ.csv."
    if "no-filled-ratings" in text or "нет заполненных оценок" in text:
        return "В файлах нет ни одной заполненной оценки. Проверьте, что выгрузка не пустая."
    if "duplicate-fact-conflict" in text:
        return "Один код оценки встречается с разной датой, каналом, оценкой или операцией. Выгрузите файлы заново."
    if "event-missing-column" in text:
        return "В файле «incidents» не хватает колонок. Нужны канал, дата начала, дата конца, эффект и описание."
    if "event-conflicting-date-columns" in text:
        return "В файле «incidents» есть и «дата», и «дата начала». Оставьте что-то одно."
    if "event-duplicate-column" in text:
        file = "incidents" if text.startswith("incidents") else "rollouts"
        return f"В файле «{file}» одна колонка встречается дважды. Оставьте одну и загрузите файл снова."
    if "нельзя сконвертировать" in text:
        return "Часть строк не удалось прочитать. Выгрузите файлы заново."
    return UNKNOWN


def _rows(rows: list[str]) -> str:
    unique = list(dict.fromkeys(rows))
    if len(unique) == 1:
        return f"строка {unique[0]}"
    shown = ", ".join(unique[:MAX_ROWS])
    rest = len(unique) - MAX_ROWS
    return f"строки {shown} и ещё {rest}" if rest > 0 else f"строки {shown}"


def _advice(problem: str, channels: str) -> str:
    for pattern, advice in ADVICE:
        if re.search(pattern, problem):
            return advice.format(channels=channels)
    return "проверьте заполнение строки."


def check_messages(code: str, problems: list[str], channels: list[str]) -> list[str]:
    """По фразе на файл и причину: строк с одной причиной бывают тысячи."""
    named = " или ".join(channels) or "канал из оценок"
    grouped: dict[tuple[str, str], list[str]] = {}
    messages = []
    for problem in problems:
        located = LOCATED.match(problem)
        if located:
            grouped.setdefault((located.group(1), _advice(located.group(3), named)), []).append(located.group(2))
            continue
        channel = re.match(r"канал «([^»]+)»: нет листа", problem)
        sheet = re.match(r"лист «([^»]+)»: CHANNEL_NAME", problem)
        if channel:
            messages.append(f"Для канала {channel.group(1)} нет справочника. Загрузите «Справочник {channel.group(1)}.csv» или общий «Справочник.csv».")
        elif sheet:
            messages.append(f"В файле «{sheet.group(1)}» указан другой канал. Имя файла должно совпадать с каналом: например, АБМ.csv для оценок АБМ.")
        else:
            messages.append(GENERAL.get(code, UNKNOWN))
    messages.extend(f"Файл «{file}», {_rows(rows)}: {advice}" for (file, advice), rows in grouped.items())
    return list(dict.fromkeys(messages))
