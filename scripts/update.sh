#!/usr/bin/env bash
# Terapkan update dari Git di mesin ini.
# Di mesin lokal: hanya memperbarui source.
# Di STB (Docker + /dev/snd + .env): sekaligus rebuild/recreate container.
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "ERROR: $PROJECT_ROOT bukan repositori Git." >&2
  exit 1
fi

before="$(git rev-parse --short HEAD)"
git pull --ff-only
after="$(git rev-parse --short HEAD)"
if [ "$before" = "$after" ]; then
  echo "[update] Kode sudah terbaru ($after)."
else
  echo "[update] Diperbarui: $before -> $after"
fi

if command -v docker >/dev/null 2>&1 \
  && docker compose version >/dev/null 2>&1 \
  && [ -f docker-compose.stb.yml ] \
  && [ -f .env ] \
  && [ -d /dev/snd ]; then
  echo "[update] Lingkungan STB terdeteksi; build ulang dan recreate container..."
  docker compose -f docker-compose.yml -f docker-compose.stb.yml up -d --build
  docker compose -f docker-compose.yml -f docker-compose.stb.yml ps
  if command -v curl >/dev/null 2>&1; then
    health_port="$(sed -n 's/^HOST_PORT=//p' .env 2>/dev/null | tail -n 1)"
    health_port="${health_port%$'\r'}"
    health_port="${health_port%\"}"
    health_port="${health_port#\"}"
    health_port="${health_port:-8787}"
    echo "[update] Health:"
    curl -sS --max-time 5 "http://127.0.0.1:${health_port}/api/health" || true
    echo
  fi
else
  echo "[update] Mode mesin lokal: source sudah diperbarui."
  echo "[update] Jika perlu, jalankan: npm ci && npm run build"
fi
