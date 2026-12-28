"""Регрессии CSV по листам и хранилища десктопного приложения (docs/desktop-app.md)."""

import csv
import json
import shutil
import sys
import tempfile
import unicodedata
import unittest
from datetime import date, datetime
from pathlib import Path
from unittest.mock import patch

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))

import csv_workbook  # noqa: E402
from csv_workbook import CsvNumber, CsvWorkbook, cell, sheet_name  # noqa: E402
from confluence import Confluence  # noqa: E402
from import_messages import UNKNOWN, schema_message  # noqa: E402
from importer import ImportFailed, SheetStore  # noqa: E402
import voc_schema as vs  # noqa: E402
from voc_schema import load  # noqa: E402
from xlsx_to_json import find_unmapped, write_data  # noqa: E402

SAMPLE = ROOT / "data" / "voc-dashboard.xlsx"


def excel_text(value, style):
    """Ячейка так, как её пишет «Сохранить как CSV» Excel: ru — дата `дд.мм.гггг`, запятая в дробях."""
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.strftime("%d.%m.%Y %H:%M") if style == "ru" else value.isoformat(sep=" ")
    if isinstance(value, date):
        return value.strftime("%d.%m.%Y") if style == "ru" else value.isoformat()
    if isinstance(value, float) and style == "ru":
        return repr(value).replace(".", ",")
    return str(value)


def export_sample(target: Path, style: str) -> list[Path]:
    """Синтетическая книга → CSV по листам в порядке листов книги."""
    encoding, delimiter = ("cp1251", ";") if style == "ru" else ("utf-8-sig", ",")
    workbook = load_workbook(SAMPLE, read_only=True, data_only=True)
    paths = []
    try:
        for sheet in workbook.worksheets:
            path = target / f"{sheet.title}.csv"
            with path.open("w", encoding=encoding, newline="") as file:
                writer = csv.writer(file, delimiter=delimiter)
                for row in sheet.iter_rows(values_only=True):
                    writer.writerow([excel_text(value, style) for value in row])
            paths.append(path)
    finally:
        workbook.close()
    return paths


def site_payload(directory: Path) -> dict:
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    payload = {file["role"]: json.loads((directory / file["name"]).read_text(encoding="utf-8")) for file in manifest["files"]}
    payload["period"] = manifest["period"]
    payload["channels"] = manifest["channels"]
    return payload


class CellTest(unittest.TestCase):
    def test_cells_match_openpyxl_types(self):
        self.assertIsNone(cell(""))
        self.assertIsNone(cell("  "))
        self.assertIs(type(cell("5")), int)
        self.assertEqual(cell("007"), "007")
        self.assertEqual(cell("01.05.2026 13:45"), "01.05.2026 13:45")
        self.assertEqual(cell("Платёж; Выписка"), "Платёж; Выписка")

    def test_decimal_keeps_source_text(self):
        number = cell("4,85")
        self.assertIsInstance(number, CsvNumber)
        self.assertEqual((float(number), str(number)), (4.85, "4,85"))
        self.assertEqual(float(cell("1 234")), 1234.0)
        self.assertEqual(json.dumps(cell("4,5")), "4.5")

    def test_percent_is_a_share(self):
        self.assertAlmostEqual(float(cell("5%")), 0.05)
        self.assertAlmostEqual(float(cell("0,5 %")), 0.005)
        self.assertEqual(cell("%"), "%")

    def test_sheet_name_from_file_name(self):
        decomposed = unicodedata.normalize("NFD", "Справочник АБМ.csv")
        self.assertEqual(sheet_name(decomposed), "Справочник АБМ")
        self.assertEqual(sheet_name("plan.CSV"), "plan")


class EncodingTest(unittest.TestCase):
    def test_encodings_and_delimiters_read_alike(self):
        rows = [["канал", "дата", "эффект"], ["АБМ", "01.05.2026", "4,5"]]
        with tempfile.TemporaryDirectory() as workspace:
            variants = {"cp1251": ("cp1251", ";"), "utf8": ("utf-8-sig", ","), "utf16": ("utf-16", "\t")}
            read = {}
            for name, (encoding, delimiter) in variants.items():
                path = Path(workspace) / f"{name}.csv"
                with path.open("w", encoding=encoding, newline="") as file:
                    csv.writer(file, delimiter=delimiter).writerows(rows)
                sheet = CsvWorkbook([(name, path)]).worksheets[0]
                read[name] = [tuple(str(value) for value in row) for row in sheet.iter_rows()]
        self.assertEqual(read["cp1251"], read["utf8"])
        self.assertEqual(read["cp1251"], read["utf16"])
        self.assertEqual(read["cp1251"][1], ("АБМ", "01.05.2026", "4,5"))


class SampleEquivalenceTest(unittest.TestCase):
    """CSV из Excel обязаны дать тот же дашборд, что исходная книга — иначе приложение и start.sh разойдутся."""

    def test_csv_build_equals_xlsx_build(self):
        with tempfile.TemporaryDirectory() as workspace:
            root = Path(workspace)
            extract = load(SAMPLE, local=True)
            write_data(extract, find_unmapped(extract), root / "xlsx", "x", local=True)
            expected = site_payload(root / "xlsx")
            for style in ("ru", "utf"):
                with self.subTest(style=style):
                    folder = root / f"csv-{style}"
                    folder.mkdir()
                    store = SheetStore(root / f"store-{style}")
                    staged = [store.stage(path.name, [path.read_bytes()]) for path in export_sample(folder, style)]
                    result = store.import_sheets(staged)
                    self.assertEqual(result["warnings"], [])
                    self.assertEqual(site_payload(store.data_dir), expected)


def fragment_rows(*rows):
    """Лист оценок из строк (код, оценка, комментарий, проблема[, дата]) — только синтетика."""
    header = ";".join(vs.RATING_COLUMNS)
    body = [f"{code};{date};;АБМ;СБ;Операция;{mark};{comment};;ФО;Тип;{problem};;;and;1"
            for code, mark, comment, problem, date in (row + ("2026-08-01",) * (5 - len(row)) for row in rows)]
    return ("\n".join([header, *body]) + "\n").encode("utf-8")


DICTIONARY = ";".join(vs.DICTIONARY_COLUMNS).encode() + "\nОперация;КП;Продукт\n".encode()


