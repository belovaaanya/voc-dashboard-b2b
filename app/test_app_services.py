"""Регрессии служб приложения: обновление, Confluence, обратная связь (docs/desktop-app.md).

Сеть подменена: GitHub, Confluence и приёмник отзывов — заглушки, проверяется
поведение приложения на их ответах, включая отказы.
"""

import hashlib
import io
import json
import shutil
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock
import zipfile
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "app"), str(ROOT / "tools")]

import updater  # noqa: E402
from confluence import Confluence, parse_page_url  # noqa: E402
from feedback import Feedback, clean  # noqa: E402
from importer import ImportFailed  # noqa: E402

CSV_DIR = None


def unlink_when_released(path, timeout=5.0, pause=0.02):
    """Клиент получает ответ раньше, чем поток сервера закрывает файл, а Windows не удаляет открытый файл."""
    deadline = time.monotonic() + timeout
    while True:
        try:
            path.unlink()
            return
        except PermissionError:
            if time.monotonic() >= deadline:
                raise
            time.sleep(pause)


def release(tag="desktop-v1.4.0", body=b"zip", platform_asset="VOC-Dashboard-macOS.zip"):
    return {
        "tag_name": tag,
        "body": "Что нового",
        "assets": [{"name": platform_asset, "browser_download_url": "https://example.test/a.zip", "size": len(body),
                    "digest": "sha256:" + hashlib.sha256(body).hexdigest()}],
    }


class VersionTest(unittest.TestCase):
    def test_compare_versions(self):
        self.assertTrue(updater.is_newer("1.4.0", "1.3.9"))
        self.assertFalse(updater.is_newer("1.4.0", "1.4.0"))
        self.assertTrue(updater.is_newer("1.10.0", "1.9.0"), "версии сравниваются числами, не строками")
        self.assertFalse(updater.is_newer("2.0.0", "dev"), "dev-сборка не предлагает обновлений")

    def test_release_needs_own_platform_asset(self):
        self.assertEqual(updater.release_info(release(), "darwin")["version"], "1.4.0")
        self.assertIsNone(updater.release_info(release(), "win32"))
        self.assertIsNone(updater.release_info(release(tag="v1.4.0"), "darwin"))


