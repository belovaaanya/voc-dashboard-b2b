#!/usr/bin/env bash
# DMG для первой установки на macOS: окно с приложением и ярлыком «Программы» (docs/desktop-app.md).
# Использование: app/make_dmg.sh "dist/VOC Dashboard.app" dist/VOC-Dashboard-macOS.dmg
set -euo pipefail

app=$1
output=$2
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT

# ditto сохраняет симлинки и подпись внутри .app.
ditto "$app" "$staging/$(basename "$app")"
ln -s /Applications "$staging/Applications"
rm -f "$output"
hdiutil create -volname "VOC Dashboard" -srcfolder "$staging" -fs HFS+ -format UDZO -ov -quiet "$output"
