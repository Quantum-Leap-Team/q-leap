#!/usr/bin/env bash
# Первичная настройка сервера для автодеплоя из GitHub Actions (один раз, на сервере под своим пользователем):
#
#   со своего компьютера, из клона репозитория:  scp scripts/server_setup.sh <user>@<сервер>:~/
#   на сервере:                                   bash ~/server_setup.sh
#   (репозиторий приватный, поэтому скачать скрипт по прямой ссылке raw.githubusercontent.com нельзя — 404)
#
# Что делает: ставит Docker с плагином compose (Ubuntu/Debian), создаёт ~/q-leap и .env из примера,
# создаёт SSH-ключ для деплоя и печатает, что положить в секреты репозитория.
# Код на сервер кладёт сам деплой (rsync из GitHub Actions) — доступ сервера к GitHub не нужен.
set -euo pipefail

APP_DIR="${APP_DIR:-$HOME/q-leap}"

if ! command -v docker >/dev/null 2>&1; then
  echo "== Ставлю Docker"
  curl -fsSL https://get.docker.com | sudo sh
fi
sudo usermod -aG docker "$USER" || true
command -v rsync >/dev/null 2>&1 || { sudo apt-get update -qq && sudo apt-get install -y -qq rsync; }

mkdir -p "$APP_DIR"
if [ ! -f "$APP_DIR/.env" ]; then
  cat > "$APP_DIR/.env" <<'ENV'
# Заполните ключ LLM; остальное — по умолчанию (см. .env.example в репозитории)
ALPHA_API_KEY=
ALPHA_API_BASE_URL=https://api.alfahack-gateway26.ru/v1
ALPHA_MODEL=z-ai/glm-5.3-flash
# light (~470 МБ) — для ВМ с 4 ГБ RAM; full (bge-m3, ~2,3 ГБ) — от 8 ГБ
EMBED_MODEL=light
QLEAP_RSS_REFRESH_MIN=30
ENV
  echo "== Создан $APP_DIR/.env — впишите ALPHA_API_KEY"
fi

KEY="$HOME/.ssh/qleap_deploy"
if [ ! -f "$KEY" ]; then
  mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
  ssh-keygen -t ed25519 -N "" -C "qleap-deploy" -f "$KEY" >/dev/null
  cat "$KEY.pub" >> "$HOME/.ssh/authorized_keys"
  chmod 600 "$HOME/.ssh/authorized_keys"
fi

cat <<MSG

== Готово. Добавьте секреты в GitHub: Settings → Secrets and variables → Actions → New repository secret
  DEPLOY_HOST = $(curl -fsS4 ifconfig.me 2>/dev/null || hostname -I | awk '{print $1}')
  DEPLOY_USER = $USER
  DEPLOY_PATH = $APP_DIR
  DEPLOY_KEY  = (весь приватный ключ ниже, вместе со строками BEGIN/END)

$(cat "$KEY")

После этого каждый push в main: CI → при зелёном CI код копируется сюда и выполняется
docker compose up -d --build. Сайт: http://<DEPLOY_HOST>:8000
Перелогиньтесь (или выполните newgrp docker), чтобы docker работал без sudo.
MSG