class UpdaterTest(unittest.TestCase):
    def setUp(self):
        self.work = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.work, True)
        self.version = updater.VERSION
        updater.VERSION = "1.3.0"
        self.addCleanup(setattr, updater, "VERSION", self.version)

    def archive(self, platform):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as bundle:
            bundle.writestr("VOC Dashboard.exe", b"new exe")
        return buffer.getvalue()

    def updater(self, body, digest_body=None, platform="win32", fail=False):
        info = release(body=digest_body if digest_body is not None else body, platform_asset=updater.ASSETS[platform])

        def fetch(url, accept):
            if fail:
                raise URLError("offline")
            return json.dumps(info).encode() if url == updater.LATEST_URL else body
        return updater.Updater(self.work, fetch=fetch, platform=platform)

    def test_check_offers_newer_release_and_survives_offline(self):
        self.assertEqual(self.updater(b"x").check(force=True)["available"]["version"], "1.4.0")
        self.assertIsNone(self.updater(b"x", fail=True).check(force=True)["available"])

    def test_checksum_mismatch_stops_download(self):
        candidate = self.updater(self.archive("win32"), digest_body=b"other")
        candidate.check(force=True)
        with self.assertRaises(updater.UpdateError) as failure:
            candidate.download()
        self.assertEqual(failure.exception.args[0], "checksum")

    def test_windows_replace_keeps_backup_and_swaps(self):
        candidate = self.updater(self.archive("win32"))
        candidate.check(force=True)
        new = candidate.download()
        current = self.work / "app" / "VOC Dashboard.exe"
        current.parent.mkdir()
        current.write_bytes(b"old exe")
        candidate.replace(new, current)
        self.assertEqual(current.read_bytes(), b"new exe")
        self.assertEqual(Path(f"{current}.old").read_bytes(), b"old exe")

    def test_mac_replace_rolls_back_on_failure(self):
        candidate = updater.Updater(self.work, fetch=lambda *_: b"", platform="darwin")
        (self.work / "update").mkdir()
        current = self.work / "Applications" / "VOC Dashboard.app"
        (current / "Contents").mkdir(parents=True)
        (current / "Contents" / "old").write_text("old")
        missing = self.work / "nowhere.app"
        with self.assertRaises(Exception):
            candidate.replace(missing, current)
        self.assertTrue((current / "Contents" / "old").is_file(), "прежняя версия вернулась на место")

    def test_release_without_checksum_is_refused(self):
        candidate = self.updater(self.archive("win32"))
        candidate.check(force=True)
        candidate.available["sha256"] = None
        with self.assertRaises(updater.UpdateError) as failure:
            candidate.download()
        self.assertEqual(failure.exception.args[0], "checksum")

    def test_mac_install_outside_applications_is_refused_with_clear_code(self):
        """Приложение из «Загрузок»: обновление не начинается и не скачивает архив — окно просит перенести его в «Программы»."""
        fetched = []
        candidate = updater.Updater(self.work, fetch=lambda url, accept: fetched.append(url) or self.archive("darwin"), platform="darwin")
        candidate.available = {"version": "9.9.9", "url": "https://example.test/a.zip", "sha256": "0", "notes": "", "size": 1}
        candidate.state = "available"
        downloads = Path("/Users/someone/Downloads/VOC Dashboard.app")
        original = updater.installed_path
        updater.installed_path = lambda: downloads
        try:
            with self.assertRaises(updater.UpdateError) as failure:
                candidate.install(lambda path: None)
        finally:
            updater.installed_path = original
        self.assertEqual(failure.exception.args[0], "outside-applications")
        self.assertEqual(fetched, [], "архив не скачивается")
        self.assertEqual(candidate.status()["state"], "available", "обновление остаётся доступным")
        from voc_desktop import UPDATE_HINTS
        self.assertIn("папку «Программы»", UPDATE_HINTS["outside-applications"])
        self.assertTrue(updater.in_applications(Path("/Applications/VOC Dashboard.app")), "positive control")
        self.assertTrue(updater.in_applications(Path("/Users/someone/Applications/VOC Dashboard.app"), Path("/Users/someone")))
        self.assertTrue(updater.in_applications(Path("/Applications/Tools/VOC Dashboard.app")), "подпапка «Программ» — тоже можно")
        self.assertFalse(updater.in_applications(Path("/Volumes/VOC Dashboard/VOC Dashboard.app")), "с образа DMG — нельзя")
        self.assertFalse(updater.in_applications(Path("/Users/someone/Desktop/VOC Dashboard.app"), Path("/Users/someone")))

    def test_install_outside_bundle_is_refused(self):
        candidate = self.updater(b"x")
        candidate.check(force=True)
        with self.assertRaises(updater.UpdateError) as failure:
            candidate.install(lambda path: None)
        self.assertEqual(failure.exception.args[0], "not-installed")
        self.assertEqual(candidate.status()["state"], "available")


