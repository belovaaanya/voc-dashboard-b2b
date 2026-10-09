"""Просмотр на порту 8000; уже запущенный сервер этого сайта используется повторно."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
URL = "http://127.0.0.1:8000"


def existing_server_matches(site: Path, url: str) -> bool | None:
    """None — сервера нет; False — другой сайт/старая сборка. Без раскрытия данных."""
    for name in ("index.html", "data/manifest.json"):
        try:
            with urlopen(f"{url}/{name}", timeout=2) as response:
                served = response.read()
        except HTTPError:
            return False
        except (URLError, TimeoutError):
            return None
        if served != (site / name).read_bytes():
            return False
    return True


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        # URL может содержать выбранные значения фильтров пользовательской книги.
        pass


def main() -> int:
    site = ROOT / "site"
    matches = existing_server_matches(site, URL)
    if matches:
        print("Данные обновлены на уже запущенном сервере: http://localhost:8000/", flush=True)
        print("Обновите страницу; ссылка без параметров откроет период новой выгрузки.", flush=True)
        return 0
    if matches is False:
        print("Ошибка: server-source-mismatch — порт 8000 занят сервером другой папки.")
        return 1
    try:
        server = ThreadingHTTPServer(("127.0.0.1", 8000), partial(QuietHandler, directory=str(site)))
    except OSError:
        print("Ошибка: server-bind — не удалось открыть порт 8000.")
        return 1
    print("Откройте http://localhost:8000/\nОстановка просмотра: Ctrl+C", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