class PartialImportTest(unittest.TestCase):
    """Сломанный лист отклоняется один: исправные принимаются, по нему данные прежние."""

    def setUp(self):
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.store = SheetStore(Path(workspace.name) / "store")
        self.good = (("Справочник АБМ.csv", DICTIONARY), ("АБМ.csv", fragment_rows(("a", 5, "x", "П"))))
        self.broken_header = "x;y\n1;2\n".encode()

    def load(self, *files):
        return self.store.import_sheets([self.store.stage(name, [body]) for name, body in files])

    def names(self):
        return [sheet["name"] for sheet in self.store.describe()["sheets"]]

    def built(self):
        return json.loads((self.store.data_dir / "manifest.json").read_text(encoding="utf-8"))

    def stored(self):
        return sorted(path.name for path in self.store.sheets_dir.glob("*.csv"))

    def test_valid_upload_rejects_nothing(self):
        result = self.load(*self.good)
        self.assertEqual((result["rejected"], result["rejected_files"]), ([], []))

    def test_broken_sheet_does_not_block_valid_ones(self):
        result = self.load(*self.good, ("НИБ.csv", self.broken_header))
        self.assertCountEqual(self.names(), ["Справочник АБМ", "АБМ"])
        self.assertEqual(result["rejected_files"], ["НИБ.csv"])
        self.assertEqual([error["code"] for error in result["rejected"]], ["schema"])
        self.assertIn("«НИБ»", result["rejected"][0]["hint"])
        self.assertTrue(self.built()["files"], "исправные листы дошли до дашборда")
        self.assertEqual(len(self.stored()), 2, "файл отклонённого листа не остаётся в хранилище")

    def test_rejected_sheet_keeps_previous_version(self):
        self.load(*self.good)
        before = self.stored()
        plan = ";".join(vs.PLAN_COLUMNS).encode() + b"\n"
        result = self.load(("АБМ.csv", self.broken_header), ("plan.csv", plan))
        self.assertEqual(result["rejected_files"], ["АБМ.csv"])
        self.assertIn("plan", self.names())
        self.assertEqual(sorted(set(before) - set(self.stored())), [], "прежний лист оценок на месте")

    def test_check_failure_names_its_sheet(self):
        """Подсказка проверки не называет лист сама: без имени список отказов не прочитать."""
        result = self.load(*self.good, ("Справочник НИБ.csv", DICTIONARY), ("НИБ.csv", fragment_rows(("b", 9, "x", "П"))))
        self.assertCountEqual(result["rejected_files"], ["Справочник НИБ.csv", "НИБ.csv"])
        self.assertIn("mark-range", [error["code"] for error in result["rejected"]])
        self.assertTrue(result["rejected"][0]["hint"].startswith("Файл «НИБ», строка 2:"))
        self.assertNotIn("НИБ", self.names())

    def test_broken_dictionary_takes_its_ratings_along(self):
        """Лист нельзя принять без справочника из той же загрузки, а справочник без листа — наоборот."""
        result = self.load(*self.good, ("Справочник НИБ.csv", self.broken_header), ("НИБ.csv", fragment_rows(("b", 5, "x", "П"))))
        self.assertCountEqual(result["rejected_files"], ["Справочник НИБ.csv", "НИБ.csv"])
        self.assertCountEqual(self.names(), ["Справочник АБМ", "АБМ"])

    def test_broken_fragment_rejects_whole_sheet(self):
        """Без одной части в данных была бы дыра, незаметная по списку листов."""
        result = self.load(*self.good[:1], ("АБМ__1.csv", fragment_rows(("a", 5, "x", "П"))), ("АБМ__2.csv", self.broken_header),
                           ("Справочник НИБ.csv", DICTIONARY), ("НИБ.csv", fragment_rows(("b", 5, "x", "П"))))
        self.assertCountEqual(result["rejected_files"], ["Справочник АБМ.csv", "АБМ__1.csv", "АБМ__2.csv"])
        self.assertCountEqual(self.names(), ["Справочник НИБ", "НИБ"])

    def test_misnamed_file_does_not_block_valid_ones(self):
        result = self.load(*self.good, ("PLAN.csv", b"x\n"))
        self.assertEqual(result["rejected_files"], ["PLAN.csv"])
        self.assertEqual(result["rejected"][0]["code"], "sheet-name")
        self.assertIn("«plan.csv»", result["rejected"][0]["hint"])
        self.assertIn("АБМ", self.names())

    def test_part_named_with_dash_gets_rename_hint(self):
        """J-126: «НИБ — переразметка.csv» — подсказка про имя части листа, а не «другой канал» и «нет справочника»."""
        result = self.load(*self.good, ("Справочник НИБ.csv", DICTIONARY), ("НИБ — переразметка.csv", fragment_rows(("b", 5, "x", "П"))))
        self.assertEqual(result["rejected_files"], ["НИБ — переразметка.csv"])
        self.assertEqual(result["rejected"][0]["code"], "sheet-name")
        self.assertIn("«НИБ__переразметка.csv»", result["rejected"][0]["hint"])
        self.assertIn("два подчёркивания", result["rejected"][0]["hint"])
        self.assertIn("АБМ", self.names(), "positive control: исправные файлы приняты")
        result = self.load(("НИБ__переразметка.csv", fragment_rows(("b", 5, "x", "П"))))
        self.assertEqual(result["rejected"], [], "под подсказанным именем файл принимается")
        self.assertIn("НИБ", self.names())

    def test_part_named_with_single_underscore_gets_rename_hint(self):
        """J-127: «НИБ_Ноябрь.csv» — одно подчёркивание вместо двух: подсказка про имя, а не «другой канал»."""
        result = self.load(*self.good, ("Справочник НИБ.csv", DICTIONARY), ("НИБ_Ноябрь_по_1109.csv", fragment_rows(("b", 5, "x", "П"))))
        self.assertEqual(result["rejected_files"], ["НИБ_Ноябрь_по_1109.csv"])
        self.assertEqual(result["rejected"][0]["code"], "sheet-name")
        self.assertIn("«НИБ__Ноябрь_по_1109.csv»", result["rejected"][0]["hint"])
        self.assertIn("АБМ", self.names(), "positive control: исправные файлы приняты")

    def test_integer_mark_written_as_decimal_is_accepted(self):
        """J-127: CSV из скрипта пишет оценку «5.0» или «4,0» — это целая оценка; «4,5» по-прежнему отклоняется."""
        result = self.load(*self.good, ("АБМ__ноябрь.csv", fragment_rows(("c", "5.0", "x", "П"), ("d", "4,0", "y", "П"))))
        self.assertEqual(result["rejected"], [])
        self.assertIn("АБМ", self.names())
        self.assertIs(type(vs.as_mark(5.0)), int)
        self.assertEqual((vs.as_mark(5.0), vs.as_mark(4.5), vs.as_mark(None)), (5, 4.5, None))
        with self.assertRaises(ImportFailed, msg="positive control: дробная оценка не проходит") as failure:
            self.load(("АБМ__дробь.csv", fragment_rows(("e", "4,5", "z", "П"))))
        self.assertIn("mark-range", str(failure.exception))

    def test_numbered_files_are_sheets(self):
        """Номер листа выгрузки в имени файла не мешает узнать лист, справочник и пару колонок НИБ."""
        header = ";".join(name if name != "CHANNEL_NAME" else "channelname" for name in vs.RATING_COLUMNS) + ";channel_name"
        nib = f"{header}\nb;2026-08-01;;НИБ;СБ;Операция;5;x;;ФО;Тип;П;;;and;1;НИБ\n".encode()
        result = self.load(("01 АБМ.csv", self.good[1][1]), ("02 НИБ.csv", nib),
                           ("03 Справочник АБМ.csv", DICTIONARY), ("04 Справочник НИБ.csv", DICTIONARY))
        self.assertEqual(result["rejected"], [])
        self.assertCountEqual(self.names(), ["АБМ", "НИБ", "Справочник АБМ", "Справочник НИБ"])

    def test_year_in_name_is_not_a_number_prefix(self):
        with self.assertRaises(ImportFailed) as failure:
            self.load(("2026 НИБ.csv", self.broken_header))
        self.assertEqual(failure.exception.errors[0]["code"], "schema")

    def test_nothing_accepted_keeps_everything_and_lists_all_causes(self):
        with self.assertRaises(ImportFailed) as failure:
            self.load(("АБМ.csv", self.broken_header), ("НИБ.csv", self.broken_header))
        hints = " ".join(error["hint"] for error in failure.exception.errors)
        self.assertIn("«АБМ»", hints)
        self.assertIn("«НИБ»", hints, "причина видна сразу по всем листам, а не по первому")
        self.assertEqual((self.names(), self.stored()), ([], []))
        self.assertFalse((self.store.data_dir / "manifest.json").exists())

    def test_service_sheets_without_ratings_report_one_cause(self):
        plan = ";".join(vs.PLAN_COLUMNS).encode() + b"\n"
        result = self.load(("plan.csv", plan), ("Справочник АБМ.csv", DICTIONARY))
        self.assertTrue(result["waiting_for_ratings"], "служебные листы ждут оценки, а не отклоняются")
        self.assertCountEqual(self.names(), ["plan", "Справочник АБМ"])
        self.assertFalse((self.store.data_dir / "manifest.json").exists(), "собирать пока нечего")
        rated = self.load(self.good[1])
        self.assertFalse(rated["waiting_for_ratings"])
        self.assertTrue(self.built()["files"], "с оценками дашборд собирается из сохранённого справочника")

    def test_broken_dictionary_alone_is_rejected_with_plain_reason(self):
        with self.assertRaises(ImportFailed) as failure:
            self.load(("Справочник АБМ.csv", "секрет;значение\n".encode()))
        hint = failure.exception.errors[0]["hint"]
        self.assertIn("«Справочник АБМ»", hint)
        self.assertIn("В первой строке должны быть", hint)
        self.assertNotIn("секрет", hint)
        self.assertEqual((self.names(), self.stored()), ([], []))

    def test_valid_dictionary_is_kept_next_to_broken_one(self):
        result = self.load(("Справочник АБМ.csv", DICTIONARY), ("Справочник НИБ.csv", b"x;y\n"))
        self.assertEqual(result["rejected_files"], ["Справочник НИБ.csv"])
        self.assertEqual(self.names(), ["Справочник АБМ"])

    def test_service_sheets_can_be_removed_without_ratings(self):
        self.load(*self.good)
        self.assertEqual(self.store.remove_sheet("АБМ")["sheets"][0]["name"], "Справочник АБМ")
        self.assertFalse((self.store.data_dir / "manifest.json").exists(), "без оценок дашборд пуст")
        self.assertEqual(self.store.remove_sheet("Справочник АБМ")["sheets"], [])

    def test_messages_are_plain(self):
        """Строка, причина и действие; без кодов, названий колонок выгрузки и значений ячеек."""
        rollouts = ";".join(vs.ROLLOUT_COLUMNS).encode() + "\nСекретный;2026-08-01\n".encode()
        result = self.load(*self.good, ("rollouts.csv", rollouts))
        self.assertEqual(result["rejected"][0]["hint"], "Файл «rollouts», строка 2: такого канала нет в оценках. Укажите АБМ или оставьте ячейку пустой — тогда событие будет для всех каналов.")
        self.assertNotIn("Секретный", result["rejected"][0]["hint"])
        many = fragment_rows(*[(f"b{i}", 9, "x", "П") for i in range(5)])
        with self.assertRaises(ImportFailed) as failure:
            self.load(("Справочник НИБ.csv", DICTIONARY), ("НИБ.csv", many))
        hints = " ".join(error["hint"] for error in failure.exception.errors)
        self.assertIn("строки 2, 3, 4 и ещё 2", hints)
        for technical in ("MARK1", "mark1", "CHANNEL_NAME", "[", "event-", "docs/"):
            self.assertNotIn(technical, hints)

    def test_audience_sheet_imports_with_the_others(self):
        """Аудитория и опрос — в том же окне: лист в списке, данные в справочнике; ошибка строки — понятной фразой."""
        good = "канал;сегмент;месяц;mau;получили опрос\nАБМ;;2026-10;1200;45\nАБМ;ММБ;2026-10;300;20\n".encode()
        result = self.load(*self.good, ("audience.csv", good))
        self.assertEqual(result.get("rejected_files", []), [])
        self.assertIn("audience", self.names())
        manifest = self.built()
        reference = next(file["name"] for file in manifest["files"] if file["role"] == "reference")
        rows = json.loads((self.store.data_dir / reference).read_text(encoding="utf-8"))["audience"]
        self.assertEqual([(row["segment"], row["mau"], row["surveyed"]) for row in rows], [(None, 1200, 45), ("ММБ", 300, 20)])
        broken = "канал;сегмент;месяц;mau;получили опрос\nАБМ;;октябрь;1200;45\n".encode()
        result = self.load(*self.good, ("audience.csv", broken))
        self.assertEqual(result["rejected_files"], ["audience.csv"])
        self.assertEqual(result["rejected"][0]["hint"], "Файл «audience», строка 2: месяц не читается. Запишите его как 2026-10 или датой первого дня: 01.10.2026.")
        self.assertTrue(self.built(), "без листа аудитории дашборд собран")

    def test_firings_months_accumulate_and_a_repeated_month_replaces_its_days(self):
        """Счётчик хранилища — под своим именем файла; октябрь не стирает ноябрь, повтор ноября не удваивает веса."""
        def counter(day, count):
            return ("product_channel_type,person,operation,create_date,cnt_trigger\n"
                    f"ЮЛ: Мобильное приложение (АБМ),БУХГАЛТЕР,Платёж,{day},{count}\n").encode()

        def stored():
            return [(entry["name"], entry["label"]) for entry in self.store.sheets() if entry["name"] == "firings"]

        def counted():
            extract = self.store._build(self.store.sheets())
            return sorted((row.date.isoformat(), row.count) for row in extract.firings)

        result = self.load(*self.good, ("счётчик_ноябрь.csv", counter("2026-11-01", 100)))
        self.assertEqual(result["rejected_files"], [])
        self.assertEqual(stored(), [("firings", "счётчик_ноябрь")])
        self.load(("счётчик_октябрь.csv", counter("2026-10-01", 30)))
        self.assertEqual(counted(), [("2026-10-01", 30), ("2026-11-01", 100)])
        self.load(("счётчик_ноябрь_2.csv", counter("2026-11-01", 120)))
        self.assertEqual(counted(), [("2026-10-01", 30), ("2026-11-01", 120)])
        self.assertEqual(stored(), [("firings", "счётчик_октябрь"), ("firings", "счётчик_ноябрь_2")], "заменённая часть не копится")
        broken = self.load(*self.good, ("счётчик_сентябрь.csv", counter("сентябрь", 5)))
        self.assertEqual(broken["rejected_files"], ["счётчик_сентябрь.csv"])
        self.assertTrue(broken["rejected"][0]["hint"].startswith("Файл «счётчик_сентябрь», строка 2: нет даты"))

    def firings_export(self, day, count=10, channel="ЮЛ: Мобильное приложение (АБМ)"):
        return ("product_channel_type,person,operation,create_date,cnt_trigger\n"
                f"{channel},БУХГАЛТЕР,Платёж,{day},{count}\n").encode()

    def test_firings_cannot_replace_ratings(self):
        """Вместо листа оценок счётчик собрался бы на втором канале, а оценки первого молча исчезли бы."""
        nib = fragment_rows(("n1", 5, "x", "П")).replace("АБМ".encode(), "НИБ".encode())
        self.load(*self.good, ("НИБ.csv", nib), ("Справочник НИБ.csv", DICTIONARY))
        before = self.store.sheets()
        with self.assertRaises(ImportFailed) as failure:
            self.store.replace_sheet("АБМ", [self.store.stage("АБМ новый.csv", [self.firings_export("2026-11-01")])])
        self.assertIn("счётчик срабатываний", failure.exception.errors[0]["hint"])
        self.assertEqual(self.store.sheets(), before)

    def test_broken_firings_before_ratings_are_refused_at_once(self):
        with self.assertRaises(ImportFailed) as failure:
            self.load(("счётчик.csv", self.firings_export("ноябрь")))
        self.assertIn("строка 2: нет даты", failure.exception.errors[0]["hint"])
        self.assertEqual(self.names(), [])
        self.assertEqual(self.load(*self.good, ("счётчик.csv", self.firings_export("2026-11-01")))["rejected_files"], [])

    def test_firings_files_differ_by_whole_name(self):
        """Имя выгрузки — любое: номер впереди и `__` отличают файлы, Confluence не теряет месяц."""
        self.load(*self.good)
        for first, second in (("10 счётчик.csv", "11 счётчик.csv"), ("выгрузка__10.csv", "выгрузка__11.csv")):
            with self.subTest(first=first):
                staged = [self.store.stage(name, [self.firings_export(day)]) for name, day in ((first, "2026-10-01"), (second, "2026-11-01"))]
                self.store.import_sheets(staged, versioned=True)
                days = {row.date.isoformat() for row in self.store._build(self.store.sheets()).firings}
                self.assertEqual(days, {"2026-10-01", "2026-11-01"})
                self.store.remove_sheet("firings")

    def test_features_sheet_imports_with_the_others(self):
        """Вехи раскатки фич — в том же окне: `;` и cp1251, как выгрузка; ошибка строки — фразой без значений."""
        header = "feature_name;description;version;rollout_10k;rollout_100k;rollout_active_all;not_planned_for_all\n"
        good = (header + "Выписка;;12.3;2026-08-05 09:00:00.000;;;false\nЧерновик;;12.4;;;;\n").encode("cp1251")
        result = self.load(*self.good, ("rollouts_data.csv", good))
        self.assertEqual(result.get("rejected_files", []), [])
        self.assertIn("rollouts_data", self.names())
        reference = next(file["name"] for file in self.built()["files"] if file["role"] == "reference")
        rows = json.loads((self.store.data_dir / reference).read_text(encoding="utf-8"))["features"]
        self.assertEqual([(row["name"], row["version"], row["rollout_10k"]) for row in rows], [("Выписка", "12.3", "2026-08-05")])
        broken = (header + "Выписка;;12.3;5 августа;;;\n").encode("cp1251")
        result = self.load(*self.good, ("rollouts_data.csv", broken))
        self.assertEqual(result["rejected_files"], ["rollouts_data.csv"])
        self.assertEqual(result["rejected"][0]["hint"], "Файл «rollouts_data», строка 2: дата раскатки в rollout_10k, rollout_100k "
                                                        "или rollout_active_all не читается. Запишите её как 2026-10-31 или 31.10.2026.")
        self.assertNotIn("5 августа", result["rejected"][0]["hint"])
        self.assertTrue(self.built(), "без листа вех дашборд собран")

    def test_moved_plan_is_remembered_between_imports(self):
        """Выгрузка хранит одну плановую дату: прежнюю помнит приложение, повтор той же выгрузки её не теряет."""
        header = "feature_name;version;rollout_10k;rollout_100k;rollout_active_all;planned_active_all\n"
        upload = lambda planned: ("rollouts_data.csv", (header + f"Выписка;12.3;2026-08-05;;;{planned}\n").encode("cp1251"))

        def features():
            reference = next(file["name"] for file in self.built()["files"] if file["role"] == "reference")
            return json.loads((self.store.data_dir / reference).read_text(encoding="utf-8"))["features"]

        self.load(*self.good, upload("2026-09-30"))
        self.assertEqual(features()[0]["planned_was"], [], "первая загрузка: сдвигов ещё нет")
        self.load(upload("2026-11-15"))
        self.assertEqual((features()[0]["planned_all"], features()[0]["planned_was"]), ("2026-11-15", ["2026-09-30"]))
        self.load(upload("2026-11-15"))
        self.assertEqual(features()[0]["planned_was"], ["2026-09-30"], "та же выгрузка ещё раз историю не стирает")

    def test_every_schema_message_is_translated(self):
        for text, expected in (
            ("лист «НИБ»: нет обязательных колонок ['A', 'B', 'C', 'D', 'E']", "не похож на лист оценок"),
            ("лист «НИБ»: нет обязательных колонок ['A']", "не хватает колонок: A"),
            ("лист «НИБ»: повтор колонки 'CHANNEL_NAME' ('channel_name')", "«channel_name» встречается дважды"),
            ("лист «plan»: нужны колонки ['a', 'b']", "должны быть: a, b"),
            ("лист 'labels', строка 5: неизвестное измерение 'секрет'. Известные: x", "строка 5"),
            ("в выгрузке нет ни одного листа оценок", "Нет файлов с оценками"),
            ("лист «НИБ 2.1»: нет сценариев ДКО для VOC 2.1", "назовите файл «НИБ.csv»"),
            ("лист «НИБ»: сценарии ДКО от VOC 2.1", "Назовите его «НИБ 2.1.csv»"),
            ("no-filled-ratings: в выгрузке нет заполненных оценок", "ни одной заполненной оценки"),
            ("duplicate-fact-conflict: повтор", "Один код оценки"),
            ("incidents:1: event-missing-column", "не хватает колонок"),
            ("incidents:1: event-conflicting-date-columns", "дата начала"),
            ("incidents:1: event-duplicate-column", "«incidents»"),
            ("event-duplicate-column: повтор", "«rollouts»"),
            ("лист «audience»: нет обязательных колонок ['канал', 'сегмент', 'месяц', 'mau']", "должны быть: канал, сегмент, месяц, mau, получили опрос"),
            ("лист «firings»: нет обязательных колонок ['дата']", "должны быть: канал, дата, роль, триггер, срабатываний"),
            ("лист «rollouts_data»: нет обязательных колонок ['rollout_10k']", "должны быть: feature_name, version, rollout_10k"),
            ("строк, которые нельзя сконвертировать: 3", "не удалось прочитать"),
        ):
            with self.subTest(text=text):
                message = schema_message(text)
                self.assertIn(expected, message)
                self.assertNotIn("секрет", message)
        self.assertEqual(schema_message("новая незнакомая ошибка"), UNKNOWN, "positive control: незнакомое не пересказывается наугад")

    def test_service_sheet_depending_on_rejected_sheet_is_rejected_too(self):
        """Раскатка канала, чей лист отклонён, связь не прошла: она в списке, загружать её снова вместе с ним."""
        rollouts = ";".join(vs.ROLLOUT_COLUMNS).encode() + "\nНИБ;2026-08-01\n".encode()
        result = self.load(*self.good, ("НИБ.csv", self.broken_header), ("rollouts.csv", rollouts))
        self.assertCountEqual(result["rejected_files"], ["rollouts.csv", "НИБ.csv"])
        self.assertIn("АБМ", self.names())
        self.assertIn("загрузите их вместе", result["rejected"][-1]["hint"])


