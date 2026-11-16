"""Обновление приложения из релизов открытого репозитория (docs/desktop-app.md, «Релиз и обновления»).

Релиз — тег `desktop-vX.Y.Z` с архивами `VOC-Dashboard-macOS.zip` и
`VOC-Dashboard-Windows.zip`. Приложение при запуске и раз в 12 часов смотрит последний
релиз; новее своей версии — окно показывает «Доступна новая версия». По кнопке
архив скачивается, сверяется с SHA-256 из релиза, приложение заменяется на
месте и перезапускается. Данные приложения лежат отдельно и обновлением не
затрагиваются.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import ssl
import subprocess
import sys
import threading
import time
import zipfile
from pathlib import Path
from urllib.request import Request, urlopen

from version import VERSION

# Релизы — в отдельном открытом репозитории: код дашборда закрыт, а скачивать и обновляться нужно без входа в GitHub.
REPOSITORY = "belovaaanya/voc-dashboard-releases"
# VOC_UPDATE_URL — только для проверки обновления на заглушке релиза; по умолчанию GitHub.
LATEST_URL = os.environ.get("VOC_UPDATE_URL") or f"https://api.github.com/repos/{REPOSITORY}/releases/latest"
TAG = re.compile(r"desktop-v(\d+)\.(\d+)\.(\d+)")
ASSETS = {"darwin": "VOC-Dashboard-macOS.zip", "win32": "VOC-Dashboard-Windows.zip"}
APP_BUNDLE = "VOC Dashboard.app"
APP_EXE = "VOC Dashboard.exe"
CHECK_EVERY_S = 12 * 3600
TIMEOUT_S = 20


def tls_context() -> ssl.SSLContext:
    """Хранилище сертификатов ОС: в сети банка HTTPS идёт через корпоративный CA, которого нет в certifi."""
    try:
        import truststore

        return truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    except ImportError:
        return ssl.create_default_context()


def parse_version(text: str | None) -> tuple[int, int, int] | None:
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", text or "")
    return tuple(int(part) for part in match.groups()) if match else None


def release_info(release: dict, platform: str = sys.platform) -> dict | None:
    """Последний релиз в виде, нужном окну, или None, если в нём нет архива этой ОС."""
    match = TAG.fullmatch(release.get("tag_name") or "")
    asset = next((item for item in release.get("assets", []) if item.get("name") == ASSETS.get(platform)), None)
    if not match or asset is None:
        return None
    digest = asset.get("digest") or ""
    return {
        "version": ".".join(match.groups()),
        "notes": (release.get("body") or "").strip()[:2000],
        "url": asset["browser_download_url"],
        "size": asset.get("size"),
        "sha256": digest.removeprefix("sha256:") if digest.startswith("sha256:") else None,
    }


def is_newer(candidate: str, current: str | None = None) -> bool:
    """`dev`-сборка обновлений не предлагает: она собрана не из релиза."""
    mine, theirs = parse_version(VERSION if current is None else current), parse_version(candidate)
    return bool(mine and theirs and theirs > mine)


def installed_path() -> Path | None:
    """Где лежит запущенное приложение: `.app` на macOS, `.exe` на Windows; None — запуск не из сборки."""
    if not getattr(sys, "frozen", False):
        return None
    executable = Path(sys.executable).resolve()
    if sys.platform == "darwin":
        bundle = executable.parents[2]
        return bundle if bundle.suffix == ".app" else None
    if sys.platform == "win32":
        return executable
    return None


def in_applications(path: Path, home: Path | None = None) -> bool:
    """Приложение macOS лежит в «Программах» — общей /Applications или своей ~/Applications.

    Из «Загрузок», с рабочего стола или с подключённого образа замена на месте падает непонятной ошибкой прав
    (неделя 16–22.11): проверяем заранее и говорим, что сделать.
    """
    folders = [Path("/Applications"), (home or Path.home()) / "Applications"]
    return any(path.is_relative_to(folder) and path != folder for folder in folders)


def clean_previous(path: Path | None) -> None:
    """Остаток прошлой замены на Windows: запущенный .exe нельзя удалить, но можно переименовать."""
    if path and sys.platform == "win32":
        try:
            Path(f"{path}.old").unlink(missing_ok=True)
        except OSError:
            pass  # прежний процесс ещё закрывается — удалится при следующей проверке


class UpdateError(Exception):
    pass


class Updater:
    def __init__(self, work_dir: Path, *, fetch=None, platform: str = sys.platform):
        self.work_dir = Path(work_dir)
        self.platform = platform
        self._fetch = fetch or self._http
        self._lock = threading.Lock()
        self._checked_at = 0.0
        self.available: dict | None = None
        self.state = "idle"
        self.error: str | None = None

    @staticmethod
    def _http(url: str, accept: str) -> bytes:
        request = Request(url, headers={"Accept": accept, "User-Agent": f"voc-dashboard/{VERSION}"})
        with urlopen(request, timeout=TIMEOUT_S, context=tls_context()) as response:
            return response.read()

    def status(self) -> dict:
        return {"version": VERSION, "state": self.state, "available": self.available, "error": self.error}

    def check(self, *, force=False) -> dict:
        """Последний релиз GitHub; без сети — тихо остаётся прежнее состояние, дашборд работает и так."""
        with self._lock:
            if not force and time.monotonic() - self._checked_at < CHECK_EVERY_S and self._checked_at:
                return self.status()
            self._checked_at = time.monotonic()
        try:
            info = release_info(json.loads(self._fetch(LATEST_URL, "application/vnd.github+json")), self.platform)
        except Exception:  # noqa: BLE001 — нет сети, VPN, лимит API: обновление подождёт
            return self.status()
        with self._lock:
            if self.state in {"idle", "none", "available"}:
                self.available = info if info and is_newer(info["version"]) else None
                self.state = "available" if self.available else "none"
        return self.status()

    def download(self) -> Path:
        """Архив новой версии, распакованный во временный каталог; контрольная сумма сверяется до распаковки."""
        info = self.available
        if not info:
            raise UpdateError("no-update")
        target = self.work_dir / "update"
        shutil.rmtree(target, ignore_errors=True)
        target.mkdir(parents=True)
        archive = target / "release.zip"
        body = self._fetch(info["url"], "application/octet-stream")
        # Без контрольной суммы релиза архив не ставится: проверить его подлинность нечем.
        if not info["sha256"] or hashlib.sha256(body).hexdigest() != info["sha256"]:
            raise UpdateError("checksum")
        archive.write_bytes(body)
        unpacked = target / "unpacked"
        if self.platform == "darwin":
            # ditto сохраняет симлинки и права внутри .app; zipfile их теряет.
            subprocess.run(["ditto", "-x", "-k", str(archive), str(unpacked)], check=True)
            found = unpacked / APP_BUNDLE
        else:
            with zipfile.ZipFile(archive) as bundle:
                bundle.extractall(unpacked)
            found = unpacked / APP_EXE
        if not found.exists():
            raise UpdateError("archive")
        return found

    def replace(self, new: Path, current: Path) -> Path:
        """Новая версия встаёт на место прежней; при ошибке прежняя возвращается."""
        if self.platform == "darwin":
            backup = self.work_dir / "update" / f"previous-{int(time.time())}.app"
            shutil.move(str(current), str(backup))
            try:
                shutil.move(str(new), str(current))
            except BaseException:
                shutil.move(str(backup), str(current))
                raise
            subprocess.run(["xattr", "-dr", "com.apple.quarantine", str(current)], check=False)
            return current
        backup = Path(f"{current}.old")
        backup.unlink(missing_ok=True)
        os.replace(current, backup)
        try:
            shutil.move(str(new), str(current))
        except BaseException:
            os.replace(backup, current)
            raise
        return current

    def install(self, restart) -> None:
        """Скачать, заменить и перезапустить; `restart(path)` закрывает окно и запускает новую версию."""
        current = installed_path()
        if current is None or restart is None:
            raise UpdateError("not-installed")
        # macOS запускает приложение из «Загрузок» с копии только для чтения — заменить её нельзя.
        if "/AppTranslocation/" in str(current):
            raise UpdateError("translocated")
        if self.platform == "darwin" and not in_applications(current):
            raise UpdateError("outside-applications")
        with self._lock:
            if self.state == "installing":
                raise UpdateError("busy")
            self.state, self.error = "installing", None
        try:
            replaced = self.replace(self.download(), current)
        except Exception as error:
            with self._lock:
                self.state = "available"
                self.error = error.args[0] if isinstance(error, UpdateError) else (
                    "permission" if isinstance(error, PermissionError) else "failed")
            raise UpdateError(self.error) from error
        # Новая версия уже на месте: повторная установка не нужна, даже если перезапуск не удался.
        with self._lock:
            self.state, self.available = "installed", None
        try:
            restart(replaced)
        except Exception as error:
            raise UpdateError("restart") from error


def launch(path: Path) -> None:
    """Запуск новой версии отдельным процессом: прежний сразу после этого закрывается."""
    if sys.platform == "darwin":
        # `open` запускает через launchd без окружения родителя: переопределения каталога и адресов передаются явно.
        env = [arg for key in ("VOC_APP_DATA", "VOC_UPDATE_URL", "VOC_FEEDBACK_URL", "VOC_CONFLUENCE_URL") if os.environ.get(key)
               for arg in ("--env", f"{key}={os.environ[key]}")]
        subprocess.Popen(["open", "-n", *env, str(path)])
    else:
        flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        # Иначе новый onefile-процесс примет себя за дочерний прежнего и возьмёт его каталог распаковки.
        environment = {**os.environ, "PYINSTALLER_RESET_ENVIRONMENT": "1"}
        subprocess.Popen([str(path)], creationflags=flags, close_fds=True, env=environment)
