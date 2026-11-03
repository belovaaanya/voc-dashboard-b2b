"""CSV-вложения страницы корпоративного Confluence (docs/desktop-app.md, «Confluence»).

Продакт вставляет ссылку на страницу, почту и токен. Все вложения `.csv` этой
страницы загружаются так же, как файлы с компьютера: лист с тем же именем
заменяется, остальные остаются. Доступ — правами самого продакта: приложение
видит только то, что видит он. Без VPN Confluence недоступен — окно так и говорит.

Вход: почта + токен — Basic, как в Atlassian Cloud и на Data Center с
разрешённым входом по токену; только токен — Bearer, личный токен (PAT) Data Center.
"""

from __future__ import annotations

import base64
import json
import os
import re
import socket
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, unquote_plus, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener

from importer import ImportFailed, _error
from updater import tls_context

SETTINGS = "confluence.json"
TIMEOUT_S = 30
MAX_ATTACHMENTS = 200
# Начало пути, с которого идёт адрес страницы: всё до него — адрес Confluence с контекстом (`/wiki`, `/confluence`).
PAGE_MARKERS = ("/pages/", "/display/", "/spaces/", "/rest/")

OFFLINE = _error("confluence-offline", "Нет связи с Confluence: включите VPN и повторите.")
AUTH = _error("confluence-auth", "Confluence не принял вход: проверьте почту и токен.")
PAGE = _error("confluence-page", "Страница не найдена или к ней нет доступа: проверьте ссылку.")
LINK = _error("confluence-link", "Не получилось разобрать ссылку: откройте страницу в браузере и скопируйте адрес целиком.")
HTTPS = _error("confluence-https", "Нужна ссылка https:// — по http токен ушёл бы открытым текстом.")
LOCAL_HOSTS = {"127.0.0.1", "localhost"}
EMPTY = _error("confluence-empty", "На странице нет вложений .csv.")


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


class NoRedirect(HTTPRedirectHandler):
    """urllib переносит Authorization на любой адрес перенаправления — токен ушёл бы на сервер SSO.

    Confluence с принятым токеном отвечает без перенаправлений; перенаправление — это вход SSO.
    """

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ImportFailed([AUTH])


def auth_header(login: str, token: str) -> str:
    if login:
        return "Basic " + base64.b64encode(f"{login}:{token}".encode()).decode()
    return f"Bearer {token}"


class Confluence:
    def __init__(self, data_dir: Path, *, opener=None):
        self.path = Path(data_dir) / SETTINGS
        if opener is None:
            client = build_opener(HTTPSHandler(context=tls_context()), NoRedirect())
            opener = lambda request: client.open(request, timeout=TIMEOUT_S)  # noqa: E731
        self._open = opener

    # ── настройки: токен хранится только на компьютере продакта, в окно не отдаётся ──

    def settings(self) -> dict:
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return {}

    def describe(self) -> dict:
        saved = self.settings()
        return {"url": saved.get("url", ""), "login": saved.get("login", ""), "has_token": bool(saved.get("token"))}

    def save(self, url: str, login: str, token: str | None) -> dict:
        saved = self.settings()
        # Токен выдан одним Confluence: на другой адрес сохранённый не уходит, его вводят заново.
        if saved.get("url") and not same_origin(url.strip(), saved["url"]):
            saved.pop("token", None)
        saved.update({"url": url.strip(), "login": login.strip()})
        if token:
            saved["token"] = token.strip()
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(json.dumps(saved, ensure_ascii=False), encoding="utf-8")
        # Только владелец учётной записи: в файле личный токен.
        os.chmod(temporary, 0o600)
        os.replace(temporary, self.path)
        return saved

    # ── запросы ─────────────────────────────────────────────────────────

    def _get(self, url: str, saved: dict) -> bytes:
        request = Request(url, headers={"Authorization": auth_header(saved.get("login", ""), saved["token"]),
                                        "Accept": "application/json, */*", "X-Atlassian-Token": "no-check"})
        try:
            with self._open(request) as response:
                # SSO-прокси без принятого токена отдаёт страницу входа с кодом 200, а не 401.
                if "text/html" in (response.headers.get("Content-Type") or ""):
                    raise ImportFailed([AUTH])
                return response.read()
        except HTTPError as error:
            raise ImportFailed([AUTH if error.code == 401 else PAGE if error.code in {403, 404} else OFFLINE]) from None
        except (URLError, socket.timeout, TimeoutError, ConnectionError, OSError):
            raise ImportFailed([OFFLINE]) from None

    def _json(self, url: str, saved: dict) -> dict:
        try:
            return json.loads(self._get(url, saved))
        except ValueError:
            raise ImportFailed([AUTH]) from None

    def page_id(self, page: dict, saved: dict) -> str:
        if "id" in page:
            return page["id"]
        query = urlencode({"spaceKey": page["space"], "title": page["title"]})
        results = self._json(f"{page['base']}/rest/api/content?{query}", saved).get("results", [])
        if not results:
            raise ImportFailed([PAGE])
        return str(results[0]["id"])

    def attachments(self) -> list[tuple[str, bytes]]:
        """Все CSV-вложения страницы из настроек: (имя файла, содержимое)."""
        saved = self.settings()
        if not saved.get("url") or not saved.get("token"):
            raise ImportFailed([_error("confluence-settings", "Укажите ссылку на страницу и токен.")])
        page = parse_page_url(saved["url"])
        page_id = self.page_id(page, saved)
        listing = self._json(f"{page['base']}/rest/api/content/{quote(page_id)}/child/attachment?limit={MAX_ATTACHMENTS}", saved)
        # `_links.base` знает путь контекста, но хост и схема — только со ссылки продакта.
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
            files.append((title, self._get(target, saved)))
        if not files:
            raise ImportFailed([EMPTY])
        return files
