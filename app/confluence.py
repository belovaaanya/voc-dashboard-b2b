"""CSV-вложения страницы корпоративного Confluence (docs/desktop-app.md, «Confluence»).

Логин и токен приложение не спрашивает и не хранит. Вход — обычная сессия Confluence
во встроенном окне (`session`): продакт входит на сайте Confluence, а приложение только
проверяет, что сессия есть (`/rest/api/user/current`), и ходит с ней же. Сессия живёт в
памяти и в хранилище окна, на диск в настройки не попадает.

По галочке приложение само смотрит вложения при запуске и раз в 12 часов и загружает
только изменившиеся — так же, как файлы с компьютера: лист с тем же именем заменяется,
остальные остаются. Без VPN Confluence недоступен — окно так и говорит.

Функция работает, только если задана ссылка на страницу (`configured_url`): без неё раздела
в окне нет и запросов к Confluence приложение не делает.
"""

from __future__ import annotations

import json
import os
import re
import socket
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, unquote_plus, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener

from importer import ImportFailed, _error
from updater import tls_context

SETTINGS = "confluence.json"
TIMEOUT_S = 30
SYNC_EVERY_S = 12 * 3600
MAX_ATTACHMENTS = 200
CHUNK = 1024 * 1024
# Начало пути, с которого идёт адрес страницы: всё до него — адрес Confluence с контекстом (`/wiki`, `/confluence`).
PAGE_MARKERS = ("/pages/", "/display/", "/spaces/", "/rest/")
ANONYMOUS = "anonymous"

OFFLINE = _error("confluence-offline", "Нет связи с Confluence: включите VPN.")
AUTH = _error("confluence-auth", "Нужен вход в Confluence. Логин и пароль вводятся на сайте Confluence, приложение их не видит.")
PAGE = _error("confluence-page", "Страница не найдена или к ней нет доступа.")
LINK = _error("confluence-link", "Не получилось разобрать ссылку: откройте страницу в браузере и скопируйте адрес целиком.")
HTTPS = _error("confluence-https", "Нужна ссылка https:// — по http сессия ушла бы открытым текстом.")
EMPTY = _error("confluence-empty", "На странице нет вложений .csv.")
NO_LINK = _error("confluence-settings", "Загрузка из Confluence в этой версии выключена.")
WINDOW_ONLY = _error("confluence-window", "Вход в Confluence работает только в окне приложения.")
FAILED = _error("confluence-failed", "Не удалось загрузить данные из Confluence. Повторите позже.")
LOCAL_HOSTS = {"127.0.0.1", "localhost"}
# Что видит окно: состояние — по коду отказа; остальное (проверки листов) — «invalid», прежние данные на месте.
STATES = {"confluence-offline": "offline", "confluence-auth": "login", "confluence-page": "denied",
          "confluence-link": "link", "confluence-https": "link", "confluence-settings": "link",
          "confluence-empty": "empty", "confluence-window": "login", "confluence-failed": "failed"}


def configured_url() -> str:
    """Ссылка на страницу: переменная окружения главнее зашитой в сборку (workflow пишет её из `vars.CONFLUENCE_URL`)."""
    override = os.environ.get("VOC_CONFLUENCE_URL")
    if override is not None:
        return override.strip()
    try:
        from build_config import CONFLUENCE_URL
    except ImportError:
        return ""
    return CONFLUENCE_URL.strip()


def parse_page_url(url: str) -> dict:
    """Адрес Confluence и способ найти страницу: по id или по пространству и названию."""
    parts = urlsplit((url or "").strip())
    if parts.scheme not in {"http", "https"} or not parts.netloc:
        raise ImportFailed([LINK])
    if parts.scheme != "https" and parts.hostname not in LOCAL_HOSTS:
        raise ImportFailed([HTTPS])
    path = parts.path
    marker = min((path.find(item) for item in PAGE_MARKERS if item in path), default=-1)
    if marker < 0:
        raise ImportFailed([LINK])
    base = f"{parts.scheme}://{parts.netloc}{path[:marker]}"
    rest = path[marker:]
    query = parse_qs(parts.query)
    if "pageId" in query:
        return {"base": base, "id": query["pageId"][0]}
    found = re.match(r"/spaces/[^/]+/pages/(\d+)", rest)
    if found:
        return {"base": base, "id": found.group(1)}
    found = re.match(r"/display/([^/]+)/([^/?#]+)", rest)
    if found:
        return {"base": base, "space": unquote_plus(found.group(1)), "title": unquote_plus(found.group(2))}
    raise ImportFailed([LINK])


