---
name: voc-dashboard-local
description: Use when asked to run, start, or open the VoC dashboard locally («подними сайт локально», «запусти дашборд», «открой сайт») in the alpha/dashboard repo or any of its worktrees, or when start.sh fails with server-source-mismatch on port 8000.
---

# VoC dashboard: local run

The repo's own entry point is `start.sh` (see README, section «Данные»). It checks
`data/voc-dashboard.xlsx`, builds `site/data/` and `dist/anomalies/`, then serves
`site/` on `http://localhost:8000/` via `tools/local_server.py`.

## Steps

1. Root = `git rev-parse --show-toplevel` of the current worktree. Abort with a clear
   message if `data/voc-dashboard.xlsx` is missing — never create or edit the book.
2. Check the port: `lsof -iTCP:8000 -sTCP:LISTEN`.
3. Launch with Bash `run_in_background: true`:
   `bash <root>/start.sh`
4. Wait for readiness with one foreground loop (≤120 s) that exits when port 8000 is
   listening **or** the output file contains `Ошибка`, then print the output file.
   First run installs `tools/requirements.txt` into `.venv` — needs PyPI access.
5. Open `http://localhost:8000/` in the built-in browser (`preview_start` with `url`).
6. Report: checks passed, LLM state line, URL. Keep it to a few lines.

## Outcomes of start.sh

- `Откройте http://localhost:8000/` — new server is up; the background task stays alive.
- `Данные обновлены на уже запущенном сервере` — a server of **this same** folder was
  already running; JSON is rebuilt, just reload the page. The task exits 0 — that's fine.
- `server-source-mismatch` — port 8000 is held by a server of **another** worktree
  (parallel sessions share the port). Find it: `lsof -iTCP:8000 -sTCP:LISTEN -t`, then
  `lsof -a -p <pid> -d cwd`. Tell the user which folder owns it and ask before killing —
  it may belong to another live session.
- A failed `check_data.py` check — the safe report lists codes only; relay them, the
  server is intentionally not started.

## Notes

- «Главный вывод» uses the internal bank LLM gateway only when `SYSTEM_ID`, `AUTH_TOKEN`
  and `LLM_API_URL` are in the project's `.env` or environment (README, section «Данные»);
  start.sh prints the on/off line without values. Never print or pass the token.
- Stop: `TaskStop` on the background task (or Ctrl+C in a terminal).
