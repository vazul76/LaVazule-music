#!/usr/bin/env bash
# Deploy LaVazule Music ke server audio (mis. STB Armbian) lewat SSH + tar.
# Script tidak menyalin .env, data/, node_modules/, dist/, tests/, atau .git/.
#
# Pemakaian:
#   STB_HOST=IP-SERVER STB_PORT=22 STB_USER=root ./scripts/deploy-stb.sh
#
# Opsional:
#   REMOTE_DIR=/opt/lavazule-music
#   SSH_OPTS="-o StrictHostKeyChecking=accept-new"
set -euo pipefail

STB_HOST="${STB_HOST:-}"
STB_USER="${STB_USER:-root}"
STB_PORT="${STB_PORT:-22}"
REMOTE_DIR="${REMOTE_DIR:-/opt/lavazule-music}"

if [ -z "$STB_HOST" ]; then
  echo "ERROR: STB_HOST belum diisi. Contoh: STB_HOST=IP-SERVER STB_PORT=22 ./scripts/deploy-stb.sh" >&2
  exit 1
fi

REMOTE="${STB_USER}@${STB_HOST}"
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

echo "[deploy] Mengirim proyek ke ${REMOTE}:${REMOTE_DIR}..."
# shellcheck disable=SC2086
tar -czf - \
  --exclude='./node_modules' \
  --exclude='./dist' \
  --exclude='./data' \
  --exclude='./.git' \
  --exclude='./.env' \
  --exclude='./.env.*' \
  --exclude='./.npmrc' \
  --exclude='./.vscode' \
  --exclude='./.idea' \
  --exclude='./tests' \
  --exclude='./coverage' \
  --exclude='./logs' \
  --exclude='./*.log' \
  --exclude='./*.tgz' \
  --exclude='./*.tar.gz' \
  --exclude='./*.pem' \
  --exclude='./*.key' \
  --exclude='./*.p12' \
  --exclude='./*.pfx' \
  . | ssh -p "$STB_PORT" ${SSH_OPTS:-} "$REMOTE" "
    set -eu
    mkdir -p '$REMOTE_DIR'
    tar -xzf - -C '$REMOTE_DIR'
    cd '$REMOTE_DIR'
    if [ ! -f .env ]; then
      echo 'ERROR: $REMOTE_DIR/.env belum ada. Salin .env.example ke .env lalu isi konfigurasi.' >&2
      exit 1
    fi
    docker compose -f docker-compose.yml -f docker-compose.stb.yml up -d --build
    docker compose -f docker-compose.yml -f docker-compose.stb.yml ps
  "
echo "[deploy] Selesai. Log: ssh -p ${STB_PORT} ${REMOTE} 'cd ${REMOTE_DIR} && docker compose -f docker-compose.yml -f docker-compose.stb.yml logs -f app'"