def download_url(base: str, link: str) -> str:
    """Ссылка на вложение — от адреса Confluence; путь контекста (`/confluence`) не задваивается."""
    if link.startswith(("http://", "https://")):
        return link
    parts = urlsplit(base)
    context = parts.path.rstrip("/")
    if context and (link == context or link.startswith(context + "/")):
        return f"{parts.scheme}://{parts.netloc}{link}"
    return base.rstrip("/") + link


def same_origin(url: str, base: str) -> bool:
    one, other = urlsplit(url), urlsplit(base)
    return (one.scheme, one.netloc.lower()) == (other.scheme, other.netloc.lower())


class SameOriginRedirect(HTTPRedirectHandler):
    """urllib переносит заголовки на любой адрес перенаправления: сессия ушла бы на чужой хост.

    Внутри Confluence перенаправление обычное; на другой хост — это вход SSO, запроса туда нет.
    """

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not same_origin(newurl, req.full_url):
            raise ImportFailed([AUTH])
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def attachment_version(item: dict) -> str:
    """Что считать новой версией вложения: номер версии Confluence, иначе дата и размер."""
    version = (item.get("version") or {}).get("number")
    if version is not None:
        return f"{item.get('id', '')}#{version}"
    extensions = item.get("extensions") or {}
    return f"{item.get('id', '')}#{(item.get('version') or {}).get('when', '')}#{extensions.get('fileSize', '')}"