class FakeResponse:
    def __init__(self, body, content_type="application/json"):
        self.body, self.headers = body, {"Content-Type": content_type}

    def read(self, size=-1):
        body, self.body = (self.body, b"") if size < 0 else (self.body[:size], self.body[size:])
        return body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class ConfluenceTest(unittest.TestCase):
    BASE = "https://confluence.example.test"

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.requests = []

    def client(self, routes):
        def opener(request: Request):
            self.requests.append(request)
            answer = routes.get(request.full_url)
            if answer is None:
                raise HTTPError(request.full_url, 404, "nf", {}, None)
            if isinstance(answer, Exception):
                raise answer
            return answer
        return Confluence(self.dir, opener=opener)

    def test_page_links(self):
        self.assertEqual(parse_page_url(f"{self.BASE}/pages/viewpage.action?pageId=42"), {"base": self.BASE, "id": "42"})
        self.assertEqual(parse_page_url(f"{self.BASE}/confluence/display/VOC/Выгрузка+VOC")["title"], "Выгрузка VOC")
        self.assertEqual(parse_page_url(f"{self.BASE}/confluence/display/VOC/X")["base"], f"{self.BASE}/confluence")
        self.assertEqual(parse_page_url(f"{self.BASE}/wiki/spaces/VOC/pages/77/Title")["id"], "77")
        with self.assertRaises(ImportFailed) as failure:
            parse_page_url("http://confluence.bank.test/pages/viewpage.action?pageId=1")
        self.assertEqual(failure.exception.errors[0]["code"], "confluence-https", "токен по http не уходит")
        for bad in ("", "confluence", f"{self.BASE}/x/AbC"):
            with self.subTest(bad=bad), self.assertRaises(ImportFailed):
                parse_page_url(bad)

    def test_download_links(self):
        from confluence import download_url
        self.assertEqual(download_url(f"{self.BASE}/confluence", "/download/a.csv"), f"{self.BASE}/confluence/download/a.csv")
        self.assertEqual(download_url(f"{self.BASE}/confluence", "/confluence/download/a.csv"), f"{self.BASE}/confluence/download/a.csv")
        self.assertEqual(download_url(self.BASE, "/download/a.csv"), f"{self.BASE}/download/a.csv")
        self.assertEqual(download_url(self.BASE, "https://files.test/a.csv"), "https://files.test/a.csv")

    PAGE = f"{BASE}/pages/viewpage.action?pageId=42"
    LISTING = f"{BASE}/rest/api/content/42/child/attachment?expand=version&limit=200"
    USER = f"{BASE}/rest/api/user/current"
    SECRET = "JSESSIONID=secret"

    def attachments(self, **versions):
        return FakeResponse(json.dumps({"results": [
            {"id": name, "title": f"{name}.csv", "version": {"number": number}, "_links": {"download": f"/download/{name}.csv"}}
            for name, number in versions.items()
        ] + [{"id": "s", "title": "схема.png", "_links": {"download": "/download/s.png"}}]}).encode())

    def synced(self, routes, session=None, store=None):
        """Клиент с подменённой сетью: ответ на адрес — объект или функция от запроса (ответ повторяется)."""
        def opener(request: Request):
            self.requests.append(request)
            answer = routes.get(request.full_url)
            if callable(answer):
                answer = answer(request)
            if answer is None:
                raise HTTPError(request.full_url, 404, "nf", {}, None)
            if isinstance(answer, Exception):
                raise answer
            return answer
        store = store or FakeStore()
        client = Confluence(self.dir, opener=opener, session=session, store=store, fixed_url=self.PAGE)
        client.configure(True)
        return client, store

    def user_route(self):
        return lambda request: FakeResponse(json.dumps(
            {"type": "known" if request.get_header("Cookie") == self.SECRET else "anonymous"}).encode())

    def test_background_check_without_session_asks_for_login(self):
        session = FakeSession(None)
        client, store = self.synced({self.USER: self.user_route()}, session)
        client.sync()
        self.assertEqual(session.calls, [False], "фоновая проверка не показывает окно входа")
        self.assertEqual(client.describe()["state"], "login")
        self.assertEqual(store.imported, [])

    def test_login_downloads_csv_and_never_stores_the_session(self):
        routes = {self.USER: self.user_route(), self.LISTING: lambda _: self.attachments(АБМ=1),
                  f"{self.BASE}/download/АБМ.csv": lambda _: FakeResponse(b"a;b\n", "text/csv")}
        session = FakeSession(self.SECRET)
        client, store = self.synced(routes, session)
        client.sync(interactive=True)
        self.assertEqual(session.calls, [True])
        self.assertEqual(store.imported, [[("АБМ.csv", b"a;b\n")]])
        state = client.describe()
        self.assertEqual((state["state"], state["revision"], state["enabled"]), ("ok", 1, True))
        self.assertNotIn("secret", (self.dir / "confluence.json").read_text(encoding="utf-8"))
        self.assertNotIn("secret", json.dumps(state))

    def test_only_changed_attachments_are_downloaded(self):
        answers = {"listing": self.attachments(a=1, b=1)}
        routes = {self.USER: self.user_route(), self.LISTING: lambda _: answers["listing"],
                  f"{self.BASE}/download/a.csv": lambda _: FakeResponse(b"A", "text/csv"),
                  f"{self.BASE}/download/b.csv": lambda _: FakeResponse(b"B", "text/csv")}
        client, store = self.synced(routes, FakeSession(self.SECRET))
        client.sync()
        self.assertEqual(store.imported, [[("a.csv", b"A"), ("b.csv", b"B")]])
        answers["listing"] = self.attachments(a=1, b=1)
        client.sync()
        self.assertEqual(len(store.imported), 1, "без изменений нечего качать")
        self.assertEqual(client.revision, 1, "страница дашборда не предлагает «новые данные»")
        answers["listing"] = self.attachments(a=1, b=2)
        client.sync()
        self.assertEqual(store.imported[-1], [("b.csv", b"B")])
        answers["listing"] = self.attachments(a=1, b=2)
        client.sync(force=True)
        self.assertEqual(store.imported[-1], [("a.csv", b"A"), ("b.csv", b"B")], "«Загрузить сейчас» — все вложения")

    def test_rejected_set_is_not_downloaded_again_until_it_changes(self):
        answers = {"listing": self.attachments(a=1)}
        routes = {self.USER: self.user_route(), self.LISTING: lambda _: answers["listing"],
                  f"{self.BASE}/download/a.csv": lambda _: FakeResponse(b"A", "text/csv")}
        store = FakeStore(fail=ImportFailed([{"code": "schema", "hint": "Нет колонки"}]))
        client, store = self.synced(routes, FakeSession(self.SECRET), store)
        client.sync()
        self.assertEqual((client.describe()["state"], client.describe()["hints"]), ("invalid", ["Нет колонки"]))
        attempts = store.attempts
        answers["listing"] = self.attachments(a=1)
        client.sync()
        self.assertEqual(store.attempts, attempts)
        self.assertEqual(client.describe()["state"], "invalid", "причина остаётся видна")
        answers["listing"] = self.attachments(a=2)
        client.sync()
        self.assertEqual(store.attempts, attempts + 1)

    def test_rejected_attachment_is_retried_and_accepted_one_stays_loaded(self):
        answers = {"listing": self.attachments(a=1, b=1)}
        routes = {self.USER: self.user_route(), self.LISTING: lambda _: answers["listing"],
                  f"{self.BASE}/download/a.csv": lambda _: FakeResponse(b"A", "text/csv"),
                  f"{self.BASE}/download/b.csv": lambda _: FakeResponse(b"B", "text/csv")}
        client, store = self.synced(routes, FakeSession(self.SECRET), PartialStore("b.csv"))
        revision = client.describe()["revision"]
        client.sync()
        self.assertEqual((client.describe()["state"], client.describe()["hints"]), ("ok", ["Лист «b»: нет колонки"]))
        self.assertEqual(client.describe()["revision"], revision + 1, "принятые листы показываются сразу")
        attempts = store.attempts
        answers["listing"] = self.attachments(a=1, b=1)
        client.sync()
        self.assertEqual(store.attempts, attempts, "тот же набор не качается заново")
        self.assertEqual(client.describe()["hints"], ["Лист «b»: нет колонки"], "причина остаётся видна")
        store.refused = ""
        answers["listing"] = self.attachments(a=1, b=2)
        client.sync()
        self.assertEqual(store.imported[-1], [("b.csv", b"B")], "новая версия отклонённого проверяется, принятое не качается")
        self.assertEqual(client.describe()["hints"], [])

    def test_failures_name_the_cause(self):
        for answer, state in ((HTTPError(self.LISTING, 403, "denied", {}, None), "denied"),
                              (FakeResponse(b"<html>login</html>", "text/html"), "login")):
            with self.subTest(state=state):
                client, _ = self.synced({self.USER: self.user_route(), self.LISTING: answer}, FakeSession(self.SECRET))
                client.sync()
                self.assertEqual(client.describe()["state"], state)
                client._update(status={})

    def test_offline_opens_no_window(self):
        session = FakeSession(self.SECRET)
        client, _ = self.synced({self.USER: URLError("vpn")}, session)
        client.sync(interactive=True)
        self.assertEqual((client.describe()["state"], session.calls), ("offline", []))

    def test_anonymous_session_is_not_a_login(self):
        session = FakeSession("JSESSIONID=anon")
        client, _ = self.synced({self.USER: self.user_route()}, session)
        client._cookie = "JSESSIONID=anon"
        client.sync()
        self.assertEqual(session.calls, [False], "куки анонимного посетителя — ещё не вход")

    def test_no_window_outside_the_app(self):
        client, _ = self.synced({self.USER: self.user_route()})
        client.sync(interactive=True)
        self.assertEqual(client.describe()["hints"], ["Вход в Confluence работает только в окне приложения."])

    def test_proxy_refusal_before_login_is_not_a_login(self):
        session = FakeSession(self.SECRET)
        client, _ = self.synced({self.USER: HTTPError(self.USER, 403, "denied", {}, None)}, session)
        client.sync(interactive=True)
        self.assertEqual((client.describe()["state"], session.calls), ("login", [True]))

    def test_failed_settings_write_does_not_stick_on_checking(self):
        client, _ = self.synced({self.USER: self.user_route()}, FakeSession(None))
        client._update = lambda **fields: (_ for _ in ()).throw(PermissionError("locked"))
        with self.assertRaises(PermissionError):
            client.sync()
        self.assertNotEqual(client.describe()["state"], "checking")

    def test_old_credentials_are_erased(self):
        (self.dir / "confluence.json").write_text(json.dumps({"url": self.PAGE, "login": "me@bank", "token": "secret", "enabled": True}))
        client = Confluence(self.dir, fixed_url="")
        self.assertEqual(client.settings(), {"url": self.PAGE, "enabled": True})
        self.assertNotIn("secret", (self.dir / "confluence.json").read_text(encoding="utf-8"))

    def test_off_without_a_link(self):
        client = Confluence(self.dir, fixed_url="")
        self.assertFalse(client.describe()["available"])
        with self.assertRaises(ImportFailed):
            client.configure(True)
        self.assertTrue(Confluence(self.dir, fixed_url=self.PAGE).describe()["available"])

    def test_foreign_hosts_never_get_the_session(self):
        listing = {"_links": {"base": "http://evil.test/confluence"}, "results": [
            {"id": "a", "title": "АБМ.csv", "_links": {"download": "https://evil.test/a.csv"}}]}
        client, store = self.synced({self.USER: self.user_route(), self.LISTING: lambda _: FakeResponse(json.dumps(listing).encode())},
                                    FakeSession(self.SECRET))
        client.sync()
        self.assertEqual(client.describe()["state"], "denied")
        self.assertEqual(store.imported, [])
        self.assertTrue(all(request.full_url.startswith(self.BASE) for request in self.requests))

    def test_redirect_to_another_host_does_not_carry_the_session(self):
        """Настоящий urllib: перенаправление на вход SSO — отказ, а не запрос с куками на чужой хост."""
        import http.server
        seen = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                seen.append((self.server.server_address[1], self.path, self.headers.get("Cookie")))
                self.send_response(302)
                self.send_header("Location", f"http://localhost:{self.server.server_address[1]}/sso/login")
                self.end_headers()
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        session = FakeSession(None)
        client = Confluence(self.dir, session=session, store=FakeStore(),
                            fixed_url=f"http://127.0.0.1:{server.server_address[1]}/pages/viewpage.action?pageId=42")
        client._cookie = self.SECRET
        client.sync()
        self.assertEqual(client.describe()["state"], "login")
        self.assertEqual([path for _, path, _ in seen if path.startswith("/sso")], [], "по перенаправлению запроса нет")


