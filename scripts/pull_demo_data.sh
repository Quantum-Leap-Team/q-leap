#!/usr/bin/env bash
# Забрать с сервера архив новостей, накопленный автообновлением RSS (data/news_archive/), чтобы проверка
# не зависела от доступа к источникам:
#
#   bash scripts/pull_demo_data.sh lonerry@153.51.167.45
#
# Затем: git add data/news_archive && git commit -m "Архив новостей для демо" && git push
set -euo pipefail
HOST="${1:?Укажите сервер: пользователь@адрес}"
APP_DIR="${APP_DIR:-q-leap}"
cd "$(dirname "$0")/.."

echo "== Забираю архив новостей"
rsync -az "$HOST:$APP_DIR/data/news_archive/" data/news_archive/

python3 - <<'PY'
import json, pathlib
rows = [json.loads(l) for l in pathlib.Path("data/news_archive/news_archive.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
dates = sorted(r.get("published") or "" for r in rows if r.get("published"))
print(f"Архив новостей: {len(rows)} шт., {dates[0][:10]} — {dates[-1][:10]}")
PY
