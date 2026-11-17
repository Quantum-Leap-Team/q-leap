#!/usr/bin/env bash
# Lock-файл зависимостей с хешами для Docker-образа (Linux x86_64, Python 3.12).
# torch ставится отдельно из CPU-индекса PyTorch (см. backend/Dockerfile), поэтому в lock не входит
# вместе с CUDA-пакетами, которые тянет PyPI-сборка torch. Остальные версии и хеши — по PyPI.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp)
grep -v "extra-index-url" backend/requirements.txt | sed 's/^torch==\(.*\)+cpu/torch==\1/' > "$tmp"
gpu=$(uv pip compile "$tmp" --python-version 3.12 --python-platform x86_64-unknown-linux-gnu --quiet \
      | grep -oE "^(torch|triton|nvidia[a-z0-9-]*|cuda[a-z0-9-]*)==" | tr -d '=')
args=(); for p in $gpu; do args+=(--no-emit-package "$p"); done
# прежний lock — предпочтения для uv: версии уже закреплённых пакетов не меняются без нужды,
# новая зависимость добавляет только себя и то, что ей действительно требуется
[ -f backend/requirements.lock ] && grep -v "^#" backend/requirements.lock > backend/requirements.lock.tmp
uv pip compile "$tmp" --python-version 3.12 --python-platform x86_64-unknown-linux-gnu \
  --generate-hashes --no-header "${args[@]}" -o backend/requirements.lock.tmp
{ echo "# Сгенерировано scripts/lock.sh (uv pip compile, Python 3.12, linux x86_64), с хешами."
  echo "# torch ($(grep -oE '^torch==[^ ]+' backend/requirements.txt)) ставится отдельно из CPU-индекса PyTorch — см. backend/Dockerfile."
  cat backend/requirements.lock.tmp; } > backend/requirements.lock
rm -f backend/requirements.lock.tmp "$tmp"
echo "backend/requirements.lock: $(grep -cE '^[a-z0-9].*==' backend/requirements.lock) пакетов"
