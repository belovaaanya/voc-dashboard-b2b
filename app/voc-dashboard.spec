# PyInstaller: `pyinstaller app/voc-dashboard.spec` из корня репозитория (docs/desktop-app.md).
# macOS — `dist/VOC Dashboard.app`, Windows — один файл `dist/VOC Dashboard.exe`.
import subprocess
import sys
from pathlib import Path

ROOT = Path(SPECPATH).parent
SITE = ROOT / "site"
# site/data — локальная сборка, в ней может лежать реальная выгрузка; site/fixture — синтетика, site/dev — страница
# разработки. В приложении нет никаких данных: без загруженных листов дашборд пуст (docs/desktop-app.md).
EXCLUDED = {SITE / "data", SITE / "fixture", SITE / "dev"}


def site_files():
    """Файлы git и новые неигнорируемые: игнорируемое в site/ (сборки, выгрузки) в приложение не попадает."""
    try:
        listed = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "site"], cwd=ROOT, capture_output=True, check=True).stdout
        return [ROOT / name for name in listed.decode().split("\0") if name]
    except (OSError, subprocess.CalledProcessError):
        return [path for path in SITE.rglob("*") if path.is_file() and path.name != ".DS_Store"]


datas = [
    (str(path), str(path.parent.relative_to(ROOT)))
    for path in sorted(site_files())
    if path.is_file() and not any(parent in EXCLUDED for parent in path.parents)
]

analysis = Analysis(
    [str(ROOT / "app" / "voc_desktop.py")],
    pathex=[str(ROOT / "tools"), str(ROOT / "app")],
    datas=datas,
    # build_config пишет workflow перед сборкой; без него выключены отзывы и загрузка из Confluence.
    hiddenimports=["truststore", "build_config"],
    excludes=["openpyxl", "tkinter"],
)
pyz = PYZ(analysis.pure)

if sys.platform == "darwin":
    exe = EXE(pyz, analysis.scripts, [], exclude_binaries=True, name="VOC Dashboard", console=False, icon=str(ROOT / "app" / "icon.icns"))
    collected = COLLECT(exe, analysis.binaries, analysis.datas, name="VOC Dashboard")
    app = BUNDLE(
        collected,
        name="VOC Dashboard.app",
        icon=str(ROOT / "app" / "icon.icns"),
        bundle_identifier="io.github.belovaaanya.voc-dashboard",
        info_plist={"NSHighResolutionCapable": True, "LSMinimumSystemVersion": "11.0"},
    )
else:
    exe = EXE(pyz, analysis.scripts, analysis.binaries, analysis.datas, [], name="VOC Dashboard", console=False, icon=str(ROOT / "app" / "icon.ico"))
