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
import unittest
import zipfile
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "app"), str(ROOT / "tools")]

import updater  # noqa: E402
from confluence import Confluence, auth_header, parse_page_url  # noqa: E402
from feedback import Feedback, clean  # noqa: E402
from importer import ImportFailed  # noqa: E402

CSV_DIR = None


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

    def read(self):
        return self.body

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

    def test_auth_modes(self):
        self.assertTrue(auth_header("me@bank", "t").startswith("Basic "))
        self.assertEqual(auth_header("", "t"), "Bearer t")

    def test_downloads_only_csv_attachments(self):
        listing = {"results": [
            {"title": "АБМ.csv", "_links": {"download": "/download/attachments/42/a.csv"}},
            {"title": "схема.png", "_links": {"download": "/download/attachments/42/s.png"}},
        ]}
        client = self.client({
            f"{self.BASE}/rest/api/content/42/child/attachment?limit=200": FakeResponse(json.dumps(listing).encode()),
            f"{self.BASE}/download/attachments/42/a.csv": FakeResponse(b"a;b\n", "text/csv"),
        })
        client.save(f"{self.BASE}/pages/viewpage.action?pageId=42", "me@bank", "secret")
        self.assertEqual(client.attachments(), [("АБМ.csv", b"a;b\n")])
        self.assertTrue(all(request.get_header("Authorization").startswith("Basic ") for request in self.requests))
        self.assertEqual(client.describe(), {"url": f"{self.BASE}/pages/viewpage.action?pageId=42", "login": "me@bank", "has_token": True})
        if sys.platform != "win32":  # на Windows права — ACL профиля, а не биты режима
            self.assertEqual(oct((self.dir / "confluence.json").stat().st_mode & 0o777), "0o600")

    def test_failures_name_the_cause(self):
        url = f"{self.BASE}/rest/api/content/42/child/attachment?limit=200"
        cases = {
            "confluence-offline": URLError("vpn"),
            "confluence-auth": HTTPError(url, 401, "auth", {}, None),
            "confluence-page": HTTPError(url, 403, "denied", {}, None),
        }
        for code, answer in cases.items():
            with self.subTest(code=code):
                client = self.client({url: answer})
                client.save(f"{self.BASE}/pages/viewpage.action?pageId=42", "", "secret")
                with self.assertRaises(ImportFailed) as failure:
                    client.attachments()
                self.assertEqual(failure.exception.errors[0]["code"], code)
        client = self.client({url: FakeResponse(b"<html>login</html>", "text/html")})
        client.save(f"{self.BASE}/pages/viewpage.action?pageId=42", "", "secret")
        with self.assertRaises(ImportFailed) as failure:
            client.attachments()
        self.assertEqual(failure.exception.errors[0]["code"], "confluence-auth", "страница входа SSO — это не данные")

    def test_token_kept_when_not_retyped(self):
        client = self.client({})
        client.save(f"{self.BASE}/pages/viewpage.action?pageId=1", "", "secret")
        client.save(f"{self.BASE}/pages/viewpage.action?pageId=2", "me", None)
        self.assertEqual(client.settings()["token"], "secret")
        client.save("https://other.example.test/pages/viewpage.action?pageId=2", "me", None)
        self.assertNotIn("token", client.settings(), "на другой Confluence сохранённый токен не уходит")

    def test_foreign_hosts_never_get_the_token(self):
        listing = {"_links": {"base": "http://evil.test/confluence"}, "results": [
            {"title": "АБМ.csv", "_links": {"download": "https://evil.test/a.csv"}}]}
        client = self.client({f"{self.BASE}/rest/api/content/42/child/attachment?limit=200": FakeResponse(json.dumps(listing).encode())})
        client.save(f"{self.BASE}/pages/viewpage.action?pageId=42", "me", "secret")
        with self.assertRaises(ImportFailed):
            client.attachments()
        self.assertTrue(all(request.full_url.startswith(self.BASE) for request in self.requests))

    def test_redirect_does_not_carry_token(self):
        """Настоящий urllib: перенаправление на вход SSO — отказ, а не запрос с Authorization на чужой хост."""
        import http.server
        seen = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                seen.append((self.path, self.headers.get("Authorization")))
                if self.path.startswith("/rest/"):
                    self.send_response(302)
                    self.send_header("Location", f"http://127.0.0.1:{self.server.server_address[1]}/sso/login")
                    self.end_headers()
                else:
                    self.send_response(200)
                    self.end_headers()
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        client = Confluence(self.dir)
        client.save(f"http://127.0.0.1:{server.server_address[1]}/pages/viewpage.action?pageId=42", "", "secret")
        with self.assertRaises(ImportFailed) as failure:
            client.attachments()
        self.assertEqual(failure.exception.errors[0]["code"], "confluence-auth")
        self.assertEqual([path for path, _ in seen if path.startswith("/sso")], [], "по перенаправлению запроса нет")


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
        self.assertEqual((state["version"], state["feedback"], state["confluence"]["has_token"]), (updater.VERSION, True, False))
        self.assertEqual(self.call("/api/feedback", {"comment": "работает"}), (200, {"sent": True, "pending": 0}))
        self.assertEqual(self.call("/api/feedback", {"comment": ""})[0], 400)

    def test_foreign_origin_refused(self):
        self.assertEqual(self.call("/api/feedback", {"comment": "x"}, {"Origin": "https://evil.test"})[0], 403)
        self.assertEqual(self.call("/api/data/confluence", {"url": "x"}, {"Origin": "https://evil.test"})[0], 403)

    def test_confluence_bad_link_is_a_hint(self):
        status, body = self.call("/api/data/confluence", {"url": "not a link", "login": "", "token": "t"})
        self.assertEqual((status, body["errors"][0]["code"]), (422, "confluence-link"))

    def test_update_install_outside_bundle(self):
        status, body = self.call("/api/app/update/install", {})
        self.assertEqual((status, body["errors"][0]["code"]), (422, "not-installed"))


if __name__ == "__main__":
    unittest.main()