class Confluence:
    def __init__(self, data_dir: Path, *, store=None, opener=None, session=None, fixed_url: str | None = None):
        self.path = Path(data_dir) / SETTINGS
        self.store = store
        # Сессия окна: `cookies(url, check, interactive)` → заголовок Cookie или None; без окна — None.
        self.session = session
        self.fixed_url = configured_url() if fixed_url is None else fixed_url
        if opener is None:
            client = build_opener(HTTPSHandler(context=tls_context()), SameOriginRedirect())
            opener = lambda request: client.open(request, timeout=TIMEOUT_S)  # noqa: E731
        self._open = opener
        self._cookie = ""
        # Чтение и замена настроек — под одной блокировкой: на Windows открытый на чтение файл нельзя заменить.
        self._lock = threading.RLock()
        self._syncing = threading.Lock()
        self._wake = threading.Event()
        self._pending = {"interactive": False, "force": False}
        self._running = False
        self.revision = 0
        self._forget_old_credentials()

    # ── настройки: только ссылка, галочка и версии вложений; сессии здесь нет ──

    def settings(self) -> dict:
        with self._lock:
            try:
                return json.loads(self.path.read_text(encoding="utf-8"))
            except (FileNotFoundError, ValueError):
                return {}

    def _write(self, saved: dict) -> None:
        with self._lock:
            temporary = self.path.with_suffix(".tmp")
            temporary.write_text(json.dumps(saved, ensure_ascii=False), encoding="utf-8")
            os.replace(temporary, self.path)

    def _update(self, **fields) -> dict:
        with self._lock:
            saved = {**self.settings(), **fields}
            self._write(saved)
        return saved

    def _forget_old_credentials(self) -> None:
        """Версии 1.0.x хранили почту и токен: после обновления их на диске быть не должно."""
        saved = self.settings()
        if {"login", "token"} & saved.keys():
            self._write({key: value for key, value in saved.items() if key not in {"login", "token"}})

    def url(self) -> str:
        return self.fixed_url

    def describe(self) -> dict:
        saved = self.settings()
        status = saved.get("status") or {}
        return {
            "available": bool(self.fixed_url),
            "enabled": bool(saved.get("enabled")),
            "state": "checking" if self._running else status.get("state", "idle"),
            "hints": status.get("hints", []),
            "warnings": status.get("warnings", []),
            "checked_at": saved.get("checked_at"),
            "revision": self.revision,
        }

    def configure(self, enabled: bool) -> None:
        if enabled and not self.fixed_url:
            raise ImportFailed([NO_LINK])
        self._update(enabled=bool(enabled))

    # ── фоновая работа ──────────────────────────────────────────────────

    def request(self, *, interactive: bool = False, force: bool = False) -> None:
        """Попросить проверку вне расписания; окно видит «проверяем» сразу, ещё до её начала."""
        with self._lock:
            self._pending["interactive"] |= interactive
            self._pending["force"] |= force
            self._running = True
        self._wake.set()

    def run(self) -> None:
        """Поток приложения: при запуске и раз в 12 часов — если стоит галочка; по кнопке — всегда."""
        first = True
        while True:
            if not first:
                self._wake.wait(SYNC_EVERY_S)
            first = False
            self._wake.clear()
            with self._lock:
                pending, self._pending = self._pending, {"interactive": False, "force": False}
            try:
                if pending["interactive"] or pending["force"] or self.settings().get("enabled"):
                    self.sync(**pending)
            except Exception:  # noqa: BLE001 — настройки не записались: следующая проверка попробует снова
                pass
            self._running = self._wake.is_set()

    def sync(self, *, interactive: bool = False, force: bool = False) -> None:
        """Одна проверка: итог — в настройках, окно читает его через `describe`. Без исключений наружу."""
        with self._syncing:
            self._running = True
            try:
                try:
                    status = self._sync(interactive, force)
                except ImportFailed as failure:
                    codes = {error["code"] for error in failure.errors}
                    state = next((STATES[code] for code in codes if code in STATES), "invalid")
                    status = {"state": state, "hints": [error["hint"] for error in failure.errors]}
                except Exception:  # noqa: BLE001 — окну одна подсказка, без деталей с данными
                    status = {"state": "failed", "hints": [FAILED["hint"]]}
                fields = {"checked_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat()}
                if status is not None:
                    fields["status"] = status
                self._update(**fields)
            finally:
                # Просьба, пришедшая во время этой проверки, ещё ждёт: окно продолжает видеть «проверяем».
                self._running = self._wake.is_set()

    def _sync(self, interactive: bool, force: bool) -> dict | None:
        url = self.url()
        if not url:
            raise ImportFailed([NO_LINK])
        page = parse_page_url(url)
        self._ensure_session(page, url, interactive)
        page_id = self.page_id(page)
        listing = self._json(f"{page['base']}/rest/api/content/{quote(page_id)}/child/attachment"
                             f"?expand=version&limit={MAX_ATTACHMENTS}")
        files = self._csv_attachments(listing, page)
        if not files:
            raise ImportFailed([EMPTY])
        current = {title: version for title, version, _ in files}
        saved = self.settings()
        known = saved.get("versions") or {}
        # Отклонённый набор не качается заново при каждой проверке: итог с причиной уже показан.
        if not force and current == saved.get("rejected"):
            return None
        changed = [(title, target) for title, version, target in files if force or known.get(title) != version]
        if not changed:
            self._update(versions=current)
            return {"state": "ok", "hints": [], "warnings": []}
        try:
            result = self._import(changed)
        except ImportFailed as failure:
            if not any(error["code"] in STATES for error in failure.errors):
                self._update(rejected=current)
            raise
        # Отклонённое вложение не считается загруженным: следующая новая версия пройдёт проверку заново.
        refused = set(result.get("rejected_files", []))
        self._update(versions={title: known.get(title) if title in refused else version for title, version in current.items()},
                     rejected=current if refused else None)
        self.revision += 1
        return {"state": "ok", "hints": [error["hint"] for error in result.get("rejected", [])], "warnings": result.get("warnings", [])}

    def _import(self, changed: list[tuple[str, str]]) -> dict:
        self.store.check_names([title for title, _ in changed])
        staged = []
        try:
            for title, target in changed:
                staged.append(self.store.stage(title, self._stream(target)))
        except BaseException:
            self.store.discard(staged)
            raise
        return self.store.import_sheets(staged, versioned=True)

    # ── сессия ──────────────────────────────────────────────────────────

    def _signed_in(self, page: dict, cookie: str) -> bool:
        """Есть ли вход: страницу анонимный часто видит как 404, поэтому спрашиваем про самого пользователя."""
        if not cookie:
            return False
        try:
            return self._json(f"{page['base']}/rest/api/user/current", cookie).get("type") != ANONYMOUS
        except ImportFailed as failure:
            # 403 и 404 здесь — не «нет доступа к странице»: так отвечает прокси до входа.
            if failure.errors[0]["code"] in {AUTH["code"], PAGE["code"]}:
                return False
            raise

    def _ensure_session(self, page: dict, url: str, interactive: bool) -> None:
        # Сначала сеть: без VPN окно с Confluence открывать незачем.
        try:
            self._json(f"{page['base']}/rest/api/user/current", "")
        except ImportFailed as failure:
            if failure.errors[0]["code"] == OFFLINE["code"]:
                raise
        if self._signed_in(page, self._cookie):
            return
        if self.session is None:
            raise ImportFailed([WINDOW_ONLY])
        cookie = self.session.cookies(url, lambda value: self._signed_in(page, value), interactive)
        if not cookie:
            self._cookie = ""
            raise ImportFailed([AUTH])
        self._cookie = cookie

    # ── запросы ─────────────────────────────────────────────────────────

    @contextmanager
    def _response(self, url: str, cookie: str):
        headers = {"Accept": "application/json, */*", "X-Atlassian-Token": "no-check"}
        if cookie:
            headers["Cookie"] = cookie
        try:
            with self._open(Request(url, headers=headers)) as response:
                # SSO-прокси без принятой сессии отдаёт страницу входа с кодом 200, а не 401.
                if "text/html" in (response.headers.get("Content-Type") or ""):
                    raise ImportFailed([AUTH])
                yield response
        except HTTPError as error:
            raise ImportFailed([AUTH if error.code == 401 else PAGE if error.code in {403, 404} else OFFLINE]) from None
        except (URLError, socket.timeout, TimeoutError, ConnectionError, OSError):
            raise ImportFailed([OFFLINE]) from None

    def _json(self, url: str, cookie: str | None = None) -> dict:
        with self._response(url, self._cookie if cookie is None else cookie) as response:
            body = response.read()
        try:
            return json.loads(body)
        except ValueError:
            raise ImportFailed([AUTH]) from None

    def _stream(self, url: str):
        with self._response(url, self._cookie) as response:
            while chunk := response.read(CHUNK):
                yield chunk

    def page_id(self, page: dict) -> str:
        if "id" in page:
            return page["id"]
        query = urlencode({"spaceKey": page["space"], "title": page["title"]})
        results = self._json(f"{page['base']}/rest/api/content?{query}").get("results", [])
        if not results:
            raise ImportFailed([PAGE])
        return str(results[0]["id"])

    @staticmethod
    def _csv_attachments(listing: dict, page: dict) -> list[tuple[str, str, str]]:
        """CSV-вложения страницы: (имя файла, версия, адрес); адрес другого хоста — отказ, сессия туда не уходит."""
        # `_links.base` знает путь контекста, но хост и схема — только со ссылки на страницу.
        reported = (listing.get("_links") or {}).get("base") or ""
        base = reported if reported and same_origin(reported, page["base"]) else page["base"]
        files = []
        for item in listing.get("results", []):
            title = item.get("title") or ""
            link = (item.get("_links") or {}).get("download")
            if not (title.casefold().endswith(".csv") and link):
                continue
            target = download_url(base, link)
            if not same_origin(target, page["base"]):
                raise ImportFailed([PAGE])
            files.append((title, attachment_version(item), target))
        return files
