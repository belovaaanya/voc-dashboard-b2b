"""Десктопное приложение дашборда: окно с сайтом и загрузка CSV по листам.

Сайт и конвейер данных те же, что у `start.sh`: окно открывает `site/` с
локального сервера, а `/data/` сервер отдаёт из каталога данных приложения.
Данные в сборку приложения не входят — продакт загружает CSV сам.

    python3 app/voc_desktop.py             # окно
    python3 app/voc_desktop.py --browser   # тот же сервер в браузере, без окна
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import webbrowser
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

# В сборке PyInstaller `site/` и модули `tools/` лежат в `sys._MEIPASS`.
BUNDLE = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(BUNDLE / "tools"))

import llm_gateway  # noqa: E402
from confluence import Confluence  # noqa: E402
from feedback import Feedback  # noqa: E402
from importer import ImportFailed, SheetStore  # noqa: E402
from local_server import QuietHandler  # noqa: E402
from updater import CHECK_EVERY_S, UpdateError, Updater, clean_previous, installed_path, launch  # noqa: E402

APP_NAME = "VOC Dashboard"
# Постоянный порт — постоянный origin: тема и прочие настройки страницы в localStorage переживают перезапуск.
PREFERRED_PORT = 8765
API_DATA = "/api/data"
API_IMPORT = "/api/data/import"
API_REMOVE = "/api/data/remove"
API_CONFLUENCE = "/api/data/confluence"
API_APP = "/api/app"
API_UPDATE_CHECK = "/api/app/update/check"
API_UPDATE_INSTALL = "/api/app/update/install"
API_FEEDBACK = "/api/feedback"
MAX_JSON_BYTES = 64 * 1024
UPDATE_HINTS = {
    "checksum": "Скачанный архив не совпал с релизом — обновление отменено. Повторите позже.",
    "not-installed": "Обновление ставится только в собранное приложение.",
    "translocated": "Перенесите приложение в «Программы» и запустите оттуда — тогда оно сможет обновиться.",
    "permission": "Система не дала заменить приложение. Скачайте новую версию со страницы скачивания"
                  " или разрешите замену: «Системные настройки» → «Конфиденциальность и безопасность» → «Управление приложениями».",
    "restart": "Новая версия установлена — закройте и снова откройте приложение.",
}
MAX_IMPORT_BYTES = 2 * 1024 ** 3
CHUNK = 1024 * 1024


def default_data_dir() -> Path:
    override = os.environ.get("VOC_APP_DATA")
    if override:
        return Path(override)
    if sys.platform == "win32":
        return Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming") / APP_NAME
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / APP_NAME
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / APP_NAME


class DesktopHandler(QuietHandler):
    store: SheetStore
    confluence: Confluence
    feedback: Feedback
    updater: Updater
    restart = None

    def translate_path(self, path):
        clean = path.split("?", 1)[0].split("#", 1)[0]
        if clean.startswith("/data/"):
            name = unquote(clean[len("/data/"):])
            # Только плоские имена файлов каталога данных, без обхода вверх.
            # `:` — диск Windows: `data_dir / "C:x"` ушёл бы из каталога данных.
            if name and not set(name) & {"/", "\\", ":"} and name not in {".", ".."}:
                return str(self.store.data_dir / name)
            return str(self.store.data_dir / "__missing__")
        return super().translate_path(path)

    def _route(self):
        return self.path.split("?", 1)[0]

    def _app_state(self):
        return {**self.updater.status(), "feedback": self.feedback.enabled, "feedback_pending": self.feedback.pending(),
                "confluence": self.confluence.describe()}

    def do_GET(self):
        route = self._route()
        if route in {API_DATA, API_APP}:
            if not self._refuse_foreign():
                self._json(200, self.store.describe() if route == API_DATA else self._app_state())
            return
        super().do_GET()

    def do_POST(self):
        route = self._route()
        actions = {API_IMPORT: self._import, API_REMOVE: self._remove, API_CONFLUENCE: self._confluence,
                   API_UPDATE_CHECK: self._update_check, API_UPDATE_INSTALL: self._update_install,
                   API_FEEDBACK: self._feedback}
        if route not in actions:
            super().do_POST()
            return
        if self._refuse_foreign():
            return
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self._json(411, {"error": "bad-request"})
            return
        try:
            result = actions[route](length)
        except ImportFailed as failure:
            self._json(422, {"errors": failure.errors})
            return
        except (ValueError, KeyError, TypeError):
            self._json(400, {"error": "bad-request"})
            return
        except Exception:  # noqa: BLE001 — окну одна подсказка, без деталей с данными
            self._json(422, {"errors": [{"code": "internal", "hint": "Не удалось сохранить данные приложения. Повторите загрузку."}]})
            return
        self._json(200, result)

    def _import(self, length):
        """Тело — файлы подряд, имена и размеры — в `X-Import-Files`: без multipart и без копии в памяти."""
        if length < 0 or length > MAX_IMPORT_BYTES:
            raise ValueError("size")
        files = json.loads(unquote(self.headers.get("X-Import-Files", "")))
        if not isinstance(files, list) or not files:
            raise ValueError("files")
        sizes = [file["size"] for file in files]
        if any(type(size) is not int or size < 0 for size in sizes) or sum(sizes) != length:
            raise ValueError("files")
        self.store.check_names([str(file["name"]) for file in files])
        staged = []
        try:
            for file in files:
                staged.append(self.store.stage(str(file["name"]), self._chunks(int(file["size"]))))
        except BaseException:
            self.store.discard(staged)
            raise
        return self.store.import_sheets(staged)

    def _chunks(self, size):
        while size > 0:
            chunk = self.rfile.read(min(CHUNK, size))
            if not chunk:
                raise ValueError("body")
            size -= len(chunk)
            yield chunk

    def _body(self, length):
        """JSON-тело: свой Content-Type вынуждает чужую страницу на preflight, который сервер не одобряет."""
        if length < 0 or length > MAX_JSON_BYTES or self.headers.get("Content-Type", "").split(";")[0].strip() != "application/json":
            raise ValueError("body")
        body = json.loads(self.rfile.read(length) or b"{}")
        if not isinstance(body, dict):
            raise TypeError("body")
        return body

    def _remove(self, length):
        name = self._body(length)["name"]
        if not isinstance(name, str):
            raise TypeError("name")
        return self.store.remove_sheet(name)

    def _confluence(self, length):
        """Сохранить ссылку и вход, затем загрузить все CSV-вложения страницы как обычную загрузку."""
        body = self._body(length)
        url, login, token = body.get("url", ""), body.get("login", ""), body.get("token")
        if not isinstance(url, str) or not isinstance(login, str) or not isinstance(token, (str, type(None))):
            raise TypeError("settings")
        self.confluence.save(url, login, token or None)
        files = self.confluence.attachments()
        self.store.check_names([name for name, _ in files])
        staged = []
        try:
            for name, content in files:
                staged.append(self.store.stage(name, [content]))
        except BaseException:
            self.store.discard(staged)
            raise
        return {**self.store.import_sheets(staged), "confluence": self.confluence.describe(), "files": len(files)}

    def _update_check(self, length):
        self._body(length)
        return self.updater.check()

    def _update_install(self, length):
        self._body(length)
        try:
            self.updater.install(type(self).restart)
        except UpdateError as error:
            code = error.args[0]
            raise ImportFailed([{"code": code, "hint": UPDATE_HINTS.get(code, "Не удалось обновить приложение. Повторите позже.")}]) from None
        return self.updater.status()

    def _feedback(self, length):
        return self.feedback.send(self._body(length))


def serve(store: SheetStore, port: int, data_dir: Path) -> ThreadingHTTPServer:
    handler = partial(DesktopHandler, directory=str(BUNDLE / "site"))
    DesktopHandler.store = store
    DesktopHandler.confluence = Confluence(data_dir)
    DesktopHandler.feedback = Feedback(data_dir)
    DesktopHandler.updater = Updater(data_dir)
    for candidate in (port, 0):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", candidate), handler)
            break
        except OSError:
            continue
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def background_checks() -> None:
    """Обновление и очередь отзывов — при запуске и раз в несколько часов; без сети молча ждут."""
    while True:
        for job in (DesktopHandler.updater.check, DesktopHandler.feedback.retry, lambda: clean_previous(installed_path())):
            try:
                job()
            except Exception:  # noqa: BLE001 — сбой одной проверки не останавливает остальные
                pass
        threading.Event().wait(CHECK_EVERY_S)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--browser", action="store_true", help="открыть в браузере вместо окна приложения")
    parser.add_argument("--headless", action="store_true", help="только сервер: без окна и без браузера")
    parser.add_argument("--data-dir", type=Path, default=None)
    parser.add_argument("--port", type=int, default=PREFERRED_PORT)
    arguments = parser.parse_args()

    data_dir = arguments.data_dir or default_data_dir()
    store = SheetStore(data_dir)
    # Настройки LLM «Главного вывода» — `.env` в каталоге данных: токен не входит в сборку.
    llm_gateway.ENV_FILE = data_dir / ".env"
    clean_previous(installed_path())
    server = serve(store, arguments.port, data_dir)
    url = f"http://127.0.0.1:{server.server_address[1]}/"
    threading.Thread(target=background_checks, daemon=True).start()

    if arguments.browser or arguments.headless:
        print(f"Откройте {url}\nДанные приложения: {data_dir}\nОстановка: Ctrl+C", flush=True)
        if arguments.browser:
            webbrowser.open(url)
        try:
            threading.Event().wait()
        except KeyboardInterrupt:
            pass
        return 0

    import webview

    # Выгрузка Excel из дашборда — скачивание по blob-ссылке.
    webview.settings["ALLOW_DOWNLOADS"] = True
    window = webview.create_window(APP_NAME, url, width=1480, height=920, min_size=(1240, 720))

    def restart(path):
        """После ответа окну: порт освобождается до запуска новой версии — она займёт тот же origin."""
        def run():
            server.shutdown()
            server.server_close()
            launch(path)
            window.destroy()
        threading.Timer(0.5, run).start()

    DesktopHandler.restart = staticmethod(restart)
    webview.start(private_mode=False, storage_path=str(data_dir / "webview"))
    server.shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
