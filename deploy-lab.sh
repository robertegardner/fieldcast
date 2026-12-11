#!/usr/bin/env bash
set -euo pipefail

# FieldCast One-Command Lab Linux Server Installer
# Supports Docker Compose (preferred) or direct Node.js (v20+).
# Automatically detects an available port starting from HOST_PORT/PORT (default 3000).

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

echo "==> FieldCast Lab Installer (${APP_DIR})"

if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
  echo "==> Created .env from .env.example"
fi

# Read a variable from .env (last matching line, quotes stripped)
read_env_var() {
  local key="$1"
  [ -f .env ] || return 0
  awk -F= -v k="$key" '$1 ~ "^[[:space:]]*" k "[[:space:]]*$" {
    val = substr($0, index($0, "=") + 1)
    gsub(/^[[:space:]]+|[[:space:]]+$/, "", val)
    gsub(/^["'\'']|["'\'']$/, "", val)
    print val
  }' .env | tail -n 1
}

# Update or append KEY=VALUE in .env
set_env_var() {
  local key="$1"
  local value="$2"
  touch .env
  if grep -qE "^[[:space:]]*${key}=" .env; then
    local tmp
    tmp="$(mktemp)"
    awk -v k="$key" -v v="$value" '
      $0 ~ "^[[:space:]]*" k "=" { print k "=" v; next }
      { print }
    ' .env > "$tmp"
    mv "$tmp" .env
  else
    printf '\n%s=%s\n' "$key" "$value" >> .env
  fi
}

# Returns 0 if TCP port is currently in use on this host, 1 if available
is_port_in_use() {
  local port="$1"

  # 1. ss (standard on modern Linux; checks both IPv4 and IPv6 listeners)
  if command -v ss >/dev/null 2>&1; then
    if [ -n "$(ss -Htln "( sport = :${port} )" 2>/dev/null)" ]; then
      return 0
    fi
  fi

  # 2. lsof fallback
  if command -v lsof >/dev/null 2>&1; then
    if lsof -iTCP:"${port}" -sTCP:LISTEN -Pn >/dev/null 2>&1; then
      return 0
    fi
  fi

  # 3. netstat fallback
  if command -v netstat >/dev/null 2>&1; then
    if netstat -tln 2>/dev/null | awk '{print $4}' | grep -qE "[:.]${port}$"; then
      return 0
    fi
  fi

  # 4. Real bind probe via python3 or node
  if command -v python3 >/dev/null 2>&1; then
    if ! python3 -c "import socket, sys; s = socket.socket(socket.AF_INET, socket.SOCK_STREAM); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(('0.0.0.0', int(sys.argv[1]))); s.close()" "$port" 2>/dev/null; then
      return 0
    fi
  elif command -v node >/dev/null 2>&1; then
    if ! node -e "const net=require('net'); const s=net.createServer(); s.once('error',()=>process.exit(1)); s.listen(Number(process.argv[1]),'0.0.0.0',()=>s.close(()=>process.exit(0)));" "$port" 2>/dev/null; then
      return 0
    fi
  fi

  return 1
}

find_available_port() {
  local start_port="$1"
  local own_port="${2:-}"
  local max_tries=100
  local port="$start_port"
  local i=0

  while [ "$i" -lt "$max_tries" ] && [ "$port" -le 65535 ]; do
    if [ -n "$own_port" ] && [ "$port" = "$own_port" ]; then
      echo "$port"
      return 0
    fi
    if ! is_port_in_use "$port"; then
      echo "$port"
      return 0
    fi
    port=$((port + 1))
    i=$((i + 1))
  done

  return 1
}

# Determine preferred starting port (shell env > .env HOST_PORT > .env PORT > 3000)
PREFERRED_PORT="${HOST_PORT:-$(read_env_var HOST_PORT)}"
if [ -z "$PREFERRED_PORT" ]; then
  PREFERRED_PORT="${PORT:-$(read_env_var PORT)}"
fi
PREFERRED_PORT="${PREFERRED_PORT:-3000}"

