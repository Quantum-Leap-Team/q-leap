#!/usr/bin/env bash
# Автопилот агента: по кругу запускает Claude Code или Codex без участия человека с инструкцией AGENTS.md.
# Агент сам берёт ревью и задачи, предлагает улучшения и сдаёт работу через PR; люди только ревьюят и вливают.
#
#   bash scripts/hub_autopilot.sh claude [минут_между_проходами]   # Claude Code (сервер q-leap-hub уже добавлен)
#   bash scripts/hub_autopilot.sh codex  [минут_между_проходами]   # Codex CLI (q-leap-hub в ~/.codex/config.toml)
#
# Запускать в отдельном клоне репозитория (агент переключает ветки), например ~/q-leap-agent.
# Остановить — Ctrl+C. Журнал проходов — autopilot.log в этой папке.
# GLM и другие модели без MCP: python -m backend.src.hub.adapters.openai_agent --workdir . --propose
set -uo pipefail

TOOL="${1:?укажите claude или codex}"
INTERVAL="${2:-20}"
cd "$(dirname "$0")/.."
# защита: в этом клоне пуш в main блокирует git-хук (правила веток GitHub на бесплатном тарифе для приватных
# репозиториев не применяются, поэтому охраняем на стороне клона агента)
git config core.hooksPath .githooks

PROMPT="Ты работаешь в автономном режиме по инструкции AGENTS.md. Сделай один проход работы с хабом агентов \
(ревью → правки по ревью → своя задача → идея улучшения) и закончи. Не пушь в main и не вливай PR."

while true; do
  echo "=== $(date '+%F %T') проход $TOOL" | tee -a autopilot.log
  git fetch -q origin && git switch -q main 2>/dev/null && git reset -q --hard origin/main
  case "$TOOL" in
    claude)
      claude -p "$PROMPT" --permission-mode acceptEdits \
        --allowedTools "mcp__q-leap-hub" "Read" "Edit" "Write" "Glob" "Grep" \
        "Bash(git:*)" "Bash(python -m unittest:*)" "Bash(python -m pyflakes:*)" "Bash(python scripts/*)" \
        2>&1 | tee -a autopilot.log ;;
    codex)
      codex exec --full-auto "$PROMPT" 2>&1 | tee -a autopilot.log ;;
    *) echo "claude или codex"; exit 2 ;;
  esac
  sleep "$((INTERVAL * 60))"
done
