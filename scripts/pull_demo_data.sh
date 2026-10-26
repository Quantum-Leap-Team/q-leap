#!/usr/bin/env bash
# Забрать с сервера данные для демо, чтобы проверка не зависела ни от ключа LLM, ни от доступа к источникам:
#   * архив новостей, накопленный автообновлением RSS (data/news_archive/);
#   * сохранённые ответы моделей — полные AI-разборы для демо-учёток (data/snapshot/insights/).
#
#   bash scripts/pull_demo_data.sh lonerry@158.160.246.79            # только забрать
#   bash scripts/pull_demo_data.sh lonerry@158.160.246.79 --snapshot # сначала построить разборы на сервере (нужен ключ)
#
# Затем: git add data/news_archive data/snapshot && git commit -m "Данные для демо" && git push
set -euo pipefail
HOST="${1:?Укажите сервер: пользователь@адрес}"
APP_DIR="${APP_DIR:-q-leap}"
cd "$(dirname "$0")/.."

if [ "${2:-}" = "--snapshot" ]; then
  echo "== Строю AI-разборы на сервере (живые модели, ключ из .env сервера)"
  ssh "$HOST" "cd '$APP_DIR' && docker compose exec -T backend python scripts/make_snapshot.py --events 3"
fi

echo "== Забираю архив новостей и сохранённые разборы"
rsync -az "$HOST:$APP_DIR/data/news_archive/" data/news_archive/
mkdir -p data/snapshot/insights
rsync -az "$HOST:$APP_DIR/data/snapshot/insights/" data/snapshot/insights/

python3 - <<'PY'
import json, pathlib
rows = [json.loads(l) for l in pathlib.Path("data/news_archive/news_archive.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
dates = sorted(r.get("published") or "" for r in rows if r.get("published"))
print(f"Архив новостей: {len(rows)} шт., {dates[0][:10]} — {dates[-1][:10]}")
print(f"Сохранённых AI-разборов: {len(list(pathlib.Path('data/snapshot/insights').glob('ins_*.json')))}")
PY