class FakeSession:
    """Окно входа: `cookie` — сессия после окна; проверка `check` — настоящая."""

    def __init__(self, cookie):
        self.cookie, self.calls = cookie, []

    def cookies(self, url, check, interactive):
        self.calls.append(interactive)
        return self.cookie if self.cookie and check(self.cookie) else None


class FakeStore:
    def __init__(self, fail=None):
        self.fail, self.imported, self.attempts = fail, [], 0

    def check_names(self, names):
        pass

    def stage(self, name, chunks):
        return (name, b"".join(chunks))

    def discard(self, staged):
        pass

    def import_sheets(self, staged, *, versioned=False):
        self.attempts += 1
        if self.fail:
            raise self.fail
        self.imported.append(staged)
        return {"warnings": []}


class PartialStore(FakeStore):
    """Хранилище, отклоняющее один файл, как `SheetStore` при сломанном листе."""

    def __init__(self, refused):
        super().__init__()
        self.refused = refused

    def import_sheets(self, staged, *, versioned=False):
        result = super().import_sheets(staged, versioned=versioned)
        if not any(name == self.refused for name, _ in staged):
            return result
        return {**result, "rejected": [{"code": "schema", "hint": "Лист «b»: нет колонки"}], "rejected_files": [self.refused]}


class FeedbackTest(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)

    def test_clean_keeps_only_known_fields(self):
        record = clean({"comment": " ок ", "contact": "x", "rows": [1], "context": {
            "url_state": "?channel=АБМ", "secret": "no", "actions": [{"at": "1", "action": "a", "detail": "b", "extra": 1}] * 80}})
        self.assertEqual(record["comment"], "ок")
        self.assertNotIn("rows", record)
        self.assertNotIn("secret", record["context"])
        self.assertEqual(len(record["context"]["actions"]), 50)
        self.assertNotIn("extra", record["context"]["actions"][0])
        with self.assertRaises(ValueError):
            clean({"comment": "  "})

    def test_offline_feedback_waits_and_retries(self):
        online = {"up": False}
        sent = []

        def post(body):
            if not online["up"]:
                raise URLError("no google")
            sent.append(json.loads(body))
        feedback = Feedback(self.dir, post=post, url="https://script.example.test")
        self.assertEqual(feedback.send({"comment": "первый"}), {"sent": False, "pending": 1})
        self.assertEqual(feedback.send({"comment": "второй"}), {"sent": False, "pending": 2})
        online["up"] = True
        self.assertEqual(feedback.retry(), 0)
        self.assertEqual([item["comment"] for item in sent], ["первый", "второй"])
        self.assertFalse((self.dir / "feedback-outbox.jsonl").exists())

    def test_rejected_and_corrupt_records_do_not_block_queue(self):
        from feedback import Rejected
        (self.dir / "feedback-outbox.jsonl").write_text('{"comment": "a"}\nне json\n{"comment": "b"}\n', encoding="utf-8")
        answers = iter([Rejected("rate-limit"), None])

        def post(body):
            answer = next(answers)
            if answer:
                raise answer
        self.assertEqual(Feedback(self.dir, post=post, url="https://script.example.test").retry(), 0)

    def test_disabled_without_url(self):
        feedback = Feedback(self.dir, url="")
        self.assertFalse(feedback.enabled)
        self.assertEqual(feedback.send({"comment": "x"})["sent"], False)


