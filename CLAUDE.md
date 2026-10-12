# Claude Code

Перед планированием и изменениями прочитай [AGENTS.md](AGENTS.md).
Он содержит общие правила проекта, карту документации и команды проверки
для Claude Code, Codex и других coding agents.

Прочитай документы по задаче, перечисленные в `AGENTS.md`: ссылки не заменяют
чтение файлов. Не дублируй общие правила в этом файле.

<!-- claude-reflect: learned rules (saved from the band; edit freely) -->
## Learned rules
- Use the internal bank LLM, not Claude, for this project's insight agent; follow the integration in insight_agent_sol.py.
- After every code edit or change, record what was changed so earlier decisions can be checked when later fix requests conflict with them.
<!-- end claude-reflect -->
