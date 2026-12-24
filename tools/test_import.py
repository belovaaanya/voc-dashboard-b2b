"""Регрессии импорта исходной и дополненной выгрузки VOC."""

import json
import subprocess
import sys
import tempfile
import unittest
from dataclasses import replace
from datetime import date, datetime
from pathlib import Path

from openpyxl import Workbook, load_workbook

import check_data as cd
import voc_schema as vs
import xlsx_to_json as converter


HEADERS = [
    "channelname", "vocid", "appealtime", "answertime1", "customersegment",
    "operation", "mark1", "result_client_comment", "result_oslk_expertise_name",
    "domain", "problem_type", "suggested_replacement", "categorygroup_main_name",
    "categoryname_main_name", "device_os", "device_application_version", "role_name_10",
]
VALUES = [
    "ЮЛ: Мобильное приложение (АБМ)", "VOC-1", "01.08.2026  00:13:02",
    "02.09.2026 10:00:00", "СБ", "Платёж; Выписка; Платёж", 5,
    "Комментарий клиента", "Экспертиза УИУКО", "Платежи", "Ошибка",
    "Не проходит платёж", "Группа", "Категория", "Android", "12.3.0", "ACCOUNTANT",
]


class ImportTest(unittest.TestCase):
    def setUp(self):
        self.workspace = tempfile.TemporaryDirectory(prefix="voc-import-")
        self.addCleanup(self.workspace.cleanup)
        self.source = Path(self.workspace.name) / "synthetic.xlsx"

    def workbook(self, headers=HEADERS, values=VALUES, channel="АБМ", extra_rows=()):
        workbook = Workbook()
        sheet = workbook.active
        sheet.title = channel
        sheet.append(headers)
        sheet.append(values)
        for row in extra_rows:
            sheet.append(row)
        dictionary = workbook.create_sheet("Справочник " + channel)
        dictionary.append(vs.DICTIONARY_COLUMNS)
        dictionary.append(["Платёж", "КП", "Платежи"])
        dictionary.append(["Выписка", "КП", "Выписки"])
        workbook.save(self.source)
        workbook.close()
        return vs.load(self.source)

    def test_new_headers_in_any_order_preserve_meaning(self):
        extract = self.workbook(list(reversed(HEADERS)), list(reversed(VALUES)))
        rating = extract.ratings[0]
        self.assertEqual(rating.voc_ccode, "VOC-1")
        self.assertEqual(rating.appeal_date, date(2026, 8, 1))
        self.assertEqual(rating.channel, "АБМ")
        self.assertEqual(rating.segment, "СБ")
        self.assertEqual(rating.operations, ["Платёж", "Выписка"])
        self.assertEqual(rating.mark, 5)
        self.assertEqual(rating.client_comment, "Комментарий клиента")
        self.assertEqual(rating.oslk_expertise_name, "Экспертиза УИУКО")
        self.assertEqual(rating.problem, "Не проходит платёж")
        for code, check in cd.EXTRACT_CHECKS:
            self.assertEqual(check(extract), [], code)
        fact = converter.build_ratings(extract)[0]
        self.assertEqual(fact["role"], "Бухгалтер")
        self.assertEqual((fact["device_os"], fact["category"]), ("and", "Категория"))
        self.assertEqual(fact["app_version"], "12.3.0")
        detail = converter.build_verbatim(extract)["items"]["VOC-1"]
        self.assertEqual(detail["device_os"], "and")
        self.assertEqual(detail["app_version"], "12.3.0")
        self.assertEqual(detail["category_group"], "Группа")
        self.assertEqual(detail["category"], "Категория")
        self.assertNotIn("answer_date", fact)

    def test_device_os_ignores_case(self):
        for raw, expected in (("And", "and"), ("AND", "and"), ("android", "and"), ("IOS", "ios"), ("Win", "Win"), (None, None)):
            with self.subTest(raw=raw):
                self.assertEqual(vs.as_device_os(raw), expected)

    def test_legacy_headers_can_be_reordered_and_mixed(self):
        values = [VALUES[1], date(2026, 8, 1), None, "АБМ", "СБ", VALUES[5], 4,
                  VALUES[7], VALUES[8], VALUES[9], VALUES[10], VALUES[11]]
        headers = list(vs.CORE_RATING_COLUMNS)
        headers[0] = "vocid"
        headers[3] = "channelname"
        extract = self.workbook(list(reversed(headers)), list(reversed(values)))
        self.assertEqual(extract.ratings[0].mark, 4)
        self.assertEqual(extract.ratings[0].segment, "СБ")

    def test_internet_bank_channel(self):
        values = list(VALUES)
        values[0] = "ЮЛ: Интернет-банк"
        extract = self.workbook(values=values, channel="НИБ")
        self.assertEqual(extract.ratings[0].channel, "НИБ")
        self.assertEqual(cd.check_channel_sheets(extract), [])

    def test_channel_alias_ignores_case(self):
        """J-126: выгрузка пишет «ЮЛ: Интернет-Банк» с прописной — канал тот же."""
        for raw in ("ЮЛ: Интернет-Банк", "ЮЛ: интернет-банк", "ЮЛ: Интернет-банк"):
            with self.subTest(raw=raw):
                self.assertEqual(vs.as_channel(raw), "НИБ")
        self.assertEqual(vs.as_channel("Другой канал"), "Другой канал", "незнакомый канал — как есть")

    def test_role_aliases(self):
        for raw, expected in [("БУХГАЛТЕР", "Бухгалтер"), ("ACCOUNTANT", "Бухгалтер"),
                              ("LPR", "ЛПР"), ("лпр", "ЛПР"), ("ALFA_BOSS", "Альфа-Босс"), ("ALFA_STANDARD", "Фин.эксперт"),
                              ("ФИН.ЭКСПЕРТ", "Фин.эксперт"), ("Фин.эксперт", "Фин.эксперт"),
                              ("ENTREPRENEUR", "Предприниматель"), (None, None)]:
            with self.subTest(raw=raw):
                values = list(VALUES)
                values[-1] = raw
                self.assertEqual(converter.build_ratings(self.workbook(values=values))[0]["role"], expected)

    def test_legacy_names_for_optional_columns(self):
        headers = list(HEADERS)
        headers[-2:] = ["app_os_version", "role_name"]
        extract = self.workbook(headers=headers)
        fact = converter.build_ratings(extract)[0]
        self.assertEqual(converter.build_verbatim(extract)["items"]["VOC-1"]["app_version"], "12.3.0")
        self.assertEqual(fact["app_version"], "12.3.0")
        self.assertEqual(fact["role"], "Бухгалтер")

    def test_unknown_legacy_role_is_preserved(self):
        values = list(VALUES)
        values[-1] = "UNKNOWN"
        self.assertEqual(converter.build_ratings(self.workbook(values=values))[0]["role"], "UNKNOWN")

    def problem_types(self, *written):
        """Типы фактов: по одной оценке на каждое написание."""
        type_at, code_at = HEADERS.index("problem_type"), HEADERS.index("vocid")
        rows = []
        for number, value in enumerate(written, start=1):
            row = list(VALUES)
            row[type_at], row[code_at] = value, f"VOC-{number}"
            rows.append(row)
        return [fact["problem_type"] for fact in converter.build_ratings(self.workbook(values=rows[0], extra_rows=rows[1:]))]

    def test_problem_type_typos_join_the_listed_type(self):
        self.assertEqual(
            self.problem_types("без категории", "без категория", " Без  категория ", "навязчивость / избыточность",
                               "навязчивость / избытивность", "навязчивость / избычивность"),
            ["без категории"] * 3 + ["навязчивость / избыточность"] * 3)

    def test_similar_and_unknown_problem_types_stay_separate(self):
        """Похожие типы не склеиваются, неизвестное значение остаётся видимым как написано."""
        written = ["недостаток информации", "недостаток функционала", "качество сервиса", "плохое обслуживание",
                   "UI", "UX / навигация", "Новый тип разметки", "без категорий"]
        self.assertEqual(self.problem_types(*written), written)

    def test_problem_type_typo_is_not_a_second_label_of_one_rating(self):
        type_at = HEADERS.index("problem_type")
        rows = [list(VALUES), list(VALUES)]
        rows[0][type_at], rows[1][type_at] = "без категория", "без категории"
        facts = converter.build_ratings(vs.prepare_import(self.workbook(values=rows[0], extra_rows=rows[1:]), local=False))
        self.assertEqual([fact["problem_type"] for fact in facts], ["без категории"])
        self.assertNotIn("annotations", facts[0])

    def test_cross_group_is_optional_and_not_applicable_is_empty(self):
        """J-151: categorygroup_cross_name — необязательная колонка; «Не применимо» — пусто."""
        fact = converter.build_ratings(self.workbook())[0]
        self.assertNotIn("category_cross", fact, "без колонки поля нет")
        for written, expected in [("Сбои / тех. проблемы", "Сбои / тех. проблемы"), ("  Не  применимо ", None), (None, None)]:
            with self.subTest(written=written):
                extract = self.workbook(HEADERS + ["categorygroup_cross_name"], VALUES + [written])
                self.assertEqual(extract.ratings[0].category_cross, expected)
                fact = converter.build_ratings(extract)[0]
                self.assertEqual(fact.get("category_cross"), expected)

    def test_feedback_flag_uses_text_presence_and_excludes_unresolved_expertise(self):
        cases = [
            (None, None, False),
            ("  \t", " \n", False),
            ("Синтетический комментарий", None, True),
            (None, "Синтетическая экспертиза", True),
            (None, "Выявить причину снижения не удалось", False),
            (None, "  ВЫЯВИТЬ\nпричину\tснижения  не\u00a0удалось!!!  ", False),
            (None, "Итог: выявить причину снижения не удалось. Дополнительная проверка завершена.", False),
            ("  ", "выявить причину снижения не удалось…", False),
            ("Комментарий есть", "выявить причину снижения не удалось.", True),
            (None, "Выявить причину снижения удалось", True),
            # J-134: в выгрузке недозвон пишут через «выяснить»
            (None, "Выяснить причину снижения не удалось, клиент не отвечает на звонки", False),
            ("", "Выяснить причину снижения не удалось, клиент отказался от ОС", False),
            ("Комментарий есть", "Выяснить причину снижения не удалось, клиент не отвечает на звонки", True),
            (None, "Выяснить причину снижения удалось", True),
        ]
        for comment, expertise, expected in cases:
            with self.subTest(comment=comment, expertise=expertise):
                values = list(VALUES)
                values[HEADERS.index("result_client_comment")] = comment
                values[HEADERS.index("result_oslk_expertise_name")] = expertise
                extract = self.workbook(values=values)
                self.assertIs(extract.ratings[0].has_feedback, expected)
                fact = converter.build_ratings(extract)[0]
                self.assertIs(fact["has_feedback"], expected)
                self.assertNotIn("client_comment", fact)
                self.assertNotIn("oslk_expertise_name", fact)

    def test_feedback_flag_in_legacy_headers_and_mark_three(self):
        values = [VALUES[1], date(2026, 8, 1), None, "АБМ", "СБ", VALUES[5], 3,
                  None, "Экспертиза синтетической причины", None, None, None]
        fact = converter.build_ratings(self.workbook(vs.CORE_RATING_COLUMNS, values))[0]
        self.assertEqual(fact["mark"], 3)
        self.assertIs(fact["has_feedback"], True)

    def test_all_unanswered_export_has_clear_error(self):
        values = list(VALUES)
        values[6] = None
        extract = self.workbook(values=values)
        with self.assertRaisesRegex(converter.ConversionError, "нет заполненных оценок"):
            converter.reject_unrepresentable(extract)

    def test_insights_sheet_survives_header_normalization(self):
        self.workbook()
        workbook = load_workbook(self.source)
        sheet = workbook.create_sheet(vs.INSIGHTS_SHEET)
        sheet.append(vs.INSIGHT_COLUMNS)
        sheet.append([date(2026, 8, 1), "АБМ", "voc", "channel", "АБМ", 5,
                      "Синтетический комментарий инсайта", "high"])
        workbook.save(self.source)
        workbook.close()
        extract = vs.load(self.source)
        insights = converter.build_reference(extract, set())["insights"]
        self.assertEqual(len(insights), 1)
        self.assertEqual(insights[0]["date"], "2026-08-01")
        self.assertEqual(insights[0]["comment"], "Синтетический комментарий инсайта")

    def test_empty_os_and_category_are_null_in_fact(self):
        values = list(VALUES)
        values[HEADERS.index("device_os")] = None
        values[HEADERS.index("categoryname_main_name")] = "  "
        fact = converter.build_ratings(self.workbook(values=values))[0]
        self.assertEqual((fact["device_os"], fact["category"]), (None, None))
        legacy = self.workbook(vs.CORE_RATING_COLUMNS, [VALUES[1], date(2026, 8, 1), None, "АБМ", "СБ",
                                                         VALUES[5], 4, None, None, None, None, None])
        fact = converter.build_ratings(legacy)[0]
        self.assertEqual((fact["device_os"], fact["category"]), (None, None))

    def add_event_sheets(self, rollouts=(), incidents=()):
        workbook = load_workbook(self.source)
        for title, columns, rows in ((vs.ROLLOUTS_SHEET, vs.ROLLOUT_COLUMNS, rollouts),
                                     (vs.INCIDENTS_SHEET, vs.INCIDENT_COLUMNS, incidents)):
            sheet = workbook.create_sheet(title)
            sheet.append(columns)
            for row in rows:
                sheet.append(row)
        workbook.save(self.source)
        workbook.close()
        return vs.load(self.source)

    def test_rollout_and_incident_sheets_are_normalized(self):
        self.workbook()
        extract = self.add_event_sheets(
            rollouts=[["ЮЛ: Мобильное приложение (АБМ)", "01.08.2026", 10000, "Синтетическая фича"],
                      [None, date(2026, 8, 2), 500.0, None]],
            incidents=[["АБМ", "2026-08-01", 12, "Синтетическая авария"], [None, "01.08.2026 10:00:00", 0.3, None]],
        )
        self.assertEqual(cd.check_rollout_rows(extract), [])
        self.assertEqual(cd.check_incident_rows(extract), [])
        converter.reject_unrepresentable(extract)
        reference = converter.build_reference(extract, set())
        self.assertEqual(reference["rollouts"], [
            {"channel": "АБМ", "date": "2026-08-01", "users": 10000, "feature": "Синтетическая фича"},
            {"channel": None, "date": "2026-08-02", "users": 500, "feature": None},
        ])
        self.assertEqual(reference["incidents"], [
            {"channel": "АБМ", "date": "2026-08-01", "effect": 0.12, "description": "Синтетическая авария"},
            {"channel": None, "date": "2026-08-01", "effect": 0.3, "description": None},
        ])

    def test_rollout_users_can_be_unknown_but_not_invalid(self):
        self.workbook()
        extract = self.add_event_sheets(rollouts=[["АБМ", "2026-08-01", None, None]])
        self.assertEqual(cd.check_rollout_rows(extract), [])
        converter.reject_unrepresentable(extract)
        self.assertIsNone(converter.build_reference(extract, set())["rollouts"][0]["users"])
        for bad in (0, -1, "10k", 2.5, True):
            invalid = replace(extract, rollouts=[replace(extract.rollouts[0], users=bad)])
            self.assertTrue(cd.check_rollout_rows(invalid))
            with self.assertRaises(converter.ConversionError):
                converter.reject_unrepresentable(invalid)

    def test_negative_incident_effect_stays_negative_in_every_profile(self):
        self.workbook()
        self.add_event_sheets(incidents=[["Внешний", "2026-08-01", -0.5, "PRIVATE"],
                                        ["АБМ", "2026-08-01", 0.5, None]])
        for profile in ([], ["--local"]):
            with self.subTest(profile=profile):
                out = Path(self.workspace.name) / f"site{len(profile)}"
                command = [sys.executable, str(Path(converter.__file__)), "--source", str(self.source), "--out", str(out), *profile]
                built = subprocess.run(command, capture_output=True, text=True)
                self.assertEqual(built.returncode, 0, built.stderr)
                self.assertNotIn("PRIVATE", built.stdout + built.stderr)
                manifest = json.loads((out / "manifest.json").read_text())
                ref = next(f["name"] for f in manifest["files"] if f["role"] == "reference")
                incidents = json.loads((out / ref).read_text())["incidents"]
                # Отрицательный эффект — ошибка источника: сохраняется, экран пишет «доля некорректна в источнике»
                self.assertCountEqual([incident["effect"] for incident in incidents], [-0.5, 0.5])

    def test_negative_incident_effect_is_a_warning_not_an_error(self):
        self.workbook()
        extract = self.add_event_sheets(incidents=[["АБМ", "2026-08-01", -0.5, None]])
        self.assertEqual(cd.check_incident_rows(extract), [], "отрицательный эффект строку не роняет")
        self.assertIn("import-incident-invalid-effect", cd.import_warnings(extract))
        positive = replace(extract, incidents=[replace(extract.incidents[0], effect=0.5)])
        self.assertNotIn("import-incident-invalid-effect", cd.import_warnings(positive), "positive control")
        broken = replace(extract, incidents=[replace(extract.incidents[0], effect=-150)])
        self.assertTrue(cd.check_incident_rows(broken), "меньше −100 — невалиден, как больше 100")

    def test_event_sheets_are_optional(self):
        reference = converter.build_reference(self.workbook(), set())
        self.assertEqual((reference["rollouts"], reference["incidents"]), ([], []))

    EMOTION_HEADERS = ["emotion", "Emotion_Intensity", "churn_threat", "repeat_issue", "money_at_risk", "sarcasm", "emotion_quote"]

    def emotion_extract(self, *rows):
        """Строки: (код, комментарий, значения EMOTION_HEADERS)."""
        base = dict(zip(HEADERS, VALUES))
        extra = []
        for code, comment, emotion in rows[1:]:
            values = dict(base, vocid=code, result_client_comment=comment)
            extra.append([values[name] for name in HEADERS] + list(emotion))
        code, comment, emotion = rows[0]
        first = dict(base, vocid=code, result_client_comment=comment)
        return self.workbook(HEADERS + self.EMOTION_HEADERS, [first[name] for name in HEADERS] + list(emotion), extra_rows=extra)

    def test_emotion_columns_are_read_and_normalized(self):
        """J-347: эмоция, накал 0–3, флаги да/нет и 1/0, цитата; цитата — в lazy verbatim, остальное — в строке среза."""
        extract = self.emotion_extract(
            ("VOC-1", "Всё сломалось опять, третий раз", ["злость", "3", "да", 1, "нет", 0, "сломалось опять третий раз"]),
            ("VOC-2", "Спасибо", ["Нет", 0, 0, 0, 0, 0, None]),
            ("VOC-3", "Обычный отзыв", [None] * 7),
        )
        rows = {fact["voc_ccode"]: fact for fact in converter.build_ratings(extract)}
        self.assertEqual({key: rows["VOC-1"].get(key) for key in ("emotion", "emotion_intensity", "churn_threat", "repeat_issue", "money_at_risk", "sarcasm")},
                         {"emotion": "Злость", "emotion_intensity": 3, "churn_threat": True, "repeat_issue": True, "money_at_risk": False, "sarcasm": False})
        self.assertNotIn("emotion_quote", rows["VOC-1"], "цитата — текст клиента, в строке среза её нет")
        self.assertEqual((rows["VOC-2"]["emotion"], rows["VOC-2"]["emotion_intensity"]), ("Нет", 0), "«Нет» и 0 у оценки с комментарием — данные")
        self.assertFalse(any(key in rows["VOC-3"] for key in self.EMOTION_HEADERS), "пусто — нет данных, ключа нет")
        verbatim = converter.build_verbatim(extract)["items"]
        self.assertEqual(verbatim["VOC-1"]["emotion_quote"], "сломалось опять третий раз")
        self.assertNotIn("import-emotion-invalid", cd.import_warnings(extract))

    def test_emotion_without_comment_is_no_data(self):
        """«Нет»/0 у оценки без комментария — не накал 0, а нет данных: иначе доля накала уходит в ноль."""
        extract = self.emotion_extract(("VOC-1", None, ["Нет", 0, 0, 0, 0, 0, None]), ("VOC-2", "Есть текст", ["Нет", 0, 0, 0, 0, 0, None]))
        rows = {fact["voc_ccode"]: fact for fact in converter.build_ratings(extract)}
        self.assertNotIn("emotion", rows["VOC-1"])
        self.assertNotIn("emotion_intensity", rows["VOC-1"])
        self.assertEqual(rows["VOC-2"]["emotion_intensity"], 0, "positive control: с комментарием 0 сохраняется")

    def test_unlabelled_row_is_no_data_even_with_zero_flags(self):
        """J-?: месяц без разметки — null, не накал 0: без класса и накала флаги «0» данными не считаются."""
        extract = self.emotion_extract(("VOC-1", "Текст", [None, None, 0, 0, 0, 0, None]),
                                       ("VOC-2", "Текст", ["Тревога", 1, 0, 0, 0, 0, None]))
        rows = {fact["voc_ccode"]: fact for fact in converter.build_ratings(extract)}
        self.assertFalse(any(key in rows["VOC-1"] for key in self.EMOTION_HEADERS), "неразмеченная строка — нет ключей")
        self.assertEqual(rows["VOC-2"]["churn_threat"], False, "positive control: у размеченной 0 — данные")

    def test_partial_markup_without_class_keeps_values_and_warns(self):
        """Флаг «да» или цитата без класса и накала — неполная разметка, а не пустой месяц: значения не теряются молча."""
        extract = self.emotion_extract(("VOC-1", "Текст", [None, None, 1, 0, 1, 0, "цитата из отзыва клиента"]))
        fact = converter.build_ratings(extract)[0]
        self.assertEqual((fact.get("churn_threat"), fact.get("money_at_risk")), (True, True))
        self.assertIn("import-emotion-invalid", cd.import_warnings(extract))
        self.assertEqual(converter.build_reference(extract, converter.find_unmapped(extract))["emotions"]["labelled_from"], {},
                         "без класса и накала месяц разметки не начинается")

    def test_odd_intensity_and_flags_warn_and_are_not_used(self):
        extract = self.emotion_extract(("VOC-1", "Текст", ["Тревога", 7, "может быть", 1, 0, 0, None]))
        fact = converter.build_ratings(extract)[0]
        self.assertEqual(fact["emotion"], "Тревога")
        self.assertNotIn("emotion_intensity", fact)
        self.assertNotIn("churn_threat", fact)
        self.assertTrue(fact["repeat_issue"], "понятные значения той же строки сохраняются")
        self.assertIn("import-emotion-invalid", cd.import_warnings(extract))
        for code, check in cd.EXTRACT_CHECKS:
            self.assertEqual(check(extract), [], f"{code}: предупреждение, а не ошибка")

    def test_emotion_is_merged_across_annotation_rows_of_one_rating(self):
        """Строки разметки одного кода: эмоция повторяется или есть в одной — конфликтом не считается."""
        extract = self.emotion_extract(("VOC-1", "Текст", ["Тревога", 2, 1, 0, 0, 0, "цитата из отзыва клиента"]),
                                       ("VOC-1", "Текст", [None] * 7))
        self.assertEqual(len(extract.ratings), 1)
        self.assertEqual((extract.ratings[0].emotion, extract.ratings[0].emotion_intensity), ("Тревога", 2))

    def test_local_version_without_comment_gets_no_emotion(self):
        """--local выбирает одну версию оценки: эмоция берётся только из строк с её комментарием."""
        with self.assertRaises(vs.SchemaError, msg="без --local разный комментарий — конфликт факта"):
            self.emotion_extract(("VOC-1", "Текст", ["Злость", 3, 1, 0, 0, 0, "цитата из текста клиента"]), ("VOC-1", None, [None] * 7))
        for _ in range(3):
            rating = vs.load(self.source, local=True).ratings[0]
            if rating.client_comment:
                self.assertEqual(rating.emotion, "Злость", "positive control: версия с комментарием сохраняет эмоцию")
            else:
                self.assertIsNone(rating.emotion)
                self.assertIsNone(rating.emotion_intensity)

    def test_conflicting_emotion_rows_are_an_import_error(self):
        extract = self.emotion_extract(("VOC-1", "Текст", ["Злость", 3, 1, 0, 0, 0, None]), ("VOC-1", "Текст", ["Удовлетворение", 0, 0, 0, 0, 0, None]))
        self.assertTrue(any("разметка эмоции расходится" in problem for problem in cd.check_emotion_class(extract)))
        same = self.emotion_extract(("VOC-1", "Текст", ["Злость", 3, 1, 0, 0, 0, None]), ("VOC-1", "Текст", ["Злость", 3, 1, 0, 0, 0, None]))
        self.assertEqual(cd.check_emotion_class(same), [], "positive control: одинаковые строки — не конфликт")

    def test_unknown_emotion_class_is_an_import_error_and_new_class_is_known(self):
        extract = self.emotion_extract(("VOC-1", "Текст", ["Гнев", 2, 0, 0, 0, 0, None]), ("VOC-2", "Ещё", ["разочарование", 1, 1, 0, 0, 0, None]))
        problems = cd.check_emotion_class(extract)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("незнакомый класс эмоции", problems[0])
        self.assertEqual({rating.voc_ccode: rating.emotion for rating in extract.ratings}["VOC-2"], "Разочарование")
        self.assertEqual(vs.EMOTION_GROUPS["негатив"][1], "Разочарование")

    def test_emotion_flags_accept_decimal_text(self):
        for raw, expected in (("1,0", True), ("1.00", True), ("0,0", False), (" Да ", True), ("2", None)):
            with self.subTest(raw=raw):
                self.assertEqual(vs.as_flag(raw)[0], expected)
    def test_client_pins_go_only_to_verbatim_as_strings(self):
        """J-349: U-pin и X-pin — строкой с ведущими нулями, только в lazy verbatim; копии с суффиксом не читаются."""
        headers = HEADERS + ["LegalClientId", "legclientauthorizedpersonid", "legalclientid_3", "legclientauthorizedpersonid_4"]
        extract = self.workbook(headers, VALUES + ["000123", 4567.0, "ДРУГОЙ-U", "ДРУГОЙ-X"])
        rating = extract.ratings[0]
        self.assertEqual((rating.legalclientid, rating.legclientauthorizedpersonid), ("000123", "4567"))
        item = converter.build_verbatim(extract)["items"]["VOC-1"]
        self.assertEqual((item["legalclientid"], item["legclientauthorizedpersonid"]), ("000123", "4567"))
        self.assertEqual(converter.build_pins(extract), {"items": {"VOC-1": ["000123", "4567"]}})
        fact = converter.build_ratings(extract)[0]
        for name in vs.PIN_FIELDS:
            self.assertNotIn(name, fact, "пины не в строке среза: она уходит в ссылку и расчёты")
        for code, check in cd.EXTRACT_CHECKS:
            self.assertEqual(check(extract), [], code)
        without = self.workbook().ratings[0]
        self.assertEqual((without.legalclientid, without.legclientauthorizedpersonid), (None, None), "positive control: без колонок — пусто")

    def test_appeal_time_goes_only_to_verbatim(self):
        """Время опроса «ЧЧ:ММ» из ячейки даты — у цитаты в lazy verbatim; ячейка без времени ключа не даёт."""
        extract = self.workbook()
        self.assertEqual(extract.ratings[0].appeal_time, "00:13", "текст «дд.мм.гггг  чч:мм:сс»")
        self.assertEqual(converter.build_verbatim(extract)["items"]["VOC-1"]["appeal_time"], "00:13")
        self.assertNotIn("appeal_time", converter.build_ratings(extract)[0], "строка среза — без времени")
        for raw, expected in ((datetime(2026, 8, 1, 9, 5, 30), "09:05"), ("2026-08-01T23:59:00", "23:59"),
                              (date(2026, 8, 1), None), (datetime(2026, 8, 1), None), (datetime(2026, 8, 1, 0, 0, 30), None), ("01.08.2026", None), (None, None)):
            with self.subTest(raw=raw):
                self.assertEqual(vs.as_clock(raw), expected)
        dated = self.workbook(values=[*VALUES[:2], date(2026, 8, 1), *VALUES[3:]])
        self.assertNotIn("appeal_time", converter.build_verbatim(dated)["items"]["VOC-1"], "дата без времени — ключа нет")
        repeated = self.workbook(extra_rows=[[*VALUES[:2], "01.08.2026 00:14:00", *VALUES[3:]]])
        self.assertEqual(vs.prepare_import(repeated).ratings[0].appeal_time, "00:13", "повтор кода с другим временем — не конфликт факта")

    def test_screen_is_optional_and_taken_once_per_rating(self):
        headers = HEADERS + ["Device_Screen_Name", "page_urlpath_full"]
        extract = self.workbook(headers, VALUES + [None, "/a"], extra_rows=[VALUES + ["demoScreen_s", "/a"], VALUES + ["other_s", "/a"]])
        rows = converter.build_ratings(vs.prepare_import(extract))
        self.assertEqual([row["screen"] for row in rows], ["demoScreen"], "АБМ — имя экрана; строки одной оценки: первое заполненное, не конфликт")
        without = converter.build_ratings(vs.prepare_import(self.workbook()))
        self.assertNotIn("screen", without[0], "колонки нет — ключа нет")

    def test_retired_label_dimension_is_skipped_and_unknown_still_fails(self):
        def read(*rows):
            return list(vs._label_rows(type("Sheet", (), {"iter_rows": lambda self, min_row, values_only: iter(rows)})()))
        rows = read(("действие", "CHAT", "Чат"), ("экран", "chat", "Чат"))
        self.assertEqual([(row.dimension, row.code) for row, _ in rows], [("screen", "chat")])
        with self.assertRaises(vs.SchemaError):
            read(("дейсвие", "CHAT", "Чат"))

    def test_screen_source_depends_on_channel(self):
        names = ["VOC_CCODE", "APPEAL_DATE", "ANSWER_DATE", "CHANNEL_NAME", "CLIENTSEGMENT_CCODE", "OPERATION_NAME", "MARK1_VALUE",
                 "CLIENT_COMMENT", "OSLK_EXPERTISE_NAME", "domain", "problem_type", "problem", vs.SCREEN_COLUMN, vs.PAGE_COLUMN]
        for channel, expected in (("АБМ", "demoScreen"), ("НИБ", "/demo/page")):
            values = ["a", "2026-11-01", None, channel, "ММБ", "Т", 5, *[None] * 5, "demoScreen_s", "/demo/page/"]
            sheet = type("Sheet", (), {"title": channel, "iter_rows": lambda self, min_row, values_only: iter([values])})()
            rating = next(vs._read_ratings(sheet, {name: index for index, name in enumerate(names)}))
            self.assertEqual(rating.screen, expected)

    def test_screen_and_page_spellings_are_merged_without_ids(self):
        for raw, expected in (("demoForm_s", "demoForm"), ("demoPlain", "demoPlain"), ("_s", "_s"), ("N/A", None)):
            self.assertEqual(vs.as_screen(raw), expected, raw)
        for raw, expected in (
                ("/statement", "/statement"), ("/statement/", "/statement"), ("/Dashboard//", "/dashboard"), ("/", "/"),
                ("https://bank.example/demo/section/list/?id=7#x", "/demo/section/list"),
                ("/doc/123/edit", "/doc/*/edit"), ("/doc/0f8fad5b-d9cb-469f-a165-70867728950e", "/doc/*"),
                ("/doc/acc40702810", "/doc/*"), ("/u/a@b.ru", "/u/*"), ("/api/v2/b2b-landing", "/api/v2/b2b-landing"),
                *((page, page) for page in ("/demo-page-v2", "/document-1c-import", "/b2b-landing-page", "/tax-declaration-2025")),
                *((f"/doc/{part}", "/doc/*") for part in ("12345-67", "12-34-56", "123%2F456", "1234.pdf", "+7(916)123-45-67", "a%40b.ru", "a1b2c3d4e5f6a7b8c9")),
                ("/currency-control-documents", "/currency-control-documents"), ("", None), ("-", None)):
            self.assertEqual(vs.as_page(raw), expected, raw)

    def test_pins_file_covers_ratings_without_text_and_is_optional(self):
        """Файл pins несёт и оценку без комментария — по одним оценкам с текстом VOC раскатки смещён; без пинов файла нет."""
        headers = HEADERS + ["legalclientid"]
        values = [None if name in ("result_client_comment", "result_oslk_expertise_name") else value for name, value in zip(HEADERS, VALUES)]
        extract = self.workbook(headers, values + ["000123"])
        self.assertNotIn("VOC-1", converter.build_verbatim(extract)["items"])
        self.assertEqual(converter.build_pins(extract)["items"], {"VOC-1": ["000123", None]})
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory)
            files, _ = converter.write_data(extract, set(), out, "тест")
            self.assertEqual([file["role"] for file in files], [*converter.ROLES, converter.PINS_ROLE])
            files, removed = converter.write_data(self.workbook(), set(), out, "тест")
            self.assertEqual([file["role"] for file in files], converter.ROLES)
            self.assertTrue(any(name.startswith("pins.") for name in removed), "прежние пины удалены с диска")

    def test_client_pins_do_not_block_duplicate_rows_of_one_rating(self):
        """Строка разметки без пина и строка выгрузки с пином одного кода — не конфликт факта, пин сохраняется."""
        headers = HEADERS + ["legalclientid"]
        extract = self.workbook(headers, VALUES + ["000123"], extra_rows=[VALUES + [None]])
        self.assertEqual(len(extract.ratings), 1)
        self.assertEqual(extract.ratings[0].legalclientid, "000123")
        self.assertNotIn("import-pins-differ", cd.import_warnings(extract))
        differ = self.workbook(headers, VALUES + ["000123"], extra_rows=[VALUES + ["000999"]])
        self.assertEqual(differ.ratings[0].legalclientid, "000123")
        self.assertIn("import-pins-differ", cd.import_warnings(differ))
        self.assertEqual((vs.as_pin("4567.0"), vs.as_pin("0045.00"), vs.as_pin("4567.5")), ("4567", "0045", "4567.5"))

    def test_client_pins_never_reach_url_state_or_llm_payload(self):
        """Пины — только в таблице и Excel: состояние URL и данные для LLM их не знают (решение пользователя, J-349)."""
        root = Path(__file__).resolve().parents[1]
        sys.path.insert(0, str(root / "tools"))
        import local_server
        allowed = {field for fields in local_server.ITEM_FIELDS.values() for field in fields} | local_server.PAYLOAD_KEYS
        for name in vs.PIN_FIELDS:
            self.assertNotIn(name, allowed, "сервер вывода не пропускает пины в LLM")
            for source in ("site/js/state/url-state.js", "site/js/core/conclusion-payload.js", "site/js/shell/side-nav.js"):
                self.assertNotIn(name, (root / source).read_text(encoding="utf-8"), source)
    def audience_workbook(self, header, rows):
        self.workbook()
        workbook = load_workbook(self.source)
        sheet = workbook.create_sheet(vs.AUDIENCE_SHEET)
        sheet.append(header)
        for row in rows:
            sheet.append(row)
        workbook.save(self.source)
        workbook.close()
        return vs.load(self.source)

    def test_audience_sheet_is_read_by_name_and_written_to_reference(self):
        """Аудитория и опрос: колонки в любом порядке, весь канал — пусто или «все», месяц — ГГГГ-ММ или дата."""
        extract = self.audience_workbook(
            ["Получили опрос", "месяц", "MAU", "канал", "сегмент", "сработал триггер"],
            [[45, "2026-10", "1 234", "АБМ", None, None],
             [20.0, "01.09.2026", 300, "АБМ", "ММБ", 70],
             [5, datetime(2026, 8, 15), 50, "АБМ", "все сегменты", None]],
        )
        self.assertEqual(cd.check_audience_rows(extract), [], "positive control: строки корректны")
        reference = converter.build_reference(extract, set())
        self.assertEqual(reference["audience"], [
            {"channel": "АБМ", "segment": None, "month": "2026-08", "mau": 50, "surveyed": 5, "triggered": None},
            {"channel": "АБМ", "segment": None, "month": "2026-10", "mau": 1234, "surveyed": 45, "triggered": None},
            {"channel": "АБМ", "segment": "ММБ", "month": "2026-09", "mau": 300, "surveyed": 20, "triggered": 70},
        ])
        converter.reject_unrepresentable(extract)

    def firings_workbook(self, header, *rows, title=vs.FIRINGS_SHEET):
        self.workbook()
        workbook = load_workbook(self.source)
        sheet = workbook.create_sheet(title)
        for row in (header, *rows):
            sheet.append(row)
        workbook.save(self.source)
        workbook.close()
        return vs.load(self.source)

    def test_firings_export_is_known_by_columns_and_summed_over_other_cuts(self):
        """Выгрузка хранилища — с любым именем; сегмент и ОС складываются, полное название канала — код."""
        header = ["product_channel_type", "person", "device_os", "dialogschemename", "operation", "customersegment", "create_date", "cnt_trigger", "cnt_xpin"]
        row = ["ЮЛ: Мобильное приложение (АБМ)", "БУХГАЛТЕР", "ios", "Платежи", "Платёж", "ММБ", "2026-10-05", 10, 3]
        other = [*row[:2], "and", *row[3:5], "СБ", "2026-10-05", 5, 2]
        unnamed = [*row[:4], None, "СБ", "2026-10-06", 7, 2]
        extract = self.firings_workbook(header, row, other, unnamed, title="выгрузка_123")
        self.assertEqual(cd.check_firing_rows(extract), [], "positive control: строки корректны")
        self.assertEqual([(item.channel, item.date.isoformat(), item.role, item.trigger, item.scenario, item.count) for item in extract.firings],
                         [("АБМ", "2026-10-05", "Бухгалтер", "Платёж", "Платежи", 15), ("АБМ", "2026-10-06", "Бухгалтер", None, "Платежи", 7)])

    def test_firings_row_errors_are_row_level_without_values(self):
        header = ["канал", "дата", "роль", "триггер", "срабатываний", "ос"]
        good = ["АБМ", "05.10.2026", "Бухгалтер", "Платёж", 10, None]
        extract = self.firings_workbook(header, good, good, [*good[:5], "ios"], ["АБМ", "секрет", *good[2:]], [*good[:4], 1.5, None],
                                        [None, *good[1:]], [*good[:2], None, *good[3:]], [*good[:3], None, 1, None], [*good[:4], "1,000", None], ["Секрет", *good[1:]])
        problems = cd.check_firing_rows(extract)
        for line, phrase in ((3, "повтор"), (4, "смешаны"), (5, "дата"), (6, "не целое"), (7, "канал"), (8, "роль"), (9, "триггер"), (10, "не целое")):
            self.assertTrue(any(item.startswith(f"firings:{line}:") and phrase in item for item in problems), (line, problems))
        self.assertEqual(len(problems), 8)
        self.assertIn("import-firings-channel", cd.import_warnings(extract))
        self.assertNotIn("екрет", " ".join(problems))
        self.assertEqual(extract.firings[0].count, 10)

    def test_firings_file_holds_only_rated_roles_by_day(self):
        extract = self.firings_workbook(["канал", "дата", "роль", "триггер", "срабатываний"],
                                        ["АБМ", "05.10.2026", "Бухгалтер", "Платёж", 10], ["АБМ", "07.10.2026", "Бухгалтер", "Платёж", 4],
                                        ["АБМ", "06.10.2026", "Без роли", "Платёж", 99])
        extract.ratings[0] = replace(extract.ratings[0], channel="АБМ", role="Бухгалтер", mark=5)
        self.assertEqual(converter.build_firings(extract)["items"], [], "оценки VOC 1.0 роль счётчику не дают")
        extract.voc21 = replace(extract, voc21=None)
        self.assertEqual(converter.build_firings(extract), {"dates": ["2026-10-05", "2026-10-07"], "items": [
            {"channel": "АБМ", "role": "Бухгалтер", "trigger": "Платёж", "counts": [10, 4]}]})

    def test_audience_sheet_is_optional(self):
        reference = converter.build_reference(self.workbook(), set())
        self.assertEqual(reference["audience"], [])

    def test_audience_missing_column_is_named(self):
        with self.assertRaises(vs.SchemaError) as error:
            self.audience_workbook(["канал", "сегмент", "месяц", "mau"], [["АБМ", None, "2026-10", 1]])
        self.assertIn("нет обязательных колонок ['получили опрос']", str(error.exception))

    def test_audience_row_errors_are_row_level(self):
        extract = self.audience_workbook(vs.AUDIENCE_COLUMNS, [
            ["НИБ", None, "2026-10", 10, 1],        # канала нет в оценках
            ["АБМ", "ОПЕРУ", "2026-10", 10, 1],     # чужой сегмент
            ["АБМ", None, "октябрь", 10, 1],        # месяц не читается
            ["АБМ", "СБ", "2026-10", -5, 1.5],      # отрицательный и дробный счётчики
            ["АБМ", "КИБ", "2026-10", None, None],  # оба счётчика пусты
            ["АБМ", "СБ", "2026-11", 10, 1],
            ["АБМ", "СБ", "2026-11", 11, 2],        # повтор канала, сегмента и месяца
        ])
        problems = cd.check_audience_rows(extract)
        for row, phrase in ((2, "канал аудитории"), (3, "сегмент аудитории"), (4, "нечитаемый месяц"), (5, "«mau»"),
                            (5, "«получили опрос»"), (6, "пустая строка аудитории"), (8, "повтор строки аудитории")):
            with self.subTest(row=row, phrase=phrase):
                self.assertTrue(any(problem.startswith(f"audience:{row}:") and phrase in problem for problem in problems), problems)
        self.assertFalse(any(problem.startswith("audience:7:") for problem in problems), "первая из повторённых строк — не ошибка")
        with self.assertRaises(converter.ConversionError):
            converter.reject_unrepresentable(extract)

    def test_audience_placeholder_segment_is_not_whole_channel(self):
        """«н/д» в сегменте — не «весь канал»: строка отклоняется, а не подменяет MAU канала."""
        extract = self.audience_workbook(vs.AUDIENCE_COLUMNS, [["АБМ", "н/д", "2026-10", 10, 1], ["АБМ", None, "2026-10", 20, 2]])
        self.assertEqual([row.segment for row in extract.audience], [vs.NO_SEGMENT, None])
        problems = cd.check_audience_rows(extract)
        self.assertTrue(any(problem.startswith("audience:2:") and "сегмент аудитории" in problem for problem in problems), problems)
        self.assertFalse(any(problem.startswith("audience:3:") for problem in problems), "positive control: строка канала цела")

    def test_audience_counts_accept_csv_forms_and_reject_odd_digits(self):
        for raw, expected in (("1234.0", 1234), ("12,0", 12), ("1\u202f234", 1234), ("1\u00a0234", 1234), (7.0, 7),
                              ("²", None), ("1.5", None), ("-1", None), (True, None), ("", None)):
            with self.subTest(raw=raw):
                self.assertEqual(vs.audience_count(raw), expected)

    def features_workbook(self, header, rows):
        self.workbook()
        workbook = load_workbook(self.source)
        sheet = workbook.create_sheet(vs.FEATURES_SHEET)
        sheet.append(header)
        for row in rows:
            sheet.append(row)
        workbook.save(self.source)
        workbook.close()
        return vs.load(self.source)

    def test_feature_os_and_title_from_name(self):
        """Платформа — из колонки platform или названия; название без неё собирает iOS и Android в одну фичу."""
        for name, platform, os, title in (
            ("Платежи (iOS)", None, "iOS", "Платежи"), ("Платежи Android", None, "Android", "Платежи"),
            ("Платежи - Android", None, "Android", "Платежи"), ("iOS: Платежи", None, "iOS", "Платежи"),
            ("Андроид. Выписка", None, "Android", "Выписка"), ("Выписка", "ios", "iOS", "Выписка"),
            ("Лента iOS и Android", None, None, "Лента iOS и Android"), ("Профиль", None, None, "Профиль"),
            ("Биосенсор", None, None, "Биосенсор"),
        ):
            with self.subTest(name=name):
                self.assertEqual((vs.feature_os(name, platform), vs.feature_title(name)), (os, title))

    def test_feature_version_takes_first_number_as_written(self):
        for raw, expected in (("12.3", "12.3"), ("12.3.1", "12.3.1"), ("12.30", "12.30"), ("Релиз 12.4", "12.4"),
                              ("12.5 hotfix", "12.5"), ("12.6 / 12.7", "12.6"), ("-", None), ("", None), (None, None),
                              ("12", None), ("без версии", None)):
            with self.subTest(raw=raw):
                self.assertEqual(vs.feature_version(raw), expected)

    def test_feature_milestone_reads_export_timestamp(self):
        self.assertEqual(vs.feature_date("2026-08-01 10:15:00.123"), date(2026, 8, 1))
        self.assertEqual(vs.feature_date("2026-08-01"), date(2026, 8, 1))
        self.assertIsNone(vs.feature_date("1 августа"))

    def test_feature_not_planned_flag(self):
        for raw, expected in (("true", True), ("TRUE", True), ("Да", True), ("1", True), ("yes", True), (1, True), (True, True),
                              (None, False), ("", False), ("false", False), ("нет", False), ("0", False), ("No", False),
                              (0, False), ("может быть", None), (2, None)):
            with self.subTest(raw=raw):
                self.assertEqual(vs.feature_flag(raw), expected)

    def test_features_sheet_is_read_by_name_and_written_to_reference(self):
        """Колонки без учёта регистра, в любом порядке, лишние не читаются; без вех строка в JSON не попадает."""
        header = ["ROLLOUT_100K", "feature_name", "etl_updated_at", "version", "rollout_10k", "status", "rollout_active_all",
                  "planned_active_all", "not_planned_for_all", "team", "platform", "functional_area", "description"]
        extract = self.features_workbook(header, [
            [None, "Выписка", "x", "12.3", "2026-08-05 09:00:00.000", "on", None, "2026-09-30", "false", "Т1", "ios", "Счета", "О"],
            ["2026-08-10 00:00:00.000", "Платёж", None, "Релиз 12.10", "2026-08-01 12:30:00.500", None, None, None, None, None, None, None, None],
            [None, "Чат", None, "-", "2026-07-20 00:00:00.000", None, None, None, "да", None, None, None, None],
            [None, "Черновик", None, "12.9", None, None, None, "2026-12-01", None, None, None, None, None],
            [datetime(2026, 7, 15), "Ранняя", None, "12.3", "2026-07-01 00:00:00.000", None, "2026-08-01 00:00:00.000", None, None, None, None, None, None],
            [None, "Заплатка", None, "12.3.1", "2026-09-01 00:00:00.000", None, None, None, None, None, None, None, None],
            [None, "Прошлая", None, "12.9", "2026-06-01 00:00:00.000", None, None, None, None, None, None, None, None],
        ])
        self.assertEqual(cd.check_feature_rows(extract), [], "positive control: строки корректны")
        features = converter.build_reference(extract, set())["features"]
        self.assertEqual([(item["name"], item["version"]) for item in features],
                         [("Платёж", "12.10"), ("Прошлая", "12.9"), ("Заплатка", "12.3.1"), ("Ранняя", "12.3"), ("Выписка", "12.3"),
                          ("Чат", None)])
        self.assertEqual(features[4], {
            "name": "Выписка", "title": "Выписка", "os": "iOS", "version": "12.3", "status": "on", "platform": "ios", "team": "Т1", "area": "Счета",
            "description": "О", "rollout_10k": "2026-08-05", "rollout_100k": None, "rollout_all": None,
            "planned_all": "2026-09-30", "not_planned_all": False, "planned_was": [],
        })
        self.assertEqual((features[3]["rollout_100k"], features[3]["rollout_all"]), ("2026-07-15", "2026-08-01"))
        self.assertTrue(features[5]["not_planned_all"])
        converter.reject_unrepresentable(extract)

    def test_plan_history_keeps_earlier_dates_and_skips_the_current_one(self):
        def plan(name, planned):
            return vs.FeatureRow(row=2, name=name, version=None, milestones=(None, None, None), planned_all=planned)

        rows = [plan("Выписка", "2026-09-30"), plan("Чат", None)]
        history = converter.remember_plans({}, rows)
        self.assertEqual(history, {"Выписка · —": ["2026-09-30"]}, "фича без плана в историю не попадает")
        history = converter.remember_plans(history, [plan("Выписка", "2026-11-15")])
        history = converter.remember_plans(history, [plan("Выписка", "2026-09-30")])
        self.assertEqual(history, {"Выписка · —": ["2026-09-30", "2026-11-15", "2026-09-30"]})
        rows = [vs.FeatureRow(row=2, name="Выписка", version=None, milestones=("2026-08-05", None, None), planned_all="2026-09-30")]
        self.assertEqual(converter.build_features(rows, history)[0]["planned_was"], ["2026-11-15"],
                         "план вернули на прежнюю дату: в прошлых — только другая")
        platforms = [replace(plan("Выписка", "2026-09-30"), platform="ios"), replace(plan("Выписка", "2026-10-15"), platform="android")]
        history = converter.remember_plans(converter.remember_plans({}, platforms), platforms)
        self.assertEqual(history, {"Выписка · iOS": ["2026-09-30"], "Выписка · Android": ["2026-10-15"]},
                         "одно название на двух платформах: у каждой свой план, повтор сдвига не даёт")
        self.assertEqual([row["planned_was"] for row in converter.build_features(
            [replace(row, milestones=("2026-08-05", None, None)) for row in platforms], history)], [[], []])

    def test_features_sheet_is_optional(self):
        self.assertEqual(converter.build_reference(self.workbook(), set())["features"], [])

    def test_features_missing_and_duplicate_columns_are_named(self):
        with self.assertRaises(vs.SchemaError) as error:
            self.features_workbook(["feature_name", "version", "rollout_10k", "rollout_100k"], [["Ф", "12.1", None, None]])
        self.assertIn("нет обязательных колонок ['rollout_active_all']", str(error.exception))
        with self.assertRaises(vs.SchemaError) as error:
            self.features_workbook(vs.FEATURE_COLUMNS + ["Version"], [["Ф", "12.1", None, None, None, "12.2"]])
        self.assertIn("повтор колонки 'Version'", str(error.exception))

    def test_feature_row_errors_are_row_level_without_values(self):
        extract = self.features_workbook(vs.FEATURE_COLUMNS + ["planned_active_all", "not_planned_for_all"], [
            [None, "12.1", "2026-08-01", None, None, None, None],        # веха без названия
            ["Ф2", "12.1", "первое августа", None, None, None, None],    # веха не читается
            ["Ф3", "12.1", None, None, None, "к осени", None],           # план не читается
            ["Ф4", "12.1", None, None, None, None, "может быть"],        # признак не распознан
            [None, "12.1", None, None, None, None, None],                # без вех и названия — не ошибка
            ["Ф6", "12.1", "2026-09-01", "2026-08-01", None, None, None],  # порядок вех не проверяется
        ])
        problems = cd.check_feature_rows(extract)
        self.assertEqual(problems, [
            "rollouts_data:2: feature-missing-name", "rollouts_data:3: feature-invalid-milestone",
            "rollouts_data:4: feature-invalid-planned", "rollouts_data:5: feature-invalid-not-planned",
        ])
        with self.assertRaises(converter.ConversionError):
            converter.reject_unrepresentable(extract)

    def test_optional_calendar_event_columns_are_read_by_name(self):
        self.workbook()
        workbook = load_workbook(self.source)
        rollouts = workbook.create_sheet(vs.ROLLOUTS_SHEET)
        rollouts.append(vs.ROLLOUT_COLUMNS + ["ОС", "версия приложения"])
        rollouts.append(["АБМ", "2026-08-01", 120, None, "Android", "12.3.0"])
        rollouts.append(["АБМ", "2026-08-02", 10, None, None, None])
        incidents = workbook.create_sheet(vs.INCIDENTS_SHEET)
        incidents.append(vs.INCIDENT_COLUMNS + ["продукт"])
        incidents.append(["АБМ", "2026-08-01", 0.12, "Сбой", "Платежи"])
        workbook.save(self.source)
        workbook.close()
        reference = converter.build_reference(vs.load(self.source), set())
        self.assertEqual(reference["rollouts"][0].get("app_version"), "12.3.0")
        self.assertEqual(reference["rollouts"][0].get("os"), "Android")
        self.assertNotIn("app_version", reference["rollouts"][1])
        self.assertNotIn("os", reference["rollouts"][1])
        self.assertEqual(reference["incidents"][0].get("product"), "Платежи")

    def test_duplicate_optional_event_column_is_rejected(self):
        self.workbook()
        workbook = load_workbook(self.source)
        sheet = workbook.create_sheet(vs.ROLLOUTS_SHEET)
        sheet.append(vs.ROLLOUT_COLUMNS + ["ОС", "ос"])
        sheet.append(["АБМ", "2026-08-01", 120, None, "Android", "iOS"])
        workbook.save(self.source)
        workbook.close()
        with self.assertRaisesRegex(vs.SchemaError, "event-duplicate-column"):
            vs.load(self.source)

    def test_invalid_event_rows_are_rejected(self):
        cases = [
            ("rollout", ["АБМ", "31.02.2026", 100, None]),
            ("rollout", ["АБМ", "01.08.2026", 0, None]),
            ("rollout", ["АБМ", "01.08.2026", "10k", None]),
            ("rollout", ["Другой канал", "01.08.2026", 100, None]),
            ("incident", ["АБМ", None, 0.1, None]),
            ("incident", ["АБМ", "01.08.2026", 101, None]),
            ("incident", ["АБМ", "01.08.2026", "12%", None]),
        ]
        for kind, row in cases:
            with self.subTest(kind=kind, row=row):
                self.workbook()
                extract = self.add_event_sheets(**{f"{kind}s": [row]})
                check = cd.check_rollout_rows if kind == "rollout" else cd.check_incident_rows
                self.assertTrue(check(extract))
                if row[0] == "АБМ":
                    with self.assertRaises(converter.ConversionError):
                        converter.reject_unrepresentable(extract)

    def interval_incidents(self, rows, headers=None):
        self.workbook()
        workbook = load_workbook(self.source)
        sheet = workbook.create_sheet(vs.INCIDENTS_SHEET)
        sheet.append(headers or ["канал", "дата начала", "дата конца", "эффект", "описание", "продукт"])
        for row in rows:
            sheet.append(row)
        workbook.save(self.source)
        workbook.close()
        return vs.load(self.source)

    def test_incident_intervals_preserve_cross_midnight_and_subminute_duration(self):
        # Потеря времени или округление до минут должны ломать эту проверку.
        extract = self.interval_incidents([
            ["Внешний канал", datetime(2026, 8, 1, 23, 59, 50), datetime(2026, 8, 2, 0, 0, 15), 12, "Сбой", "Платежи"],
            [None, "02.08.2026 10:00:00", "02.08.2026 10:00:07", 0.1, None, None],
            ["АБМ", "2026-08-02T11:10:00", "2026-08-02T11:10:00", 0, None, None],
            ["АБМ", "2026-08-02T23:59:59.500+03:00", "2026-08-03T00:00:00+03:00", 0.1, None, None],
            [None, "03.08.2026 10:00", "03.08.2026 10:00:00.125", 0.1, None, None],
        ])
        self.assertEqual(cd.check_incident_rows(extract), [])
        converter.reject_unrepresentable(extract)
        incidents = converter.build_reference(extract, set())["incidents"]
        self.assertEqual(incidents[0], {
            "channel": "Внешний канал", "date": "2026-08-01", "effect": 0.12,
            "description": "Сбой", "product": "Платежи", "started_at": "2026-08-01T23:59:50",
            "ended_at": "2026-08-02T00:00:15", "duration_seconds": 25,
        })
        self.assertEqual([row["duration_seconds"] for row in incidents], [25, 7, 0, 0.5, 0.125])
        self.assertEqual(incidents[3]["started_at"], "2026-08-02T23:59:59.500000")
        self.assertEqual(incidents[3]["date"], "2026-08-02")
        self.assertEqual(extract.incidents[0].started_at, datetime(2026, 8, 1, 23, 59, 50))

    def test_interval_headers_use_names_casefold_and_end_alias(self):
        extract = self.interval_incidents(
            [["Сбой", "2026-08-02T10:02:03", "АБМ", 0.2, "2026-08-02T10:00:00"]],
            ["ОПИСАНИЕ", "ДАТА ЗАВЕРШЕНИЯ", "КАНАЛ", "ЭФФЕКТ", "ДАТА НАЧАЛА"],
        )
        converter.reject_unrepresentable(extract)
        self.assertEqual(converter.build_reference(extract, set())["incidents"][0]["duration_seconds"], 123)

    def test_invalid_interval_rows_fail_validation_and_conversion_without_values(self):
        for start, end in [(None, None), (None, "2026-08-02T10:00:00"),
                           ("2026-08-02T10:00:00", None),
                           ("SENSITIVE-BAD-TIME", "2026-08-02T10:00:00"),
                           ("2026-08-02T10:00:00", "SENSITIVE-BAD-TIME"),
                           ("2026-08-02T10:00:00", "2026-08-02T09:59:59")]:
            with self.subTest(start=start, end=end):
                extract = self.interval_incidents([["SENSITIVE-CHANNEL", start, end, 0.1, None]])
                problems = cd.check_incident_rows(extract)
                self.assertTrue(problems)
                self.assertNotIn("SENSITIVE", " ".join(problems))
                with self.assertRaises(converter.ConversionError) as raised:
                    converter.reject_unrepresentable(extract)
                self.assertNotIn("SENSITIVE", str(raised.exception))
                self.assertIn("incidents:2:", str(raised.exception))

    def test_invalid_interval_headers_fail_without_disclosing_names(self):
        for headers, code in [
            (["канал", "дата начала", "эффект", "описание"], "event-missing-column"),
            (["канал", "дата конца", "эффект", "описание"], "event-missing-column"),
            (["канал", "дата начала", "дата конца", "дата завершения", "эффект", "описание"], "event-duplicate-column"),
            (["канал", "КАНАЛ", "дата начала", "дата конца", "эффект", "описание"], "event-duplicate-column"),
        ]:
            with self.subTest(headers=headers):
                with self.assertRaisesRegex(vs.SchemaError, code):
                    self.interval_incidents([], headers + ["SENSITIVE-HEADER"])

    def test_external_incident_channel_allowed_but_rollout_channel_rejected(self):
        self.workbook()
        extract = self.add_event_sheets(incidents=[["Внешний канал", "2026-08-01", 0.1, None]])
        self.assertEqual(cd.check_incident_rows(extract), [])
        converter.reject_unrepresentable(extract)
        self.workbook()
        extract = self.add_event_sheets(rollouts=[["Внешний канал", "2026-08-01", 100, None]])
        self.assertTrue(cd.check_rollout_rows(extract))
        with self.assertRaises(converter.ConversionError):
            converter.reject_unrepresentable(extract)

    def test_event_sheet_with_wrong_header_fails_parsing(self):
        self.workbook()
        workbook = load_workbook(self.source)
        sheet = workbook.create_sheet(vs.INCIDENTS_SHEET)
        sheet.append(["канал", "дата", "effect", "описание"])
        workbook.save(self.source)
        workbook.close()
        with self.assertRaises(vs.SchemaError):
            vs.load(self.source)

    def test_partial_detail_columns_are_rejected(self):
        index = HEADERS.index("device_application_version")
        with self.assertRaisesRegex(vs.SchemaError, "app_os_version"):
            self.workbook(HEADERS[:index] + HEADERS[index + 1:],
                          VALUES[:index] + VALUES[index + 1:])

    def test_whitespace_mark_is_unanswered(self):
        values = list(VALUES)
        values[6] = "  "
        self.assertIsNone(self.workbook(values=values).ratings[0].mark)

    def test_blank_marks_and_missing_segments(self):
        unanswered = list(VALUES)
        unanswered[1] = "VOC-unanswered"
        unanswered[2] = "01.10.2026 00:00:00"
        unanswered[6] = None
        for segment in (None, "нет пина", "ММБ", "СБ", "КИБ"):
            with self.subTest(segment=segment):
                values = list(VALUES)
                values[4] = segment
                extract = self.workbook(values=values, extra_rows=[unanswered])
                self.assertEqual(cd.check_required_fields(extract), [])
                self.assertEqual(cd.check_mark_range(extract), [])
                self.assertEqual(cd.check_distribution(extract), [])
                converter.reject_unrepresentable(extract)
                self.assertEqual(len(converter.build_ratings(extract)), 1)
                self.assertEqual(cd.voc(cd.numeric(extract.ratings)), 5)
                self.assertNotIn("VOC-unanswered", converter.build_verbatim(extract)["items"])

    def test_dictionary_validation_uses_only_filled_marks(self):
        unanswered = list(VALUES)
        unanswered[1] = "VOC-unanswered"
        unanswered[5] = "Неизвестная операция"
        unanswered[6] = None
        extract = self.workbook(extra_rows=[unanswered])
        self.assertEqual(converter.find_unmapped(extract), set())
        self.assertEqual(cd.check_dictionary_join(extract), [])
        unanswered[6] = 4
        extract = self.workbook(extra_rows=[unanswered])
        self.assertEqual(converter.find_unmapped(extract), {("АБМ", "Неизвестная операция")})
        self.assertEqual(len(cd.check_dictionary_join(extract)), 1)

    def test_date_formats_and_invalid_calendar_date(self):
        for raw in ("01.08.2026  00:13:02", "01.08.2026", "2026-08-01", "2026-08-01T00:13:02"):
            with self.subTest(raw=raw):
                self.assertEqual(vs.as_date(raw), date(2026, 8, 1))
        self.assertIsNone(vs.as_date("31.02.2026 00:13:02"))

    def test_invalid_mark_is_rejected(self):
        for mark in (0, 6, 3.5, "5", True):
            with self.subTest(mark=mark):
                values = list(VALUES)
                values[6] = mark
                extract = self.workbook(values=values)
                self.assertTrue(cd.check_mark_range(extract))
                with self.assertRaises(converter.ConversionError):
                    converter.reject_unrepresentable(extract)

    def test_nib_processed_channel_and_expertise_take_precedence(self):
        headers = HEADERS + ['channel_name', 'oslk_expertise_name', 'expertise_name']
        values = VALUES + ['НИБ', 'Исходная экспертиза', 'Обработанная экспертиза']
        # Новый НИБ содержит исходную экспертизу вместо result_oslk_expertise_name.
        index = headers.index('result_oslk_expertise_name')
        del headers[index]
        del values[index]
        for reverse in (False, True):
            with self.subTest(reverse=reverse):
                columns = list(reversed(headers)) if reverse else headers
                cells = list(reversed(values)) if reverse else values
                rating = self.workbook([c.upper() for c in columns], cells, channel='НИБ').ratings[0]
                self.assertEqual(rating.channel, 'НИБ')
                self.assertEqual(rating.oslk_expertise_name, 'Обработанная экспертиза')
        for name in ('channel_name', 'expertise_name'):
            with self.subTest(blank=name):
                cells = list(values)
                cells[headers.index(name)] = None
                rating = self.workbook(headers, cells, channel='НИБ').ratings[0]
                self.assertEqual(rating.channel if name == 'channel_name' else rating.oslk_expertise_name, 'НИБ' if name == 'channel_name' else None)
        for empty in ('', '  '):
            cells = list(values)
            cells[headers.index('channel_name')] = empty
            self.assertEqual(self.workbook(headers, cells, channel='НИБ').ratings[0].channel, 'НИБ')
        for written in ('Другое обозначение', 'АБМ'):
            cells = list(values)
            cells[headers.index('channel_name')] = written
            self.assertEqual(self.workbook(headers, cells, channel='НИБ').ratings[0].channel, 'НИБ')
        for duplicate in ('channel_name', 'expertise_name'):
            with self.subTest(duplicate=duplicate):
                with self.assertRaises(vs.SchemaError):
                    self.workbook(headers + [duplicate.upper()], values + ['Повтор'], channel='НИБ')
        processed_headers = [name for name in headers if name not in ('channelname', 'oslk_expertise_name')]
        processed_values = [value for name, value in zip(headers, values) if name in processed_headers]
        processed = self.workbook(processed_headers, processed_values, channel='НИБ').ratings[0]
        self.assertEqual((processed.channel, processed.oslk_expertise_name), ('НИБ', 'Обработанная экспертиза'))
        with self.assertRaises(vs.SchemaError):
            self.workbook(headers + ['result_oslk_expertise_name'], values + ['Третий источник'], channel='НИБ')
        with self.assertRaises(vs.SchemaError):
            self.workbook(headers, values, channel='АБМ')

    def test_nib_sheet_channel_keeps_nib_plan_even_with_other_written_channel(self):
        values = list(VALUES)
        values[0] = 'Другое обозначение'
        self.assertEqual(self.workbook(values=values, channel='НИБ').ratings[0].channel, 'НИБ')
        book = load_workbook(self.source)
        plan = book.create_sheet('plan')
        plan.append(vs.PLAN_COLUMNS)
        plan.append(['НИБ', None, date(2026, 8, 1), date(2026, 8, 31), 4.7, 4.8])
        book.save(self.source)
        book.close()
        extract = vs.load(self.source, local=True)
        self.assertEqual([row.channel for row in extract.plan], ['НИБ'])

    def test_plan_version_column_splits_plans_of_voc_1_and_2(self):
        self.workbook(channel='НИБ')
        book = load_workbook(self.source)
        plan = book.create_sheet('plan')
        plan.append([*vs.PLAN_COLUMNS, 'VOC'])
        for version in (None, '1.0', 1, 2.1, '2,0', 'VOC 2.1', 'три'):
            plan.append(['НИБ', None, date(2026, 8, 1), date(2026, 8, 31), 4.7, 4.8, version])
        book.save(self.source)
        book.close()
        extract = vs.load(self.source, local=True)
        self.assertEqual([row.version for row in extract.plan], [None, None, None, '2.1', '2.1', '2.1', ''])
        self.assertEqual(cd.check_plan_rows(extract, local=True), ['plan:8: непонятная версия VOC плана'])

    def test_dko_group_substitution_is_scoped_and_preserves_main_category(self):
        for raw, group, expected in [
            ('Нет категории', 'Группа ОСЛК', 'Группа ОСЛК'),
            ('  НЕТ  КАТЕГОРИИ ', 'Группа ОСЛК', 'Группа ОСЛК'),
            ('Другая категория ОСЛК', 'Группа ОСЛК', 'Категория'),
            (None, 'Группа ОСЛК', 'Категория'),
            ('Нет категории', None, None),
            ('Нет категории', 'Клиент отказался говорить', 'Клиент отказался говорить'),
        ]:
            with self.subTest(raw=raw, group=group):
                headers = HEADERS + ['OSLK_NEGATIVE_CATEGORY', 'OSLK_CATEGORYGROUP']
                values = VALUES + [raw, group]
                rating = self.workbook(list(reversed(headers)), list(reversed(values))).ratings[0]
                self.assertEqual(rating.dko_category, expected)
                self.assertEqual(rating.category, 'Категория')
                fact = converter.build_ratings(vs.load(self.source))[0]
                self.assertEqual(fact['dko_category'], expected)
                self.assertEqual(fact['category'], 'Категория')
                self.assertEqual(converter.build_verbatim(vs.load(self.source))['items']['VOC-1']['category'], 'Категория')
        self.assertEqual(self.workbook().ratings[0].dko_category, 'Категория')

    def test_dko_excludes_technical_groups_and_keeps_similar_names(self):
        group_index = HEADERS.index('categorygroup_main_name')
        extra_headers = HEADERS + ['OSLK_NEGATIVE_CATEGORY', 'OSLK_CATEGORYGROUP']
        for main_group, raw, oslk_group, expected in [
            ('Технические категории - оценка не исключается', None, None, None),
            ('  ТЕХНИЧЕСКИЕ   категории - оценка исключается ', None, None, None),
            ('Технические категории - оценка исключается', 'Нет категории', 'Группа ОСЛК', None),
            ('Группа', 'Нет категории', 'Технические категории - оценка исключается', None),
            ('Группа', 'Другая категория ОСЛК', 'Технические категории - оценка исключается', 'Категория'),
            ('Группа', 'Нет категории', 'Группа ОСЛК', 'Группа ОСЛК'),
            ('Технические категории', None, None, 'Категория'),
            ('Технические категории банка', None, None, 'Категория'),
            ('Технические проблемы', None, None, 'Категория'),
            ('Не технические категории - оценка исключается', None, None, 'Категория'),
            (None, None, None, 'Категория'),
        ]:
            with self.subTest(main_group=main_group, oslk_group=oslk_group):
                values = list(VALUES) + [raw, oslk_group]
                values[group_index] = main_group
                extract = self.workbook(extra_headers, values)
                self.assertEqual(extract.ratings[0].dko_category, expected)
                self.assertEqual(extract.ratings[0].category, 'Категория')
                self.assertEqual(extract.ratings[0].mark, VALUES[HEADERS.index('mark1')])
                fact = converter.build_ratings(extract)[0]
                self.assertEqual(fact['dko_category'], expected)
                self.assertEqual(fact['category'], 'Категория')

    def test_ambiguous_headers_are_rejected(self):
        for duplicate in ("vocid", "VOC_CCODE"):
            with self.subTest(duplicate=duplicate):
                with self.assertRaises(vs.SchemaError):
                    self.workbook(HEADERS + [duplicate], VALUES + ["OTHER-ID"])
        with self.assertRaises(vs.SchemaError):
            self.workbook(HEADERS[:6] + HEADERS[7:], VALUES[:6] + VALUES[7:])

    def test_extended_export_prefers_confirmed_columns_in_any_order(self):
        original = ["client_comment", "oslk_expertise_name", "problem", "role_name"]
        headers = HEADERS + original + ["legalclientid", "birth_date", "mark1_5"]
        values = VALUES + ["Исходный комментарий", "Исходная экспертиза", "Исходная проблема", "LPR"] + ["TEST-ID", "TEST-DATE", 1]
        for reverse in (False, True):
            with self.subTest(reverse=reverse):
                columns = list(reversed(headers)) if reverse else headers
                cells = list(reversed(values)) if reverse else values
                extract = self.workbook([name.upper() for name in columns], cells)
                rating = extract.ratings[0]
                self.assertEqual(rating.client_comment, VALUES[7])
                self.assertEqual(rating.oslk_expertise_name, VALUES[8])
                self.assertEqual(rating.problem, "Исходная проблема", "проблематика — из исходной problem, не suggested_replacement")
                self.assertEqual(rating.role, "Бухгалтер")
                self.assertEqual(rating.mark, 5)
                for code, check in cd.EXTRACT_CHECKS:
                    self.assertEqual(check(extract), [], code)

    def test_preferred_blank_columns_do_not_fall_back_to_original(self):
        for canonical, preferred in vs.PREFERRED_RATING_COLUMNS.items():
            if canonical in vs.FALLBACK_RATING_COLUMNS:
                continue
            with self.subTest(canonical=canonical):
                values = list(VALUES)
                values[HEADERS.index(preferred)] = None
                rating = self.workbook(HEADERS + [canonical], values + ["Исходное значение"]).ratings[0]
                field = {"CLIENT_COMMENT": "client_comment", "OSLK_EXPERTISE_NAME": "oslk_expertise_name",
                         "problem": "problem"}[canonical]
                self.assertIsNone(getattr(rating, field))

    def test_problem_prefers_original_and_falls_back_to_suggested_replacement(self):
        index = HEADERS.index("suggested_replacement")
        for reverse in (False, True):
            for original, suggested, expected in (("Исходная проблема", "Совпадение справочника", "Исходная проблема"),
                                                  (None, "Совпадение справочника", "Совпадение справочника"),
                                                  ("  ", "Совпадение справочника", "Совпадение справочника"),
                                                  ("Исходная проблема", None, "Исходная проблема"),
                                                  (None, None, None)):
                with self.subTest(reverse=reverse, original=original, suggested=suggested):
                    values = list(VALUES)
                    values[index] = suggested
                    headers, cells = HEADERS + ["problem"], values + [original]
                    if reverse:
                        headers, cells = list(reversed(headers)), list(reversed(cells))
                    self.assertEqual(self.workbook(headers, cells).ratings[0].problem, expected)

    def test_single_problem_column_is_read_under_either_name(self):
        index = HEADERS.index("suggested_replacement")
        for name in ("suggested_replacement", "problem", "PROBLEM"):
            with self.subTest(name=name):
                headers = HEADERS[:index] + [name] + HEADERS[index + 1:]
                self.assertEqual(self.workbook(headers, VALUES).ratings[0].problem, VALUES[index])

    def test_blank_processed_role_falls_back_to_original_role(self):
        preferred = vs.PREFERRED_RATING_COLUMNS["role_name"]
        for reverse in (False, True):
            for blank, original, expected in ((None, "LPR", "ЛПР"), ("", "ENTREPRENEUR", "Предприниматель"),
                                              ("ACCOUNTANT", "LPR", "Бухгалтер"), (None, None, None)):
                with self.subTest(reverse=reverse, blank=blank, original=original):
                    values = list(VALUES)
                    values[HEADERS.index(preferred)] = blank
                    headers, cells = HEADERS + ["role_name"], values + [original]
                    if reverse:
                        headers, cells = list(reversed(headers)), list(reversed(cells))
                    self.assertEqual(self.workbook(headers, cells).ratings[0].role, expected)

    def test_original_role_alone_is_still_read(self):
        index = HEADERS.index(vs.PREFERRED_RATING_COLUMNS["role_name"])
        headers = HEADERS[:index] + ["role_name"] + HEADERS[index + 1:]
        self.assertEqual(self.workbook(headers, VALUES).ratings[0].role, "Бухгалтер")

    def test_allowed_pairs_still_reject_repeated_names(self):
        for canonical, preferred in vs.RATING_COLUMN_PAIRS.items():
            for duplicates in ([preferred.upper()], [canonical, canonical.upper()], [canonical, preferred.upper()]):
                with self.subTest(canonical=canonical, duplicates=duplicates):
                    with self.assertRaises(vs.SchemaError):
                        self.workbook(HEADERS + duplicates, VALUES + ["DUPLICATE"] * len(duplicates))

    def test_full_export_structure_converts_with_synthetic_values(self):
        headers = json.loads((Path(__file__).parent / "fixtures/updated-rating-columns.json").read_text())
        source = dict(zip(HEADERS, VALUES))
        source.update({"client_comment": "Исходный комментарий", "oslk_expertise_name": "Исходная экспертиза",
                       "problem": "Исходная проблема", "role_name": "LPR", "mark1_5": 1})
        self.workbook(headers, [source.get(name) for name in headers])
        out = Path(self.workspace.name) / "out"
        for script, args in (("check_data.py", []), ("xlsx_to_json.py", ["--out", str(out)])):
            result = subprocess.run([sys.executable, str(Path(__file__).parent / script),
                                     "--source", str(self.source), *args], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        manifest = json.loads((out / "manifest.json").read_text())
        read_role = lambda role: json.loads((out / next(f["name"] for f in manifest["files"] if f["role"] == role)).read_text())
        self.assertEqual(manifest["period"]["current"], "2026-08")
        fact = read_role("ratings")[0]
        self.assertEqual((fact["mark"], fact["problem"], fact["role"]), (5, "Исходная проблема", "Бухгалтер"))
        detail = read_role("verbatim")["items"]["VOC-1"]
        self.assertEqual((detail["client_comment"], detail["oslk_expertise_name"]), (VALUES[7], VALUES[8]))

    def test_answer_time_does_not_affect_checks(self):
        values = list(VALUES)
        values[3] = "01.01.2020 00:00:00"
        self.assertEqual(cd.check_required_fields(self.workbook(values=values)), [])

    def test_cli_manifest_uses_only_rated_appeal_dates(self):
        unanswered = list(VALUES)
        unanswered[1] = "VOC-unanswered"
        unanswered[2] = "01.10.2026 00:00:00"
        unanswered[6] = None
        self.workbook(extra_rows=[unanswered])
        out = Path(self.workspace.name) / "out"
        result = subprocess.run([sys.executable, str(Path(converter.__file__)),
                                 "--source", str(self.source), "--out", str(out)],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        manifest = json.loads((out / "manifest.json").read_text())
        self.assertEqual(manifest["period"]["to"], "2026-08-01")
        self.assertEqual(manifest["period"]["current"], "2026-08")
        self.assertEqual(next(f for f in manifest["files"] if f["role"] == "ratings")["rows"], 1)


class DictionaryScenarioTest(unittest.TestCase):
    """Сценарий ДКО — необязательная колонка справочника: ключ групп VOC 2.1 (calc-core §9)."""

    def build(self, *dictionaries):
        workspace = tempfile.TemporaryDirectory(prefix="voc-scenario-")
        self.addCleanup(workspace.cleanup)
        source = Path(workspace.name) / "synthetic.xlsx"
        workbook = Workbook()
        sheet = workbook.active
        sheet.title = "АБМ"
        sheet.append(HEADERS)
        sheet.append(VALUES)
        for title, rows in dictionaries:
            dictionary = workbook.create_sheet(title)
            for row in rows:
                dictionary.append(row)
        workbook.save(source)
        workbook.close()
        return vs.load(source)

    def operations(self, extract):
        return converter.build_reference(extract, set())["operations"]["АБМ"]

    def test_separate_dictionary_scenario_column_reaches_reference(self):
        extract = self.build(("Справочник АБМ", [
            [*vs.DICTIONARY_COLUMNS, "Сценарий"], ["Платёж", "КП", "Платежи", "Платёж по реквизитам"], ["Выписка", "КП", "Выписки", None]]))

        self.assertEqual(self.operations(extract), {
            "Выписка": {"kp": "КП", "product": "Выписки", "scenario": None},
            "Платёж": {"kp": "КП", "product": "Платежи", "scenario": "Платёж по реквизитам"},
        })

    def test_shared_dictionary_scenario_column_reaches_reference(self):
        extract = self.build(("Справочник", [
            ["channelname", "operation", "product", "scenario"], ["ABM", "Платёж", "Платежи", "Платёж по реквизитам"],
            ["ABM", "Выписка", "Выписки", "Экспорт выписки"]]))

        self.assertEqual(self.operations(extract)["Выписка"]["scenario"], "Экспорт выписки")

    def test_dictionary_without_scenario_column_has_no_scenario_key(self):
        extract = self.build(("Справочник АБМ", [vs.DICTIONARY_COLUMNS, ["Платёж", "КП", "Платежи"], ["Выписка", "КП", "Выписки"]]))

        self.assertNotIn("scenario", self.operations(extract)["Платёж"])

    def test_scenario_column_is_recognised_by_either_name_in_either_format(self):
        separate = self.build(("Справочник АБМ", [[*vs.DICTIONARY_COLUMNS, "Scenario"], ["Платёж", "КП", "Платежи", "Оплата"], ["Выписка", "КП", "Выписки", None]]))
        shared = self.build(("Справочник", [["channel", "operation", "product", "Сценарий"], ["ABM", "Платёж", "Платежи", "Оплата"], ["ABM", "Выписка", "Выписки", None]]))

        self.assertEqual(self.operations(separate)["Платёж"]["scenario"], "Оплата")
        self.assertEqual(self.operations(shared)["Платёж"]["scenario"], "Оплата")
        self.assertIsNone(self.operations(shared)["Выписка"]["scenario"], "пустая ячейка — сценария нет")

    def test_two_scenario_columns_are_an_error(self):
        with self.assertRaisesRegex(vs.SchemaError, "повтор колонки сценария"):
            self.build(("Справочник АБМ", [[*vs.DICTIONARY_COLUMNS, "сценарий", "scenario"], ["Платёж", "КП", "Платежи", "А", "Б"]]))

    def test_later_shared_sheet_without_scenario_drops_stale_scenario_of_its_triggers(self):
        extract = self.build(
            ("Справочник", [["channel", "operation", "product", "scenario"], ["ABM", "Платёж", "Платежи", "Оплата"], ["ABM", "Выписка", "Выписки", "Экспорт"]]),
            ("Справочник АБМ", [["channel", "operation", "product"], ["ABM", "Платёж", "Платежи 2"]]))

        operations = self.operations(extract)
        self.assertEqual(operations["Платёж"], {"kp": "", "product": "Платежи 2", "scenario": None})
        self.assertEqual(operations["Выписка"]["scenario"], "Экспорт")

    def test_shared_dictionary_replaces_scenarios_of_stale_separate_one(self):
        extract = self.build(
            ("Справочник АБМ", [[*vs.DICTIONARY_COLUMNS, "сценарий"], ["Платёж", "КП", "Платежи", "Старый сценарий"], ["Выписка", "КП", "Выписки", "x"]]),
            ("Справочник", [["channelname", "operation", "product"], ["ABM", "Платёж", "Платежи"], ["ABM", "Выписка", "Выписки"]]))

        self.assertNotIn("scenario", self.operations(extract)["Платёж"])


class ExportScenarioTest(unittest.TestCase):
    """Сценарий ДКО: счётчик срабатываний, затем `dialogschemename` выгрузки VOC 2.1, затем колонка справочника (calc-core §9)."""

    def build(self, *ratings, dictionary=(vs.DICTIONARY_COLUMNS, ["Платёж", "КП", "Платежи"], ["Выписка", "КП", "Выписки"]), firings=()):
        workspace = tempfile.TemporaryDirectory(prefix="voc-export-scenario-")
        self.addCleanup(workspace.cleanup)
        source = Path(workspace.name) / "synthetic.xlsx"
        workbook = Workbook()
        sheet = workbook.active
        sheet.title = "АБМ"
        sheet.append([*HEADERS, "DialogSchemeName"])
        sheet.append([*VALUES, "Использование мобильного приложения (АБМ)"])
        sheet = workbook.create_sheet("АБМ 2.1")
        sheet.append([*HEADERS, "DialogSchemeName"])
        for code, operation, scenario, mark in ratings:
            values = list(VALUES)
            values[1], values[5], values[6] = code, operation, mark
            sheet.append([*values, scenario])
        sheet = workbook.create_sheet("Справочник АБМ")
        for row in dictionary:
            sheet.append(row)
        if firings:
            sheet = workbook.create_sheet(vs.FIRINGS_SHEET)
            sheet.append(["канал", "дата", "роль", "триггер", "срабатываний", "сценарий"])
            for channel, day, trigger, count, scenario in firings:
                sheet.append([channel, day, "Бухгалтер", trigger, count, scenario])
        workbook.save(source)
        workbook.close()
        extract = vs.prepare_import(vs.load(source))
        return converter.build_reference(extract, set())["operations"]["АБМ"]

    def test_trigger_takes_most_frequent_scenario_of_its_filled_ratings(self):
        operations = self.build(("VOC-1", "Платёж; Выписка", "Оплата", 5), ("VOC-2", "Платёж", "Оплата", 4),
                                ("VOC-3", "Платёж", "Другое", 3), ("VOC-4", "Выписка", "Выписка", None), ("VOC-5", "Выписка", "Выписка", None))

        self.assertEqual({trigger: entry["scenario"] for trigger, entry in operations.items()}, {"Платёж": "Оплата", "Выписка": "Оплата"},
                         "оценка с двумя триггерами относит сценарий к обоим; незаполненные оценки не голосуют — как в профиле local")

    def test_export_scenario_wins_over_dictionary_column_and_trigger_without_ratings_keeps_dictionary_one(self):
        operations = self.build(("VOC-1", "Платёж", "Оплата", 5), dictionary=(
            [*vs.DICTIONARY_COLUMNS, "сценарий"], ["Платёж", "КП", "Платежи", "Из справочника"], ["Выписка", "КП", "Выписки", "Экспорт"]))

        self.assertEqual((operations["Платёж"]["scenario"], operations["Выписка"]["scenario"]), ("Оплата", "Экспорт"))

    def test_firings_scenario_wins_over_shared_scenario_of_ratings(self):
        ratings = [("VOC-1", "Платёж", "Общий", 5), ("VOC-2", "Выписка", "Общий", 4), ("VOC-3", "Вход", "Общий", 4)]
        dictionary = (vs.DICTIONARY_COLUMNS, *([name, "КП", name] for name in ("Платёж", "Выписка", "Вход")))
        scenarios = lambda firings: {trigger: entry["scenario"] for trigger, entry in
                                     self.build(*ratings, dictionary=dictionary, firings=firings).items()}

        self.assertEqual(set(scenarios(()).values()), {"Общий"}, "positive control: без счётчика — сценарий оценок")
        self.assertEqual(scenarios([
            ("АБМ", "2026-10-05", "Платёж", 10, "Оплата"), ("АБМ", "2026-10-06", "Платёж", 30, "Перевод"), ("АБМ", "2026-10-07", "Платёж", 25, "Оплата"),
            ("АБМ", "2026-10-05", "Выписка", 5, None), ("НИБ", "2026-10-05", "Вход", 5, "Чужой канал")]),
            {"Платёж": "Оплата", "Выписка": "Общий", "Вход": "Общий"}, "при расхождении — больше срабатываний; пустой сценарий и чужой канал не берутся")

    def test_trigger_without_ratings_and_dictionary_scenario_gets_none(self):
        operations = self.build(("VOC-1", "Платёж", "Оплата", 5))

        self.assertIsNone(operations["Выписка"]["scenario"])

    def test_empty_column_keeps_dictionary_scenario(self):
        operations = self.build(("VOC-1", "Платёж", None, 5), ("VOC-2", "Выписка", "Выписка", 5), dictionary=(
            [*vs.DICTIONARY_COLUMNS, "сценарий"], ["Платёж", "КП", "Платежи", "Из справочника"]))

        self.assertEqual(operations["Платёж"]["scenario"], "Из справочника", "positive control: без значений в выгрузке — справочник")

    def test_rows_of_one_rating_take_first_filled_scenario_without_conflict(self):
        operations = self.build(("VOC-1", "Платёж", None, 5), ("VOC-1", "Платёж", "Оплата", 5))

        self.assertEqual(operations["Платёж"]["scenario"], "Оплата")


if __name__ == "__main__":
    unittest.main()