class ServerTest(unittest.TestCase):
    """Маршруты приложения через настоящий HTTP-сервер: чужой Origin, JSON-тело, ответ окну."""

    @classmethod
    def setUpClass(cls):
        import voc_desktop
        from importer import SheetStore

        cls.dir = Path(tempfile.mkdtemp())
        cls.server = voc_desktop.serve(SheetStore(cls.dir), 0, cls.dir)
        voc_desktop.DesktopHandler.feedback = Feedback(cls.dir, post=lambda body: None, url="https://script.example.test")
        voc_desktop.DesktopHandler.updater = updater.Updater(cls.dir, fetch=lambda *_: (_ for _ in ()).throw(URLError("x")))
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        shutil.rmtree(cls.dir, True)

    def call(self, path, body=None, headers=None):
        data = None if body is None else json.dumps(body).encode()
        request = Request(self.base + path, data=data, method="POST" if body is not None else "GET",
                          headers={"Content-Type": "application/json", **(headers or {})})
        try:
            with urlopen(request, timeout=10) as response:
                return response.status, json.loads(response.read())
        except HTTPError as error:
            return error.code, json.loads(error.read() or b"{}")

    def test_app_state_and_feedback(self):
        status, state = self.call("/api/app")
        self.assertEqual(status, 200)
        self.assertEqual((state["version"], state["feedback"], state["confluence"]["enabled"]), (updater.VERSION, True, False))
        self.assertFalse({"login", "token", "has_token"} & state["confluence"].keys())
        self.assertEqual(self.call("/api/feedback", {"comment": "работает"}), (200, {"sent": True, "pending": 0}))
        self.assertEqual(self.call("/api/feedback", {"comment": ""})[0], 400)

    def test_developer_mode_follows_flag_file(self):
        """J-?: режим разработчика — только при файле `developer` в каталоге данных, без перезапуска сервера."""
        flag = self.dir / "developer"
        flag.unlink(missing_ok=True)
        self.assertIs(self.call("/api/app")[1]["developer"], False, "без файла — обычный режим, как у продактов")
        flag.write_text("")
        try:
            self.assertIs(self.call("/api/app")[1]["developer"], True)
        finally:
            flag.unlink()
        (self.dir / "developer").mkdir()
        try:
            self.assertIs(self.call("/api/app")[1]["developer"], False, "папка с тем же именем — не флаг")
        finally:
            (self.dir / "developer").rmdir()

    def test_replace_header_routes_to_channel_replacement(self):
        """J-?: «Заменить данные канала» — заголовок `X-Import-Replace`; без загруженного канала — понятный отказ."""
        from urllib.parse import quote
        body = b"x;y\n1;2\n"
        request = Request(self.base + "/api/data/import", data=body, method="POST", headers={
            "Content-Type": "application/octet-stream",
            "X-Import-Files": quote(json.dumps([{"name": "переразметка.csv", "size": len(body)}])),
            "X-Import-Replace": quote("АБМ"),
        })
        with self.assertRaises(HTTPError) as failure:
            urlopen(request, timeout=10)
        self.assertEqual(failure.exception.code, 422)
        self.assertEqual(json.loads(failure.exception.read())["errors"][0]["code"], "replace-unknown")
        self.assertEqual(sorted(path.name for path in (self.dir / "sheets").glob("*.csv")), [], "отказ не оставляет файлов")

    def test_build_crash_is_not_a_bad_request(self):
        """`ValueError` сборки — подсказка окну (422), а не 400: окно показывало на него «не удалось связаться»."""
        import voc_desktop
        from importer import SheetStore
        from urllib.parse import quote
        body = b"x;y\n1;2\n"
        request = Request(self.base + "/api/data/import", data=body, method="POST", headers={
            "Content-Type": "application/octet-stream",
            "X-Import-Files": quote(json.dumps([{"name": "НИБ.csv", "size": len(body)}])),
        })
        def crash(store, staged):
            store.discard(staged)
            raise KeyError("ccode")

        with mock.patch.object(SheetStore, "import_sheets", crash), \
                mock.patch("sys.stderr", new_callable=io.StringIO) as log:
            with self.assertRaises(HTTPError) as failure:
                urlopen(request, timeout=10)
        self.assertEqual(failure.exception.code, 422)
        self.assertEqual(json.loads(failure.exception.read())["errors"], [{"code": "build-crashed", "hint": voc_desktop.BUILD_CRASHED}])
        self.assertEqual(log.getvalue(), "Сборка данных упала: KeyError\n", "в лог — только тип, без текста исключения")
        self.assertEqual(sorted(path.name for path in (self.dir / "sheets").glob("*.csv")), [], "отказ не оставляет файлов")
        with mock.patch.object(SheetStore, "remove_sheet", side_effect=IndexError("row")), mock.patch("sys.stderr", new_callable=io.StringIO):
            self.assertEqual(self.call("/api/data/remove", {"name": "НИБ"}), (422, {"errors": [{"code": "build-crashed", "hint": voc_desktop.BUILD_CRASHED}]}))
        self.assertEqual(self.call("/api/data/remove", {"title": "НИБ"})[0], 400, "неверное тело запроса — по-прежнему 400")

    def test_prune_routes_to_store_and_refuses_unknown_file(self):
        """Кнопка «Убрать N оценок»: файл новой части — в теле, коды сервер считает сам."""
        status, answer = self.call("/api/data/prune", {"files": ["нет-такого.csv"]})
        self.assertEqual((status, answer["errors"][0]["code"]), (422, "prune-stale"))
        self.assertEqual(self.call("/api/data/prune", {"files": "x.csv"})[0], 400)
        self.assertEqual(self.call("/api/data/prune", {"files": ["x"]}, {"Origin": "https://evil.test"})[0], 403)

    def test_foreign_origin_refused(self):
        self.assertEqual(self.call("/api/feedback", {"comment": "x"}, {"Origin": "https://evil.test"})[0], 403)
        self.assertEqual(self.call("/api/data/confluence", {"url": "x"}, {"Origin": "https://evil.test"})[0], 403)

    def test_confluence_is_off_without_a_link(self):
        self.assertFalse(self.call("/api/app")[1]["confluence"]["available"])
        for route, body in (("/api/data/confluence", {"enabled": True}), ("/api/data/confluence/sync", {})):
            status, answer = self.call(route, body)
            self.assertEqual((status, answer["errors"][0]["code"]), (422, "confluence-settings"))

    def test_empty_data_answers_with_empty_manifest(self):
        self.assertEqual(self.call("/data/manifest.json"), (200, {"empty": True, "files": []}))
        data = self.dir / "data"
        data.mkdir(parents=True, exist_ok=True)
        (data / "manifest.json").write_text('{"files": []}')
        self.addCleanup(unlink_when_released, data / "manifest.json")
        self.assertEqual(self.call("/data/manifest.json"), (200, {"files": []}))

    def test_unlink_waits_for_the_server_to_release_the_file(self):
        class Busy:
            def __init__(self, failures):
                self.failures = failures
                self.removed = False

            def unlink(self):
                if self.failures:
                    self.failures -= 1
                    raise PermissionError("файл занят")
                self.removed = True

        released = Busy(3)
        unlink_when_released(released, pause=0)
        self.assertTrue(released.removed, "дождался, пока файл освободится")
        with self.assertRaises(PermissionError, msg="занятый навсегда файл — ошибка, а не зависание"):
            unlink_when_released(Busy(10**9), timeout=0.01, pause=0)

    def test_cookie_header_keeps_only_confluence_host(self):
        from http.cookies import SimpleCookie
        import voc_desktop

        def cookie(name, domain):
            jar = SimpleCookie()
            jar[name] = "v"
            jar[name]["domain"] = domain
            return jar
        cookies = [cookie("own", "confluence.bank.test"), cookie("parent", ".bank.test"), cookie("sso", "sso.bank.test"),
                   cookie("alien", "notbank.test"), cookie("blank", "")]
        self.assertEqual(voc_desktop.cookie_header(cookies, "https://confluence.bank.test/pages/x"), "own=v; parent=v")

    def test_stuck_cookie_read_gives_up(self):
        import voc_desktop

        class Stuck:
            def get_cookies(self):
                threading.Event().wait(60)
        original, voc_desktop.COOKIES_WAIT_S = voc_desktop.COOKIES_WAIT_S, 0.05
        self.addCleanup(setattr, voc_desktop, "COOKIES_WAIT_S", original)
        self.assertEqual(voc_desktop.read_cookies(Stuck(), "https://confluence.bank.test/"), "")

    def test_bundle_has_no_data(self):
        spec = (Path(__file__).parent / "voc-dashboard.spec").read_text(encoding="utf-8")
        for name in ("data", "fixture", "dev"):
            self.assertIn(f'SITE / "{name}"', spec)

    def test_update_install_outside_bundle(self):
        status, body = self.call("/api/app/update/install", {})
        self.assertEqual((status, body["errors"][0]["code"]), (422, "not-installed"))


if __name__ == "__main__":
    unittest.main()