SHARED = {"АБМ": "Использование мобильного приложения (АБМ)", "НИБ": "Использование Интернет-Банка (НИБ)"}


def scenario_rows(*rows, channel="АБМ"):
    """Лист оценок с колонкой сценария: (код, оценка, сценарий[, дата])."""
    header = ";".join([*vs.RATING_COLUMNS, "dialogschemename"])
    body = [f"{code};{day};;{channel};СБ;Операция;{mark};текст {scenario};;ФО;Тип;П;;;and;1;{scenario}"
            for code, mark, scenario, day in (row + ("2026-11-01",) * (4 - len(row)) for row in rows)]
    return ("\n".join([header, *body]) + "\n").encode("utf-8")


class Voc21ExportTest(unittest.TestCase):
    """Выгрузка VOC 2.1 — свои листы «АБМ 2.1» и «НИБ 2.1»: оценки двух версий не смешиваются (data-model §3.9)."""

    setUp = PartialImportTest.setUp
    load = PartialImportTest.load
    names = PartialImportTest.names
    stored = PartialImportTest.stored

    def base(self):
        return ("Справочник АБМ.csv", DICTIONARY), ("АБМ.csv", scenario_rows(("a", 5, SHARED["АБМ"]), ("b", 4, SHARED["АБМ"], "2026-12-05")))

    def marks(self):
        payload = site_payload(self.store.data_dir)
        return [{row["voc_ccode"]: row["mark"] for row in payload.get(role, [])} for role in ("ratings", "ratings-21")]

    def refused(self, name, body):
        """Плохой файл не попадает в данные; возвращает подсказку."""
        before = self.marks()
        with self.assertRaises(ImportFailed) as failure:
            self.load((name, body))
        self.assertEqual(self.marks(), before)
        return failure.exception.errors[0]["hint"]

    def test_same_code_lives_in_both_exports_with_its_own_mark(self):
        result = self.load(*self.base(), ("АБМ 2.1.csv", scenario_rows(("a", 1, "Платежи"), ("c", 2, "Вход"))))
        self.assertEqual(result["rejected"], [])
        self.assertEqual(self.marks(), [{"a": 5, "b": 4}, {"a": 1, "c": 2}])
        payload = site_payload(self.store.data_dir)
        self.assertEqual({row["channel"] for row in payload["ratings-21"]}, {"АБМ"})
        self.assertEqual(payload["verbatim-21"]["items"]["a"]["client_comment"], "текст Платежи")
        self.assertIn(SHARED["АБМ"], payload["verbatim"]["items"]["a"]["client_comment"])
        manifest = json.loads((self.store.data_dir / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual((manifest["period"]["current"], manifest["period_21"]["current"]), ("2026-12", "2026-11"))

    def test_without_the_export_nothing_is_written_for_it(self):
        self.load(*self.base(), ("АБМ 2.1.csv", scenario_rows(("a", 1, "Платежи"))))
        self.assertTrue(list(self.store.data_dir.glob("ratings-21.*")), "positive control")
        self.store.remove_sheet("АБМ 2.1")
        self.assertNotIn("period_21", json.loads((self.store.data_dir / "manifest.json").read_text(encoding="utf-8")))
        self.assertEqual(list(self.store.data_dir.glob("*-21.*")), [])

    def test_months_accumulate_inside_their_export(self):
        self.load(*self.base(), ("АБМ 2.1__2026-11.csv", scenario_rows(("a", 1, "Платежи"))))
        self.load(("АБМ 2.1__2026-12.csv", scenario_rows(("a", 3, "Платежи", "2026-12-01"), ("d", 2, "Вход", "2026-12-01"))))
        self.assertEqual(self.marks(), [{"a": 5, "b": 4}, {"a": 3, "d": 2}])

    def test_nib_reads_channel_from_sheet(self):
        self.load(("Справочник НИБ.csv", DICTIONARY), ("НИБ.csv", scenario_rows(("n", 5, SHARED["НИБ"]), channel="Веб")),
                  ("НИБ 2.1.csv", scenario_rows(("n", 2, "Выписка"), channel="Веб")))
        self.assertEqual({row["channel"] for row in site_payload(self.store.data_dir)["ratings-21"]}, {"НИБ"})

    def test_swapped_files_are_refused(self):
        self.load(*self.base())
        self.assertIn("не похож на выгрузку для VOC 2.1", self.refused("АБМ 2.1.csv", scenario_rows(("c", 5, SHARED["АБМ"]))))
        self.assertIn("не похож на выгрузку для VOC 2.1", self.refused("АБМ 2.1.csv", fragment_rows(("c", 5, "x", "П"))))
        self.assertIn("Назовите его «АБМ 2.1.csv»", self.refused("АБМ.csv", scenario_rows(("c", 5, "Платежи"))))
        self.assertEqual(self.load(("АБМ.csv", fragment_rows(("d", 5, "x", "П"))))["rejected"], [], "без колонки сценария — обычные оценки")

    def test_other_spelling_of_the_version_gets_rename_hint(self):
        self.load(*self.base())
        body = scenario_rows(("c", 5, "Платежи"))
        for name, expected in (("АБМ__2.1.csv", "АБМ 2.1.csv"), ("АБМ_2.1.csv", "АБМ 2.1.csv"), ("АБМ2,1.csv", "АБМ 2.1.csv"),
                               ("абм voc 2.1.csv", "АБМ 2.1.csv"), ("АБМ__2.1__2026-11.csv", "АБМ 2.1__2026-11.csv"),
                               ("АБМ 2.1 ноябрь.csv", "АБМ 2.1__ноябрь.csv")):
            with self.subTest(name=name):
                self.assertIn(f"переименуйте в «{expected}»", self.refused(name, body))
        for name in ("АБМ (2.1).csv", "АБМ v2.1.csv", "АБМ__voc 2.1.csv"):
            with self.subTest(name=name):
                self.assertIn("переименуйте в «АБМ 2.1.csv»", self.refused(name, body))
        self.assertIn("«АБМ__2.1.2026.csv»", self.refused("АБМ 2.1.2026.csv", body), "дата — не версия")
        for name in ("АБМ__2.1 ноября.csv", "АБМ__2.1-15.1.csv"):
            with self.subTest(name=name):
                self.assertEqual(self.load((name, scenario_rows((name, 5, SHARED["АБМ"]))))["rejected"], [], "метка-дата — обычные оценки")
        self.assertEqual(self.load(("АБМ 2.1__ноябрь.csv", body))["rejected"], [], "positive control: под подсказанным именем принят")

    def test_export_waits_for_ordinary_ratings(self):
        self.assertTrue(self.load(("АБМ 2.1.csv", scenario_rows(("a", 1, "Платежи"))))["waiting_for_ratings"])
        self.load(*self.base())
        self.assertEqual(self.marks(), [{"a": 5, "b": 4}, {"a": 1}])

    def test_waiting_export_is_checked_by_rows(self):
        with self.assertRaises(ImportFailed) as failure:
            self.load(("АБМ 2.1.csv", scenario_rows(("a", 9, "Платежи"))))
        self.assertIn("строка 2", failure.exception.errors[0]["hint"])
        self.assertEqual(self.names(), [])

    def test_waiting_export_without_dictionary_does_not_block_ordinary_ratings(self):
        self.load(("НИБ 2.1.csv", scenario_rows(("n", 2, "Выписка"), channel="Веб")), ("АБМ 2.1.csv", scenario_rows(("a", 1, "Платежи"))))
        result = self.load(*self.base())
        self.assertEqual(result["rejected_files"], ["НИБ 2.1.csv"])
        self.assertIn("НИБ", result["rejected"][0]["hint"])
        self.assertEqual(self.marks(), [{"a": 5, "b": 4}, {"a": 1}], "вторая ждавшая выгрузка принята")

    def test_waiting_export_can_be_replaced(self):
        self.load(("АБМ 2.1.csv", scenario_rows(("a", 1, "Платежи"))))
        self.assertTrue(self.store.replace_sheet("АБМ 2.1", [self.store.stage("новые.csv", [scenario_rows(("e", 2, "Вход"))])])["waiting_for_ratings"])
        self.load(*self.base())
        self.assertEqual(self.marks()[1], {"e": 2})

    def test_broken_export_does_not_block_ordinary_ratings(self):
        result = self.load(("АБМ 2.1.csv", scenario_rows(("a", 9, "Платежи"))), *self.base())
        self.assertEqual(result["rejected_files"], ["АБМ 2.1.csv"])
        self.assertTrue(result["rejected"][0]["hint"].startswith("Файл «АБМ 2.1», строка 2:"))
        self.assertEqual(self.marks(), [{"a": 5, "b": 4}, {}])

    def test_export_is_replaced_by_its_channel_only(self):
        self.load(*self.base(), ("АБМ 2.1.csv", scenario_rows(("a", 1, "Платежи"))))
        self.store.replace_sheet("АБМ 2.1", [self.store.stage("новые.csv", [scenario_rows(("e", 2, "Вход"))])])
        self.assertEqual(self.marks(), [{"a": 5, "b": 4}, {"e": 2}])
        with self.assertRaises(ImportFailed):
            self.store.replace_sheet("АБМ 2.1", [self.store.stage("АБМ.csv", [scenario_rows(("e", 2, "Вход"))])])
        self.assertEqual(self.marks()[1], {"e": 2})


class SharedDictionaryTest(unittest.TestCase):
    """Один справочник на НИБ и АБМ: канал в колонке, КП нет."""

    def setUp(self):
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.store = SheetStore(Path(workspace.name) / "store")
        self.abm = ("АБМ.csv", fragment_rows(("a", 5, "x", "П")))
        self.nib = ("НИБ.csv", fragment_rows(("b", 5, "x", "П")))

    def load(self, *files):
        return self.store.import_sheets([self.store.stage(name, [body]) for name, body in files])

    def operations(self):
        manifest = json.loads((self.store.data_dir / "manifest.json").read_text(encoding="utf-8"))
        name = next(file["name"] for file in manifest["files"] if file["role"] == "reference")
        return json.loads((self.store.data_dir / name).read_text(encoding="utf-8"))["operations"]

    def test_channel_column_splits_dictionary(self):
        for column in ("channelname", "channel", "CHANNEL"):
            with self.subTest(column=column):
                self.setUp()
                body = f"product;{column};operation\nПродукт Б;ABM;Операция\nПродукт Н;NIB;Операция\n".encode()
                self.assertEqual(self.load(self.abm, self.nib, ("Справочник.csv", body))["rejected"], [])
                self.assertEqual(self.operations()["АБМ"]["Операция"], {"kp": "", "product": "Продукт Б"})
                self.assertEqual(self.operations()["НИБ"]["Операция"], {"kp": "", "product": "Продукт Н"})

    def test_numbered_name_and_any_dictionary_name_with_channel_column(self):
        for name in ("03 Справочник.csv", "Справочник НИБ и АБМ.csv"):
            with self.subTest(name=name):
                self.setUp()
                body = "channel;product;operation\nABM;П;Операция\nNIB;П;Операция\n".encode()
                self.assertEqual(self.load(self.abm, self.nib, (name, body))["rejected"], [])

    def test_shared_dictionary_wins_over_stale_separate_one(self):
        self.load(self.abm, ("Справочник АБМ.csv", DICTIONARY))
        self.load(("Справочник.csv", "channel;product;operation\nABM;Новый;Операция\n".encode()))
        self.assertEqual(self.operations()["АБМ"]["Операция"]["product"], "Новый")

    def test_shared_dictionary_serves_valid_sheets_when_one_is_broken(self):
        body = "channel;product;operation\nABM;П;Операция\nNIB;П;Операция\n".encode()
        result = self.load(("НИБ.csv", b"x;y\n"), self.abm, ("Справочник.csv", body))
        self.assertEqual(result["rejected_files"], ["НИБ.csv"])
        self.assertIn("АБМ", self.operations())

    def test_columns_of_ratings_are_not_asked_from_dictionary(self):
        with self.assertRaises(ImportFailed) as failure:
            self.load(self.abm, ("Справочник.csv", "channel;product\nABM;П\n".encode()))
        hint = failure.exception.errors[0]["hint"]
        self.assertIn("operation", hint)
        self.assertNotIn("VOC_CCODE", hint)

    def test_dictionaries_are_checked_one_by_one(self):
        self.load(self.abm, ("Справочник АБМ.csv", DICTIONARY))
        separate = "product;operation\nОтдельный;Операция\n".encode()
        result = self.load(("Справочник.csv", b"x;y\n"), ("Справочник АБМ.csv", separate))
        self.assertEqual(result["rejected_files"], ["Справочник.csv"])
        self.assertEqual(self.operations()["АБМ"]["Операция"]["product"], "Отдельный")

    def test_header_only_separate_dictionary_counts_as_channel_dictionary(self):
        result = self.load(self.abm, ("Справочник АБМ.csv", b"product;operation\n"))
        self.assertEqual(result["rejected"], [])

    def test_header_error_shows_no_cell_values(self):
        self.load(self.abm, ("Справочник АБМ.csv", DICTIONARY))
        with self.assertRaises(ImportFailed) as failure:
            self.load(("plan.csv", "секрет;значение\n".encode()))
        self.assertNotIn("секрет", failure.exception.errors[0]["hint"])


class SegmentNamesTest(unittest.TestCase):
    """J-85: `СКБ` и `СБ` — один сегмент, `нет пина` — оценки без сегмента."""

    def rows(self, segment):
        return fragment_rows(("a", 5, "x", "П")).replace("СБ".encode(), segment.encode())

    def test_aliases(self):
        self.assertEqual(vs.as_segment("СКБ"), "СБ")
        self.assertEqual(vs.as_segment("нет пина"), "Без сегмента")
        self.assertEqual(vs.as_segment("Нет Пина"), "Без сегмента")
        for empty in ("N/A", "n/a", "#N/A", "Н/Д", "#Н/Д"):
            self.assertEqual(vs.as_segment(empty), "Без сегмента", f"{empty}: оценка без пина, а не новый сегмент")
        self.assertEqual(vs.as_segment("NA"), "Без сегмента", "«NA» — тоже оценка без пина (20.11)")
        self.assertEqual(vs.as_segment("ЛПР"), "ЛПР", "positive control: прочие незнакомые сегменты не переименовываются")
        self.assertEqual(vs.as_segment("ММБ"), "ММБ")
        self.assertIsNone(vs.as_segment(None))

    def test_written_label_wins_over_aliased_one(self):
        with tempfile.TemporaryDirectory() as folder:
            store = SheetStore(Path(folder))
            labels = ";".join(vs.LABELS_COLUMNS) + "\nсегмент;СКБ;Старая\nсегмент;СБ;Новая\n"
            result = store.import_sheets([store.stage(name, [body]) for name, body in (
                ("АБМ.csv", fragment_rows(("a", 5, "x", "П"))), ("Справочник АБМ.csv", DICTIONARY), ("labels.csv", labels.encode()))])
            self.assertEqual(result["rejected"], [], "два написания одного сегмента не дают повтор подписи")


class PlaceholderValuesTest(unittest.TestCase):
    """Целая ячейка-заглушка (N/A, #N/A, Н/Д, null, None, nan, «-», «—») — пусто во всех текстовых полях оценки."""

    TEXT = ("CLIENT_COMMENT", "OSLK_EXPERTISE_NAME", "domain", "problem_type", "problem", "categorygroup_main_name",
            "categorygroup_cross_name", "categoryname_main_name", "oslk_negative_category", "oslk_categorygroup",
            "app_os_version", "device_os", vs.ROLE_COLUMN, vs.SCREEN_COLUMN, *vs.MARKUP_COLUMNS)
    FIELDS = ("client_comment", "oslk_expertise_name", "domain", "problem_type", "problem", "category_group",
              "category_cross", "category", "app_version", "device_os", "role", "screen", "dko_category", *vs.MARKUP_COLUMNS)

    def rating(self, filler):
        names = ("VOC_CCODE", "APPEAL_DATE", "ANSWER_DATE", "CHANNEL_NAME", "CLIENTSEGMENT_CCODE", "OPERATION_NAME",
                 "MARK1_VALUE", *self.TEXT)
        values = {"VOC_CCODE": "a", "APPEAL_DATE": "2026-11-01", "CHANNEL_NAME": "АБМ", "MARK1_VALUE": 5,
                  "CLIENTSEGMENT_CCODE": filler, "OPERATION_NAME": f"Операция; {filler}", **{name: filler for name in self.TEXT}}
        row = tuple(values.get(name) for name in names)

        class Sheet:
            title = "АБМ"

            def iter_rows(self, min_row, values_only):
                return iter([None, row][min_row - 1:])

        return next(vs._read_ratings(Sheet(), {name: index for index, name in enumerate(names)}))

    def test_each_text_field_reads_placeholder_as_empty(self):
        for filler in ("N/A", "n/a", "#N/A", "Н/Д", "#Н/Д", "null", "None", "nan", "-", "—", " – "):
            with self.subTest(filler=filler):
                rating = self.rating(filler)
                for field in self.FIELDS:
                    self.assertIsNone(getattr(rating, field), f"{field}: «{filler}» в ленте был бы мусором")
                self.assertEqual(rating.segment, "Без сегмента", "заглушка в сегменте — оценка без пина (J-206)")
                self.assertEqual(rating.operations, ["Операция"], "заглушка среди триггеров не становится триггером")

    def test_real_values_and_text_around_placeholder_stay(self):
        rating = self.rating("ответ - N/A, но по делу")
        for field in ("client_comment", "oslk_expertise_name", "problem", "quote"):
            self.assertEqual(getattr(rating, field), "ответ - N/A, но по делу", "positive control: внутри текста не правится")
        self.assertEqual(vs.as_text("0"), "0", "ноль — значение, а не заглушка")
        self.assertEqual(vs.as_text("-5"), "-5")
        self.assertEqual(vs.as_mark(0), 0)


class IncidentExportTest(unittest.TestCase):
    """Колонки выгрузки аварий и скрытие каналов АМ."""

    HEADER = "BRIEF_NAME;brief_description;description;real_beginning;real_end;Процент_влияния;functional_impact;chn_BRIEF_NAME;event_type"

    def rows(self, *channels):
        return "\n".join([self.HEADER, *(f"{channel};Кратко;Длинно;2026-08-01 10:00;2026-08-01 11:00;12;Ф;К;Т" for channel in channels)]).encode() + b"\n"

    def incidents(self, body):
        with tempfile.TemporaryDirectory() as folder:
            store = SheetStore(Path(folder))
            store.import_sheets([store.stage(name, [content]) for name, content in (
                ("АБМ.csv", fragment_rows(("a", 5, "x", "П"))), ("Справочник АБМ.csv", DICTIONARY), ("incidents.csv", body))])
            manifest = json.loads((store.data_dir / "manifest.json").read_text(encoding="utf-8"))
            name = next(file["name"] for file in manifest["files"] if file["role"] == "reference")
            return json.loads((store.data_dir / name).read_text(encoding="utf-8"))["incidents"]

    def test_export_columns_are_read(self):
        [incident] = self.incidents(self.rows("НИБ"))
        self.assertEqual((incident["channel"], incident["description"], incident["effect"]), ("НИБ", "Кратко", 0.12))
        self.assertEqual(incident["started_at"], "2026-08-01T10:00:00")

    def test_am_channels_are_hidden(self):
        """Кириллица, латиница и смесь раскладок; АБМ начинается с других букв и остаётся."""
        shown = self.incidents(self.rows("АМ", "АМ Дебет", "AM", "AMS", "АM", "АБМ", "НИБ", "ам"))
        self.assertEqual([incident["channel"] for incident in shown], ["АБМ", "НИБ", "ам"])

    def test_broken_hidden_row_does_not_block(self):
        body = self.rows("НИБ") + "АМ;Кратко;;битая дата;;xx;;;\n".encode()
        self.assertEqual(len(self.incidents(body)), 1)


class FragmentTest(unittest.TestCase):
    """Новый фрагмент заменяет строки совпавшего VOC_CCODE; разбор и хранилище — один контракт."""

    def setUp(self):
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.root = Path(workspace.name)
        self.folder = self.root / "csv"
        self.folder.mkdir()
        self.put("Справочник АБМ.csv", DICTIONARY)

    def put(self, name, body):
        (self.folder / name).write_bytes(body)

    def load(self, **options):
        return vs.load(self.folder, local=True, **options)

    def comments(self, extract):
        return {rating.voc_ccode: rating.client_comment for rating in extract.ratings}

    def test_new_fragment_wins_for_code_and_keeps_the_rest(self):
        self.put("АБМ__2026-10.csv", fragment_rows(("a", 1, "старый", "П1"), ("a", 1, "старый", "П2"), ("b", 2, "b-старый", "П3")))
        self.put("АБМ__2026-11.csv", fragment_rows(("a", 5, "новый", "П4"), ("c", 4, "c-новый", "П5")))
        extract = self.load()
        self.assertEqual(self.comments(extract), {"a": "новый", "b": "b-старый", "c": "c-новый"})
        fact = next(rating for rating in extract.ratings if rating.voc_ccode == "a")
        self.assertEqual(fact.mark, 5)
        # Метки старой версии уходят вместе с ней, а не объединяются с новой.
        self.assertEqual([annotation[2] for annotation in fact.annotations], ["П4"])
        self.assertIn("import-fragments-overlap", extract.import_warnings)
        self.assertEqual(extract.resolved_conflicts, 0)
        self.assertEqual(extract.dropped_fragments, [])

    def test_codes_missing_from_new_file_within_its_dates_are_found_but_kept(self):
        """Удалённая в источнике оценка и файл-правка выглядят одинаково: сборка находит, но не убирает."""
        self.put("АБМ__1.csv", fragment_rows(("gone", 2, "x", "П", "2026-11-10"), ("before", 3, "x", "П", "2026-10-31"),
                                             ("after", 4, "x", "П", "2026-12-01"), ("kept", 5, "x", "П", "2026-11-10"),
                                             ("blank", 1, "x", "П", "2026-11-12")))
        self.put("АБМ__2.csv", fragment_rows(("kept", 5, "x", "П", "2026-11-01"), ("blank", "", "x", "П", "2026-11-12"),
                                             ("other", 5, "x", "П", "2026-11-30")))
        extract = self.load()
        self.assertEqual(set(self.comments(extract)), {"gone", "before", "after", "kept", "blank", "other"})
        found = extract.missing_from_fragments[1]
        self.assertEqual((found["from"].isoformat(), found["to"].isoformat()), ("2026-11-01", "2026-11-30"))
        self.assertEqual(found["codes"], {0: ["gone"]}, "даты вне 01–30.11 не в счёт; код с пустой оценкой в новом файле есть")

    def test_new_file_with_other_dates_finds_nothing(self):
        self.put("АБМ__2026-10.csv", fragment_rows(("a", 2, "x", "П", "2026-10-15")))
        self.put("АБМ__2026-11.csv", fragment_rows(("b", 5, "x", "П", "2026-11-15")))
        self.assertEqual(self.load().missing_from_fragments, {})

    def test_newest_wins_across_a_gap_in_the_chain(self):
        self.put("АБМ__1.csv", fragment_rows(("a", 1, "первая", "П")))
        self.put("АБМ__2.csv", fragment_rows(("b", 2, "вторая", "П")))
        self.put("АБМ__3.csv", fragment_rows(("a", 5, "третья", "П")))
        self.assertEqual(self.comments(self.load()), {"a": "третья", "b": "вторая"})

    def test_conflict_with_old_mark_no_longer_blocks_but_inside_one_file_still_does(self):
        self.put("АБМ__1.csv", fragment_rows(("a", 1, "x", "П")))
        self.put("АБМ__2.csv", fragment_rows(("a", 5, "x", "П")))
        self.assertEqual(self.load().ratings[0].mark, 5)
        self.put("АБМ__2.csv", fragment_rows(("a", 5, "x", "П"), ("a", 4, "x", "П")))
        with self.assertRaisesRegex(vs.SchemaError, "duplicate-fact-conflict"):
            self.load()

    def test_blank_mark_does_not_erase_filled_one(self):
        self.put("АБМ__1.csv", fragment_rows(("a", 3, "заполненная", "П")))
        self.put("АБМ__2.csv", fragment_rows(("a", "", "пустая", "П"), ("b", 5, "b", "П")))
        extract = self.load()
        self.assertEqual(self.comments(extract), {"a": "заполненная", "b": "b"})
        self.assertNotIn("import-fragments-overlap", extract.import_warnings)

    def test_other_sheet_is_not_an_overlap(self):
        self.put("АБМ.csv", fragment_rows(("a", 3, "x", "П")))
        self.put("Другой.csv", fragment_rows(("a", 3, "x", "П")))
        with self.assertRaisesRegex(vs.SchemaError, "duplicate-fact-conflict"):
            self.load()

    def test_fully_replaced_fragment_is_reported(self):
        self.put("АБМ__1.csv", fragment_rows(("a", 1, "x", "П"), ("b", "", "пустая", "П")))
        self.put("АБМ__2.csv", fragment_rows(("a", 5, "y", "П")))
        sheets = csv_workbook.directory_sheets(self.folder)
        extract = self.load()
        self.assertEqual([sheets[position][1].name for position in extract.dropped_fragments], ["АБМ__1.csv"])

    def test_newest_fragment_is_never_reported_as_replaced(self):
        self.put("АБМ__1.csv", fragment_rows(("a", 1, "x", "П")))
        self.put("АБМ__2.csv", fragment_rows(("b", "", "пустая", "П")))
        self.assertEqual(self.load().dropped_fragments, [])

    def test_directory_order_ignores_service_duplicates_and_noise(self):
        self.put("Справочник АБМ__старый.csv", DICTIONARY)
        self.put("АБМ__2.csv", fragment_rows(("a", 5, "x", "П")))
        self.put("АБМ__10.csv", fragment_rows(("b", 5, "x", "П")))
        self.put("~$АБМ.csv", b"")
        self.put("заметка.txt", b"")
        names = [path.name for _, path in csv_workbook.directory_sheets(self.folder)]
        self.assertEqual(names, ["АБМ__10.csv", "АБМ__2.csv", "Справочник АБМ__старый.csv"])

    def test_cache_key_follows_fragments(self):
        cache = self.root / "cache"
        self.put("АБМ__1.csv", fragment_rows(("a", 1, "первая", "П")))
        self.put("АБМ__2.csv", fragment_rows(("a", 5, "вторая", "П")))
        def parsed():
            with patch.object(vs, "read_extract", side_effect=vs.read_extract) as parse:
                return self.comments(self.load(cache_dir=cache)), parse.call_count
        self.assertEqual(parsed(), ({"a": "вторая"}, 1))
        self.assertEqual(parsed(), ({"a": "вторая"}, 0))
        # Те же байты с другими метками — другой порядок и другой результат.
        (self.folder / "АБМ__1.csv").rename(self.folder / "АБМ__3.csv")
        self.assertEqual(parsed(), ({"a": "первая"}, 1))
        self.put("АБМ__4.csv", fragment_rows(("a", 2, "четвёртая", "П")))
        self.assertEqual(parsed(), ({"a": "четвёртая"}, 1))
        (self.folder / "АБМ__4.csv").unlink()
        self.assertEqual(parsed(), ({"a": "первая"}, 1))

    def test_cache_hit_keeps_decimal_cells(self):
        cache = self.root / "cache"
        self.put("АБМ.csv", fragment_rows(("a", 5, "x", "П")))
        self.put("plan.csv", ";".join(vs.PLAN_COLUMNS).encode() + "\nАБМ;;2026-08-01;2026-08-31;4,25;4,85\n".encode())
        first = self.load(cache_dir=cache)
        with patch.object(vs, "read_extract", side_effect=AssertionError("книга разобрана повторно")):
            second = self.load(cache_dir=cache)
        self.assertEqual(second, first)
        self.assertIsInstance(second.plan[0].maximum, CsvNumber)
        self.assertEqual((float(second.plan[0].maximum), str(second.plan[0].maximum)), (4.85, "4,85"))

    # ── хранилище приложения ───────────────────────────────────────────

    def store_with(self, *files):
        store = SheetStore(self.root / "store")
        result = store.import_sheets([store.stage(name, [body]) for name, body in (("Справочник АБМ.csv", DICTIONARY), *files)])
        return store, result

    def ratings(self, store):
        manifest = json.loads((store.data_dir / "manifest.json").read_text(encoding="utf-8"))
        name = next(file["name"] for file in manifest["files"] if file["role"] == "ratings")
        return {row["voc_ccode"]: row["mark"] for row in json.loads((store.data_dir / name).read_text(encoding="utf-8"))}

    def test_replace_drops_codes_missing_from_new_file(self):
        """J-?: главное у «Заменить данные»: оценки, которых нет в новом файле (после переразметки), уходят из данных."""
        store, _ = self.store_with(("АБМ__1.csv", fragment_rows(("a", 1, "x", "П"), ("b", 2, "x", "П"))),
                                   ("АБМ__2.csv", fragment_rows(("c", 3, "x", "П"))))
        self.assertEqual(self.ratings(store), {"a": 1, "b": 2, "c": 3}, "positive control: три кода из двух частей")
        store.replace_sheet("АБМ", [store.stage("переразметка.csv", [fragment_rows(("a", 4, "y", "П"))])])
        self.assertEqual(self.ratings(store), {"a": 4})
        self.assertEqual([sheet["fragments"] for sheet in store.describe()["sheets"] if sheet["name"] == "АБМ"], [1])

    def test_replace_refuses_other_channel_by_name_and_by_column(self):
        """Лист НИБ задаёт канал строкам сам: файл АБМ на его месте молча стал бы данными НИБ."""
        store = SheetStore(self.root / "nib")
        nib = fragment_rows(("n", 5, "x", "П")).replace(";АБМ;".encode(), ";НИБ;".encode())
        store.import_sheets([store.stage(name, [body]) for name, body in (("Справочник НИБ.csv", DICTIONARY), ("НИБ.csv", nib))])
        manifest = (store.data_dir / "manifest.json").read_bytes()
        abm = fragment_rows(("a", 1, "x", "П"))
        for file in ("АБМ.csv", "переразметка.csv"):
            with self.subTest(file=file), self.assertRaises(ImportFailed) as failure:
                store.replace_sheet("НИБ", [store.stage(file, [abm])])
            self.assertEqual(failure.exception.errors[0]["code"], "replace-other")
            self.assertIn("АБМ", failure.exception.errors[0]["hint"])
        self.assertEqual((store.data_dir / "manifest.json").read_bytes(), manifest)
        self.assertEqual(len(list(store.sheets_dir.glob("*.csv"))), 2, "отказ не оставляет файлов")
        # Positive control: файл своего канала с нейтральным именем заменяет
        renewed = fragment_rows(("m", 4, "y", "П")).replace(";АБМ;".encode(), ";НИБ;".encode())
        store.replace_sheet("НИБ", [store.stage("переразметка.csv", [renewed])])
        self.assertEqual(set(self.ratings(store)), {"m"})

    def test_store_appends_and_new_upload_wins_regardless_of_label(self):
        store, _ = self.store_with(("АБМ__2026-11.csv", fragment_rows(("a", 1, "x", "П"), ("b", 2, "x", "П"))))
        result = store.import_sheets([store.stage("АБМ__2026-01.csv", [fragment_rows(("a", 5, "x", "П"))])])
        self.assertEqual(self.ratings(store), {"a": 5, "b": 2})
        self.assertIn("import-fragments-overlap", [warning["code"] for warning in result["warnings"]])
        sheet = next(sheet for sheet in result["sheets"] if sheet["name"] == "АБМ")
        self.assertEqual(sheet["fragments"], 2)
        self.assertEqual(len(result["sheets"]), 2)

    def test_repeat_of_whole_file_leaves_one_copy(self):
        body = fragment_rows(("a", 1, "x", "П"), ("b", 2, "x", "П"))
        store, _ = self.store_with(("АБМ.csv", body))
        before = len(list(store.sheets_dir.glob("*.csv")))
        for _ in range(3):
            result = store.import_sheets([store.stage("АБМ.csv", [body])])
        self.assertEqual(next(sheet for sheet in result["sheets"] if sheet["name"] == "АБМ")["fragments"], 1)
        self.assertEqual(len(list(store.sheets_dir.glob("*.csv"))), before)
        self.assertEqual(self.ratings(store), {"a": 1, "b": 2})

    def test_store_reports_missing_ratings_and_removes_them_only_on_confirmation(self):
        store, _ = self.store_with(("АБМ.csv", fragment_rows(("a", 5, "x", "П"), ("deleted", 2, "x", "П"))))
        result = store.import_sheets([store.stage("АБМ.csv", [fragment_rows(("a", 5, "x", "П"))])])
        self.assertEqual(self.ratings(store), {"a": 5, "deleted": 2}, "без подтверждения ничего не убрано")
        new_file = next(entry["file"] for entry in store.sheets()[::-1] if entry["name"] == "АБМ")
        self.assertEqual(result["missing"], [{"sheet": "АБМ", "files": [new_file], "from": "2026-08-01", "to": "2026-08-01", "count": 1}])
        pruned = store.prune_missing([new_file])
        self.assertEqual((pruned["pruned"], self.ratings(store)), (1, {"a": 5}))
        self.assertEqual([sheet["fragments"] for sheet in pruned["sheets"] if sheet["name"] == "АБМ"], [1], "опустевшая часть не копится")
        with self.assertRaises(ImportFailed, msg="второе нажатие: убирать уже нечего"):
            store.prune_missing([new_file])
        again = store.import_sheets([store.stage("АБМ__2.csv", [fragment_rows(("b", 4, "x", "П"))])])
        self.assertEqual(self.ratings(store), {"b": 4} | {"a": 5}, "исключение пережило следующую загрузку")
        self.assertEqual(again["missing"][0]["count"], 1, "a нет в новой части — снова кандидат, но не убран")

    def test_excluded_code_returns_when_newer_file_brings_it_back(self):
        store, _ = self.store_with(("АБМ.csv", fragment_rows(("a", 5, "x", "П"), ("back", 2, "x", "П"))))
        store.import_sheets([store.stage("АБМ.csv", [fragment_rows(("a", 5, "x", "П"))])])
        store.prune_missing([next(entry["file"] for entry in store.sheets()[::-1] if entry["name"] == "АБМ")])
        store.import_sheets([store.stage("АБМ.csv", [fragment_rows(("a", 5, "x", "П"), ("back", 3, "x", "П"))])])
        self.assertEqual(self.ratings(store), {"a": 5, "back": 3}, "исключение касается прежней части, не новой")

    def test_several_new_parts_of_one_sheet_count_each_missing_code_once_and_prune_together(self):
        store, _ = self.store_with(("АБМ.csv", fragment_rows(("a", 5, "x", "П"), ("deleted", 2, "x", "П"))))
        result = store.import_sheets([store.stage("АБМ__1.csv", [fragment_rows(("a", 4, "x", "П"))]),
                                      store.stage("АБМ__2.csv", [fragment_rows(("a", 3, "x", "П"))])])
        [missing] = result["missing"]
        self.assertEqual(missing["count"], 1, "код, которого нет в обеих частях, — одна оценка")
        self.assertEqual(missing["files"], [entry["file"] for entry in store.sheets() if entry.get("label") == "2"],
                         "часть 1 целиком заменена частью 2 и выпала из индекса")
        self.assertEqual(store.prune_missing(missing["files"])["pruned"], 1)
        self.assertEqual(self.ratings(store), {"a": 3})

    def test_parts_of_one_upload_never_remove_each_others_ratings(self):
        store, _ = self.store_with(("АБМ.csv", fragment_rows(("a", 5, "x", "П"), ("deleted", 2, "x", "П"))))
        result = store.import_sheets([store.stage("АБМ__2026-10.csv", [fragment_rows(("a", 4, "x", "П"))]),
                                      store.stage("АБМ__2026-11.csv", [fragment_rows(("b", 3, "x", "П"))])])
        [missing] = result["missing"]
        self.assertEqual((missing["count"], len(missing["files"])), (1, 2), "deleted — одна оценка на обе части; a из соседней части не в счёт")
        store.prune_missing(missing["files"])
        self.assertEqual(self.ratings(store), {"a": 4, "b": 3})

    def test_store_drops_exactly_the_replaced_fragment(self):
        store, _ = self.store_with(("АБМ__1.csv", fragment_rows(("a", 1, "x", "П"))),
                                   ("АБМ__2.csv", fragment_rows(("b", 2, "x", "П"))))
        store.import_sheets([store.stage("АБМ__3.csv", [fragment_rows(("a", 5, "x", "П"))])])
        self.assertEqual([entry["label"] for entry in store.sheets() if entry["name"] == "АБМ"], ["2", "3"])
        self.assertEqual(len(list(store.sheets_dir.glob("*.csv"))), 3)
        self.assertEqual(self.ratings(store), {"a": 5, "b": 2})

    def confluence_sync(self, store, *files):
        client = Confluence(self.root, store=store, fixed_url="https://wiki.invalid/page")
        bodies = dict(files)
        with patch.object(client, "_stream", side_effect=lambda name: [bodies[name]]):
            return client._import([(name, name) for name in bodies])

    def test_confluence_version_replaces_its_own_part(self):
        store = SheetStore(self.root / "store")
        self.confluence_sync(store, ("Справочник АБМ.csv", DICTIONARY), ("АБМ.csv", fragment_rows(("a", 1, "x", "П"), ("b", 2, "x", "П"))))
        self.confluence_sync(store, ("АБМ.csv", fragment_rows(("a", 5, "x", "П"))))
        self.assertEqual(self.ratings(store), {"a": 5})
        self.assertEqual(len([entry for entry in store.sheets() if entry["name"] == "АБМ"]), 1)

    def test_confluence_label_decides_which_part_is_newer(self):
        store = SheetStore(self.root / "store")
        self.confluence_sync(store, ("Справочник АБМ.csv", DICTIONARY), ("АБМ__2026-10.csv", fragment_rows(("a", 1, "октябрь", "П"))),
                             ("АБМ__2026-11.csv", fragment_rows(("a", 5, "ноябрь", "П"))))
        # Правка октября и догрузка задним числом не перекрывают ноябрь.
        self.confluence_sync(store, ("АБМ__2026-10.csv", fragment_rows(("a", 2, "октябрь", "П"), ("b", 3, "x", "П"))))
        self.confluence_sync(store, ("АБМ__2026-09.csv", fragment_rows(("a", 4, "сентябрь", "П"))))
        self.assertEqual(self.ratings(store), {"a": 5, "b": 3})
        self.assertEqual([entry["label"] for entry in store.sheets() if entry["name"] == "АБМ"], ["2026-10", "2026-11"])

    def test_one_upload_orders_fragments_by_label_and_rejects_same_label(self):
        store = SheetStore(self.root / "store")
        store.import_sheets([store.stage(name, [body]) for name, body in (
            ("АБМ__2.csv", fragment_rows(("a", 5, "x", "П"))), ("Справочник АБМ.csv", DICTIONARY),
            ("АБМ__1.csv", fragment_rows(("a", 1, "x", "П"), ("b", 1, "x", "П"))))])
        self.assertEqual(self.ratings(store), {"a": 5, "b": 1})
        with self.assertRaises(ImportFailed):
            SheetStore.check_names(["АБМ__1.csv", "АБМ__1.CSV"])
        with self.assertRaises(ImportFailed):
            SheetStore.check_names(["plan__1.csv", "plan__2.csv"])

    def test_channel_order_survives_fragments(self):
        other = fragment_rows(("n", 3, "x", "П")).replace("АБМ".encode(), "НИБ".encode())
        store = SheetStore(self.root / "store")
        store.import_sheets([store.stage(name, [body]) for name, body in (
            ("АБМ.csv", fragment_rows(("a", 1, "x", "П"))), ("НИБ.csv", other),
            ("Справочник АБМ.csv", DICTIONARY), ("Справочник НИБ.csv", DICTIONARY))])
        store.import_sheets([store.stage("АБМ.csv", [fragment_rows(("a", 5, "x", "П"))])])
        manifest = json.loads((store.data_dir / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["channels"], ["АБМ", "НИБ"])

    def test_broken_fragment_keeps_dashboard_and_remove_takes_all_parts(self):
        store, _ = self.store_with(("АБМ__1.csv", fragment_rows(("a", 1, "x", "П"), ("b", 2, "x", "П"))),
                                   ("АБМ__2.csv", fragment_rows(("a", 5, "x", "П"))))
        before = store.sheets()
        with self.assertRaises(ImportFailed):
            store.import_sheets([store.stage("АБМ__3.csv", [fragment_rows(("a", 9, "x", "П"))])])
        self.assertEqual((store.sheets(), self.ratings(store)), (before, {"a": 5, "b": 2}))
        other = fragment_rows(("z", 4, "x", "П")).replace("АБМ".encode(), "НИБ".encode())
        store.import_sheets([store.stage("НИБ.csv", [other]), store.stage("Справочник НИБ.csv", [DICTIONARY])])
        result = store.remove_sheet("АБМ")
        self.assertNotIn("АБМ", [sheet["name"] for sheet in result["sheets"]])
        self.assertEqual(self.ratings(store), {"z": 4})


class StoreTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workspace = tempfile.TemporaryDirectory()
        cls.sources = Path(cls.workspace.name) / "csv"
        cls.sources.mkdir()
        cls.paths = {path.stem: path for path in export_sample(cls.sources, "utf")}
        cls.imported = Path(cls.workspace.name) / "store"
        store = SheetStore(cls.imported)
        store.import_sheets([store.stage(path.name, [path.read_bytes()]) for path in cls.paths.values()])

    @classmethod
    def tearDownClass(cls):
        cls.workspace.cleanup()

    def setUp(self):
        self.root = tempfile.TemporaryDirectory()
        self.addCleanup(self.root.cleanup)
        shutil.copytree(self.imported, self.root.name, dirs_exist_ok=True)
        self.store = SheetStore(Path(self.root.name))
        self.manifest = (self.store.data_dir / "manifest.json").read_bytes()

    def stage(self, name, body):
        return self.store.stage(name, [body])

    def csv_files(self):
        return sorted(path.name for path in self.store.sheets_dir.glob("*.csv"))

    def test_partial_update_replaces_only_same_sheet(self):
        before = {entry["name"]: entry["file"] for entry in self.store.sheets()}
        result = self.store.import_sheets([self.stage("plan.csv", self.paths["plan"].read_bytes())])
        after = {entry["name"]: entry["file"] for entry in self.store.sheets()}
        self.assertEqual(len(result["sheets"]), len(before))
        self.assertNotEqual(after["plan"], before["plan"])
        self.assertEqual({name: file for name, file in after.items() if name != "plan"},
                         {name: file for name, file in before.items() if name != "plan"})
        self.assertEqual(len(self.csv_files()), len(before))

    def test_sheet_names_are_exact(self):
        """Служебный лист с другим регистром — подсказка про имя файла, а не «нет колонок» листа оценок."""
        for name, expected in (("PLAN.csv", "plan.csv"), ("справочник АБМ.csv", "Справочник АБМ.csv")):
            with self.subTest(name=name), self.assertRaises(ImportFailed) as failure:
                self.store.import_sheets([self.store.stage(name, [b"x\n"])])
            self.assertEqual(failure.exception.errors[0]["code"], "sheet-name")
            self.assertIn(f"«{expected}»", failure.exception.errors[0]["hint"])
        SheetStore.check_names(["plan.csv", "Справочник АБМ.csv", "АБМ.csv"])
        self.assertNotIn("PLAN", [entry["name"] for entry in self.store.sheets()])

    def test_broken_sheet_keeps_previous_dashboard(self):
        files = self.csv_files()
        with self.paths["АБМ"].open(encoding="utf-8-sig", newline="") as file:
            rows = list(csv.reader(file))
        mark = next(index for index, name in enumerate(rows[0]) if name in {"MARK1_VALUE", "mark1"})
        rows[1][mark] = "6"
        with tempfile.TemporaryFile("w+", encoding="utf-8", newline="") as file:
            csv.writer(file).writerows(rows)
            file.seek(0)
            body = file.read().encode("utf-8")
        with self.assertRaises(ImportFailed) as failure:
            self.store.import_sheets([self.stage("АБМ.csv", body)])
        self.assertIn("mark-range", [error["code"] for error in failure.exception.errors])
        self.assertEqual(self.csv_files(), files)
        self.assertEqual((self.store.data_dir / "manifest.json").read_bytes(), self.manifest)

    def test_upload_guards(self):
        with self.assertRaises(ImportFailed) as failure:
            self.stage("АБМ.xlsx", b"")
        self.assertEqual(failure.exception.errors[0]["code"], "not-csv")
        body = self.paths["plan"].read_bytes()
        with self.assertRaises(ImportFailed) as failure:
            self.store.import_sheets([self.stage("plan.csv", body), self.stage("plan.CSV", body)])
        self.assertEqual(failure.exception.errors[0]["code"], "duplicate-sheet")
        self.assertEqual(len(self.csv_files()), len(self.paths))

    def test_unreadable_csv_is_a_hint_not_a_crash(self):
        """Битый CSV — подсказка окну, без брошенных файлов и без смены дашборда."""
        files = self.csv_files()
        with self.assertRaises(ImportFailed) as failure:
            self.store.import_sheets([self.stage("plan.csv", b"\x00\x00;\n")])
        self.assertIn(failure.exception.errors[0]["code"], {"csv-read", "schema", "plan-rows"})
        self.assertEqual(self.csv_files(), files)
        self.assertEqual((self.store.data_dir / "manifest.json").read_bytes(), self.manifest)

    def test_short_dictionary_row_reads_like_openpyxl(self):
        """Строка справочника из одной ячейки: openpyxl добил бы её пустыми, CSV — тоже, без IndexError."""
        with self.paths["Справочник АБМ"].open("rb") as file:
            body = file.read() + "Только триггер\n".encode("utf-8")
        self.store.import_sheets([self.stage("Справочник АБМ.csv", body)])

    def test_pending_upload_survives_neighbour_import(self):
        """Загрузка, ещё не собранная, не теряет файл, когда соседняя закончилась раньше."""
        waiting = self.stage("plan.csv", self.paths["plan"].read_bytes())
        self.store.import_sheets([self.stage("labels.csv", self.paths["labels"].read_bytes())])
        self.assertTrue((self.store.sheets_dir / waiting["file"]).is_file())
        self.store.import_sheets([waiting])
        self.assertEqual(len(self.csv_files()), len(self.paths))

    def test_names_checked_before_body(self):
        with self.assertRaises(ImportFailed) as failure:
            SheetStore.check_names(["plan.csv", "отчёт.xlsx"])
        self.assertEqual(failure.exception.errors[0]["code"], "not-csv")
        with self.assertRaises(ImportFailed):
            SheetStore.check_names(["plan.csv", "plan.CSV"])

    def test_unknown_sheet_is_a_schema_error(self):
        with self.assertRaises(ImportFailed) as failure:
            self.store.import_sheets([self.stage("Лист1.csv", b"a;b\n1;2\n")])
        self.assertEqual(failure.exception.errors[0]["code"], "schema")

    def test_replace_channel_swaps_all_parts_in_place(self):
        """J-?: «Заменить данные АБМ» — один файл вместо всех частей листа, без удаления и повторной загрузки."""
        body = self.paths["АБМ"].read_bytes()
        # Часть из двух строк старый лист целиком не перекрывает — у листа остаются две части
        part = b"\n".join(body.split(b"\n")[:3]) + b"\n"
        self.store.import_sheets([self.stage("АБМ__часть.csv", part)])
        order = [entry["name"] for entry in self.store.sheets()]
        self.assertEqual(order.count("АБМ"), 2, "positive control: у листа две части")
        others = {entry["name"]: entry["file"] for entry in self.store.sheets() if entry["name"] != "АБМ"}
        result = self.store.replace_sheet("АБМ", [self.stage("АБМ переразметка.csv", body)])
        entries = self.store.sheets()
        self.assertEqual(result["replaced"], "АБМ")
        self.assertEqual([entry["name"] for entry in entries], [name for index, name in enumerate(order) if name != "АБМ" or order.index("АБМ") == index])
        self.assertEqual({entry["name"]: entry["file"] for entry in entries if entry["name"] != "АБМ"}, others)
        self.assertEqual([entry["label"] for entry in entries if entry["name"] == "АБМ"], [""])
        self.assertEqual(len(self.csv_files()), len(self.paths), "старые части удалены с диска")

    def test_broken_replacement_keeps_previous_channel(self):
        files, index = self.csv_files(), self.store.sheets()
        with self.paths["АБМ"].open(encoding="utf-8-sig", newline="") as file:
            rows = list(csv.reader(file))
        mark = next(index for index, name in enumerate(rows[0]) if name in {"MARK1_VALUE", "mark1"})
        rows[1][mark] = "6"
        with tempfile.TemporaryFile("w+", encoding="utf-8", newline="") as file:
            csv.writer(file).writerows(rows)
            file.seek(0)
            body = file.read().encode("utf-8")
        with self.assertRaises(ImportFailed) as failure:
            self.store.replace_sheet("АБМ", [self.stage("АБМ.csv", body)])
        self.assertIn("mark-range", [error["code"] for error in failure.exception.errors])
        self.assertEqual((self.csv_files(), self.store.sheets()), (files, index))
        self.assertEqual((self.store.data_dir / "manifest.json").read_bytes(), self.manifest)

    def test_replace_guards(self):
        body = self.paths["АБМ"].read_bytes()
        cases = (
            ("АБМ", ["АБМ.csv", "АБМ__2.csv"], "replace-one"),
            ("КИБ", ["КИБ.csv"], "replace-unknown"),
            ("plan", ["plan.csv"], "replace-unknown"),
            ("АБМ", ["НИБ.csv"], "replace-other"),
        )
        for channel, names, code in cases:
            with self.subTest(channel=channel, names=names), self.assertRaises(ImportFailed) as failure:
                self.store.replace_sheet(channel, [self.stage(name, body) for name in names])
            self.assertEqual(failure.exception.errors[0]["code"], code)
            self.assertEqual(len(self.csv_files()), len(self.paths), "отказ не оставляет файлов")
        self.assertEqual((self.store.data_dir / "manifest.json").read_bytes(), self.manifest)

    def test_remove_rebuilds_or_keeps_sheet(self):
        result = self.store.remove_sheet("insights")
        self.assertNotIn("insights", [sheet["name"] for sheet in result["sheets"]])
        manifest = (self.store.data_dir / "manifest.json").read_bytes()
        self.assertNotEqual(manifest, self.manifest)
        # Канал без справочника не собирается: лист остаётся, дашборд прежний.
        names = [entry["name"] for entry in self.store.sheets()]
        with self.assertRaises(ImportFailed) as failure:
            self.store.remove_sheet("Справочник АБМ")
        self.assertEqual(failure.exception.errors[0]["code"], "channel-sheet")
        self.assertEqual([entry["name"] for entry in self.store.sheets()], names)
        self.assertEqual((self.store.data_dir / "manifest.json").read_bytes(), manifest)

    def roles(self):
        return [file["name"].split(".")[0] for file in json.loads((self.store.data_dir / "manifest.json").read_text(encoding="utf-8"))["files"]]

    def drop_pins(self):
        """Данные прежней версии приложения: в манифесте нет файла пинов."""
        path = self.store.data_dir / "manifest.json"
        manifest = json.loads(path.read_text(encoding="utf-8"))
        manifest["files"] = [file for file in manifest["files"] if file["role"] != "pins"]
        path.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")

    def data_files(self):
        return {path.name: path.read_bytes() for path in self.store.data_dir.glob("*.json") if path.name != "manifest.json"}

    def test_pins_are_added_without_touching_other_data(self):
        before, files = json.loads(self.manifest), self.data_files()
        # Файл пинов остался на диске, а в манифест не попал: запись прервали — он не должен сойти за готовый
        self.drop_pins()
        self.assertNotIn("pins", self.roles(), "positive control: данные без пинов")
        self.store.ensure_pins()
        self.assertEqual(json.loads((self.store.data_dir / "manifest.json").read_text(encoding="utf-8")), before)
        self.assertEqual(self.data_files(), files)
        with patch.object(self.store, "_read", side_effect=AssertionError("пины уже есть, листы читать незачем")):
            self.store.ensure_pins()

    def test_no_pins_in_files_keeps_dashboard(self):
        self.drop_pins()
        manifest = (self.store.data_dir / "manifest.json").read_bytes()
        with patch("importer.read_extract", side_effect=AssertionError("без колонок пинов листы не разбираются")), \
                patch("importer.PIN_FIELDS", ("нет такой колонки",)), self.assertRaises(ImportFailed) as failure:
            self.store.ensure_pins()
        self.assertEqual(failure.exception.errors[0]["code"], "no-pins")
        with patch("importer.build_pins", return_value={"items": {}}), self.assertRaises(ImportFailed):
            self.store.ensure_pins()
        self.assertEqual((self.store.data_dir / "manifest.json").read_bytes(), manifest)


class TriggerQuotesTest(unittest.TestCase):
    """Кавычки в выгрузке и справочнике пишут по-разному: '…' и "…" — один триггер."""

    HEADER = "product;channel;operation\nПродукт;ABM;Операция\n"

    def setUp(self):
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.store = SheetStore(Path(workspace.name) / "store")

    def load(self, operation, dictionary, *extra):
        ratings = fragment_rows(("a", 5, "x", "П"), ("b", 4, "x", "П"), ("c", 3, "x", "П")).decode()
        lines = ratings.split("\n")
        lines[2] = lines[2].replace("Операция", operation)
        files = (("АБМ.csv", "\n".join(lines).encode()), ("Справочник.csv", (self.HEADER + dictionary).encode()), *extra)
        return self.store.import_sheets([self.store.stage(name, [body]) for name, body in files])

    def payload(self, role):
        manifest = json.loads((self.store.data_dir / "manifest.json").read_text(encoding="utf-8"))
        name = next(file["name"] for file in manifest["files"] if file["role"] == role)
        return json.loads((self.store.data_dir / name).read_text(encoding="utf-8"))

    def operations(self, code="b"):
        return next(row["operations"] for row in self.payload("ratings") if row["voc_ccode"] == code)

    def test_other_quotes_take_dictionary_spelling(self):
        for written in ("Раздел 'На подпись'", "Раздел «На подпись»", "Раздел “На подпись”", "Раздел „На подпись“"):
            with self.subTest(written=written):
                self.setUp()
                result = self.load(written, 'Подписи;ABM;"Раздел ""На подпись"""\n')
                self.assertEqual((result["rejected"], result["warnings"]), ([], []))
                self.assertEqual(self.operations(), ['Раздел "На подпись"'])
                self.assertEqual(set(self.payload("reference")["operations"]["АБМ"]), {"Операция", 'Раздел "На подпись"'})

    def test_multivalued_operation_collapses_spellings(self):
        self.load("\"Раздел 'А';Операция;Раздел «А»\"", 'Подписи;ABM;"Раздел ""А"""\n')
        self.assertEqual(self.operations(), ['Раздел "А"', "Операция"])

    def test_exact_spelling_wins_and_ambiguous_is_not_guessed(self):
        both = "Первый;ABM;Раздел 'А'\nВторой;ABM;Раздел «А»\n"
        self.assertEqual(self.load("Раздел 'А'", both)["warnings"], [])
        self.assertEqual(self.operations(), ["Раздел 'А'"])
        self.setUp()
        self.assertIn("import-unmapped", [item["code"] for item in self.load("Раздел „А“", both)["warnings"]])
        self.assertEqual(self.operations(), ["Раздел „А“"])

    def test_text_without_quotes_is_another_trigger(self):
        result = self.load("Раздел А", 'Подписи;ABM;"Раздел ""А"""\n')
        self.assertIn("import-unmapped", [item["code"] for item in result["warnings"]])

    def test_firings_take_dictionary_spelling(self):
        firing = lambda trigger, count: vs.FiringRow("АБМ", date(2026, 8, 1), "Бухгалтер", trigger, None, count)
        rows = vs.canonical_firings([firing("Раздел 'А'", 2), firing('Раздел "А"', 3), firing(None, 1)],
                                    {"АБМ": {'Раздел "А"': ("", "П")}})
        self.assertEqual([(row.trigger, row.count) for row in rows], [('Раздел "А"', 2), ('Раздел "А"', 3), (None, 1)])

    def test_labels_and_insights_follow_dictionary_spelling(self):
        dictionaries = {"АБМ": {'Раздел "А"': ("", "П")}}
        label = lambda row, code: vs.LabelRow(row, "trigger", code, "Подпись")
        self.assertEqual([row.code for row in vs.canonical_labels([label(2, "Раздел 'А'")], dictionaries)], ['Раздел "А"'])
        both = [label(2, "Раздел 'А'"), label(3, 'Раздел "А"')]
        self.assertEqual(vs.canonical_labels(both, dictionaries), both, "повтор подписи не создаётся")
        insight = lambda item, dimension="trigger": vs.InsightRow(2, date(2026, 8, 1), "АБМ", "voc", dimension, item, 1, "к", "low")
        self.assertEqual([row.item for row in vs.canonical_insights([insight("Раздел 'А'"), insight("Раздел 'А'", "product")], dictionaries)],
                         ['Раздел "А"', "Раздел 'А'"])
        both = [insight("Раздел 'А'"), insight('Раздел "А"')]
        self.assertEqual(vs.canonical_insights(both, dictionaries), both, "повтор ответа не создаётся")

    def test_unmapped_triggers_are_listed_by_channel(self):
        result = self.load("\"Новый 'раз';Новый два\"", "")
        self.assertEqual([item["code"] for item in result["warnings"]], ["import-unmapped", "import-unmapped-list"])
        self.assertEqual(result["warnings"][1]["hint"], "Нет в справочнике АБМ: «Новый 'раз'»; «Новый два».")

    def test_long_unmapped_list_is_cut(self):
        result = self.load('"' + ";".join(f"Новый {index:02}" for index in range(12)) + '"', "")
        hint = result["warnings"][1]["hint"]
        self.assertIn("«Новый 09» и ещё 2.", hint)
        self.assertNotIn("Новый 10", hint)

    def test_unclosed_quote_rejects_sheet_instead_of_losing_rows(self):
        with self.assertRaises(ImportFailed) as failure:
            self.load('"Новый', "")
        self.assertIn("Файл «АБМ», строка 3: не закрыта кавычка", failure.exception.errors[0]["hint"])

    def test_unclosed_quote_keeps_other_sheets(self):
        broken = fragment_rows(("n", 5, "x", "П"), ("m", 4, "x", "П")).replace("Операция".encode(), '"Операция'.encode(), 1)
        result = self.load("Операция", "", ("НИБ.csv", broken))
        self.assertEqual(result["rejected_files"], ["НИБ.csv"])
        self.assertIn("не закрыта кавычка", result["rejected"][0]["hint"])
        self.assertEqual(len(self.payload("ratings")), 3)


class SwallowedRowsTest(unittest.TestCase):
    """Незакрытая кавычка склеивает строки; обычная многострочная ячейка — нет."""

    def rows(self, text):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "АБМ.csv"
            path.write_text(text, encoding="utf-8", newline="")
            return list(csv_workbook.CsvSheet("АБМ", path).iter_rows())

    WIDE = "a;b;c;d;e;f;g;h\n"

    def test_swallowed_rows_are_found(self):
        for title, text in {
            "до конца файла": 'a;b;c;d\n1;"x;2;3\n4;y;5;6\n',
            "последняя строка без перевода": 'a;b;c;d\n1;"x;2;3',
            "последняя колонка": 'a;b;c;d\n1;2;3;"x\n4;5;6;y\n',
            "закрыта в той же колонке ниже": 'a;b;c;d\n1;"x;2;3\n4;"y";5;6\n7;z;8;9\n',
            "закрыта в колонке правее": 'a;b;c;d\n1;"x;2;3\n4;y;5;"z"\n7;z;8;9\n',
            "закрыта в колонке левее": 'a;b;c;d\n1;2;"x;3\n4;"y";5;6\n7;z;8;9\n',
            "закрыта чужой ячейкой с разделителем": 'a;b;c;d\n1;"x;2;3\n4;"y; z";5;6\n7;z;8;9\n',
            "закрыта чужой многострочной ячейкой": 'a;b;c;d\n1;"x;2;3\n4;"y\nz";5;6\n7;z;8;9\n',
            "закрыта кавычкой в конце чужого текста": self.WIDE + '1;"x;2;3;4;5;6;7\n8;экран 5";2;3;4;5;6;7\n',
            "чужая ячейка начинается с переноса": self.WIDE + '1;"x;3;4;5;6;7;8\n2;"\ny";3;4;5;6;7;8\n',
            "чужая ячейка начинается с разделителя": self.WIDE + '1;"x;3;4;5;6;7;8\n2;"; y";3;4;5;6;7;8\n',
            "последняя колонка, ниже чужая многострочная": 'a;b;c;d\n1;2;3;"x\n4;"y\nz";5;6\n7;z;8;9\n',
            "CRLF": 'a;b;c;d\r\n1;"x;2;3\r\n4;y;5;6\r\n',
            "CR": 'a;b;c;d\r1;"x;2;3\r4;"y";5;6\r7;z;8;9\r',
        }.items():
            with self.subTest(title), self.assertRaises(vs.SchemaError) as failure:
                self.rows(text)
            self.assertIn("незакрытая кавычка, строка 2", str(failure.exception))

    def test_valid_rows_pass(self):
        for title, text in {
            "многострочная": 'a;b;c;d\n1;"x\ny";2;3\n',
            "многострочная с разделителем": 'a;b;c;d\n1;"x; y\nz; w";2;3\n',
            "многострочная в последней колонке": 'a;b;c;d\n1;2;3;"x\ny; z"\n',
            "описание аварии с запятыми": 'a,b,c,d,e\n1,2,3,4,"x\ny, z, w, v, u"\n',
            "три колонки с запятыми": 'a,b,c\n1,"yes, but\nno, not",3\n',
            "широкая с разделителями": self.WIDE + '1;2;"x; y\nz; w; v";4;5;6;7;8\n',
            "кавычка в середине": 'a;b;c;d\n1;x "y;2;3\n4;y;5;6\n',
            "текст после кавычки": 'a;b;c;d\n1;"x" y;2;3\n4;y;5;6\n',
            "неудвоенные кавычки в многострочной": 'a;b;c;d\n1;"x\ny "z" w";2;3\n4;y;5;6\n',
            "удвоенные кавычки": 'a;b;c;d\n1;"x ""y""";2;3\n',
            "короткая последняя строка": 'a;b;c;d\n1;"x; y; z"\n',
        }.items():
            with self.subTest(title):
                self.assertGreaterEqual(len(self.rows(text)), 2)

    def test_part_is_named_by_file(self):
        with tempfile.TemporaryDirectory() as folder:
            store = SheetStore(Path(folder) / "store")
            body = fragment_rows(("a", 5, "x", "П")).replace("Операция".encode(), '"Операция'.encode())
            with self.assertRaises(ImportFailed) as failure:
                store.import_sheets([store.stage("АБМ__2026-10.csv", [body]), store.stage("Справочник АБМ.csv", [DICTIONARY])])
        self.assertIn("Файл «АБМ__2026-10», строка 2", failure.exception.errors[0]["hint"])

    def test_broken_header_is_refused_not_crashed(self):
        with tempfile.TemporaryDirectory() as folder:
            store = SheetStore(Path(folder) / "store")
            store.import_sheets([store.stage("Справочник АБМ.csv", [DICTIONARY]), store.stage("АБМ.csv", [fragment_rows(("a", 5, "x", "П"))])])
            staged = [store.stage("Справочник.csv", ['product;channel;"operation\nП;ABM;Операция'.encode()])]
            with self.assertRaises(ImportFailed) as failure:
                store.import_sheets(staged)
        self.assertIn("Файл «Справочник», строка 1: не закрыта кавычка", failure.exception.errors[0]["hint"])

    def test_sheet_accepted_before_the_check_warns_and_can_be_replaced(self):
        with tempfile.TemporaryDirectory() as folder:
            store = SheetStore(Path(folder) / "store")
            load = lambda *files: store.import_sheets([store.stage(name, [body]) for name, body in files])
            good = fragment_rows(("a", 5, "x", "П"), ("b", 4, "x", "П"), ("c", 3, "x", "П"))
            broken = good.replace("b;2026-08-01;;АБМ;СБ;".encode(), 'b;2026-08-01;;АБМ;СБ;"'.encode())
            with patch.object(csv_workbook, "swallows_rows", return_value=False):
                load(("Справочник АБМ.csv", DICTIONARY), ("АБМ.csv", broken))
            result = load(("Справочник АБМ.csv", DICTIONARY))
            self.assertEqual(result["rejected"], [])
            self.assertIn("«АБМ», строка 3", next(item["hint"] for item in result["warnings"] if item["code"] == "import-swallowed-rows"))
            added = load(("АБМ.csv", good))
            self.assertNotIn("import-swallowed-rows", [item["code"] for item in added["warnings"]], "битая часть вытеснена")
            replaced = store.replace_sheet("АБМ", [store.stage("АБМ.csv", [good])])
            self.assertNotIn("import-swallowed-rows", [item["code"] for item in replaced["warnings"]])


if __name__ == "__main__":
    unittest.main()
