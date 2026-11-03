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
from importer import ImportFailed, SheetStore  # noqa: E402
from local_server import QuietHandler  # noqa: E402

APP_NAME = "VOC Dashboard"
# Постоянный порт — постоянный origin: тема и прочие настройки страницы в localStorage переживают перезапуск.
PREFERRED_PORT = 8765
API_DATA = "/api/data"
API_IMPORT = "/api/data/import"
API_REMOVE = "/api/data/remove"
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

    def do_GET(self):
        if self._route() == API_DATA:
            if not self._refuse_foreign():
                self._json(200, self.store.describe())
            return
        super().do_GET()

    def do_POST(self):
        route = self._route()
        if route not in {API_IMPORT, API_REMOVE}:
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
            result = self._import(length) if route == API_IMPORT else self._remove(length)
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

    def _remove(self, length):
        if length < 0 or length > 4096 or self.headers.get("Content-Type", "").split(";")[0].strip() != "application/json":
            raise ValueError("body")
        name = json.loads(self.rfile.read(length))["name"]
        if not isinstance(name, str):
            raise TypeError("name")
        return self.store.remove_sheet(name)


def serve(store: SheetStore, port: int) -> ThreadingHTTPServer:
    handler = partial(DesktopHandler, directory=str(BUNDLE / "site"))
    DesktopHandler.store = store
    for candidate in (port, 0):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", candidate), handler)
            break
        except OSError:
            continue
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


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
    server = serve(store, arguments.port)
    url = f"http://127.0.0.1:{server.server_address[1]}/"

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
    webview.create_window(APP_NAME, url, width=1480, height=920, min_size=(1240, 720))
    webview.start(private_mode=False, storage_path=str(data_dir / "webview"))
    server.shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
