#!/usr/bin/env bash
set -euo pipefail

# FieldCast One-Command Lab Linux Server Installer
# Supports Docker Compose (preferred) or direct Node.js (v20+) + optional systemd service.

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

echo "==> FieldCast Lab Installer (${APP_DIR})"

if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
  echo "==> Created .env from .env.example"
fi

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  echo "==> Docker Compose detected. Building and starting FieldCast container..."
  docker compose up -d --build
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || echo 'localhost')"
  echo ""
  echo "FieldCast is running!"
  echo "  Web UI:        http://${LAN_IP}:3000"
  echo "  Chromebook APK: http://${LAN_IP}:3000/downloads/fieldcast-chromebook.apk"
  echo ""
  echo "Open the Web UI and click 'Tuners & Lab' to connect Jellyfin, Plex, HDHomeRun, or M3U."
  exit 0
fi

if command -v node >/dev/null 2>&1; then
  echo "==> Docker not found; installing Node.js dependencies..."
  npm ci --omit=dev 2>/dev/null || npm install --omit=dev
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || echo 'localhost')"
  echo ""
  echo "==> Dependencies installed. Start FieldCast with:"
  echo "    cd ${APP_DIR} && npm start"
  echo "  Web UI:        http://${LAN_IP}:3000"
  echo "  Chromebook APK: http://${LAN_IP}:3000/downloads/fieldcast-chromebook.apk"
  exit 0
fi

echo "ERROR: Neither Docker Compose nor Node.js 20+ was found on this server."
echo "Install Docker (https://docs.docker.com/engine/install/) or Node.js 22+, then re-run ./deploy-lab.sh"
exit 1