if ! [[ "$PREFERRED_PORT" =~ ^[0-9]+$ ]] || [ "$PREFERRED_PORT" -lt 1 ] || [ "$PREFERRED_PORT" -gt 65535 ]; then
  echo "WARNING: Invalid port '${PREFERRED_PORT}', falling back to 3000."
  PREFERRED_PORT=3000
fi

# Optional host-network mode for LAN mDNS auto-discovery (Google TV Wireless Debugging)
HOST_NETWORK_VAL="${HOST_NETWORK:-$(read_env_var HOST_NETWORK)}"
for arg in "$@"; do
  if [ "$arg" = "--host-network" ] || [ "$arg" = "--host-net" ]; then
    HOST_NETWORK_VAL="true"
  fi
done

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  # If the existing fieldcast container is already holding a port, allow reusing it on redeploys
  OWN_PORT="$(docker port fieldcast 3000/tcp 2>/dev/null | awk -F: 'NR==1 {print $NF}' || true)"
  if [ -z "$OWN_PORT" ] && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx 'fieldcast'; then
    OWN_PORT="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' fieldcast 2>/dev/null | awk -F= '$1=="PORT"{print $2}' | tail -n 1 || true)"
  fi

  CHOSEN_PORT="$(find_available_port "$PREFERRED_PORT" "$OWN_PORT")" || {
    echo "ERROR: Could not find an available port starting from ${PREFERRED_PORT}."
    exit 1
  }

  if [ "$CHOSEN_PORT" != "$PREFERRED_PORT" ]; then
    echo "==> Port ${PREFERRED_PORT} is already in use; auto-selected available port ${CHOSEN_PORT}."
  else
    echo "==> Using port ${CHOSEN_PORT}."
  fi

  set_env_var HOST_PORT "$CHOSEN_PORT"
  export HOST_PORT="$CHOSEN_PORT"

  if [ "$HOST_NETWORK_VAL" = "true" ] || [ "$HOST_NETWORK_VAL" = "1" ]; then
    set_env_var HOST_NETWORK "true"
    echo "==> Docker Compose (HOST NETWORK / mDNS auto-discovery enabled) on port ${CHOSEN_PORT}..."
    docker compose -f docker-compose.host.yml up -d --build
  else
    echo "==> Docker Compose detected. Building and starting FieldCast container on port ${CHOSEN_PORT}..."
    docker compose up -d --build
  fi
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || echo 'localhost')"
  echo ""
  echo "FieldCast is running!"
  echo "  Web UI:         http://${LAN_IP}:${CHOSEN_PORT}"
  echo "  Chromebook APK: http://${LAN_IP}:${CHOSEN_PORT}/downloads/fieldcast-chromebook.apk"
  echo ""
  echo "Open the Web UI and click 'Tuners & Lab' to connect Jellyfin, Plex, HDHomeRun, or Google TV Streamer."
  exit 0
fi

if command -v node >/dev/null 2>&1; then
  CHOSEN_PORT="$(find_available_port "$PREFERRED_PORT")" || {
    echo "ERROR: Could not find an available port starting from ${PREFERRED_PORT}."
    exit 1
  }

  if [ "$CHOSEN_PORT" != "$PREFERRED_PORT" ]; then
    echo "==> Port ${PREFERRED_PORT} is already in use; auto-selected available port ${CHOSEN_PORT}."
  else
    echo "==> Using port ${CHOSEN_PORT}."
  fi

  set_env_var PORT "$CHOSEN_PORT"

  echo "==> Docker not found; installing Node.js dependencies..."
  npm ci --omit=dev 2>/dev/null || npm install --omit=dev
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || echo 'localhost')"
  echo ""
  echo "==> Dependencies installed. Start FieldCast with:"
  echo "    cd ${APP_DIR} && npm start"
  echo "  Web UI:         http://${LAN_IP}:${CHOSEN_PORT}"
  echo "  Chromebook APK: http://${LAN_IP}:${CHOSEN_PORT}/downloads/fieldcast-chromebook.apk"
  exit 0
fi

echo "ERROR: Neither Docker Compose nor Node.js 20+ was found on this server."
echo "Install Docker (https://docs.docker.com/engine/install/) or Node.js 22+, then re-run ./deploy-lab.sh"
exit 1
