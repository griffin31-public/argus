#!/usr/bin/env bash
# Argus installer: builds and starts Argus with Docker Compose.
#   ./install.sh             set up and start      -> https://localhost:8100
#   ./install.sh --no-start  only create .env, the secret files and the folders
#   ./install.sh --help
# Safe to re-run. It never replaces or duplicates an existing master key.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

say() { printf '\033[1;36m[argus]\033[0m %s\n' "$1"; }
die() { printf '\033[1;31m[argus] %s\033[0m\n' "$1" >&2; exit 1; }
env_get() { sed -n "s/^$1=//p" .env | tail -1; }

START=1
case "${1:-}" in
  "") ;;
  --no-start) START=0 ;;
  -h|--help) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) die "Unknown option '$1'. See ./install.sh --help" ;;
esac

# 1. Docker and Compose v2
command -v docker >/dev/null 2>&1 || die "Docker is not installed."
docker info >/dev/null 2>&1 || die "Docker is not running. Start it and re-run ./install.sh."
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is required (docker compose)."

# 2. .env
if [ ! -f .env ]; then
  cp .env.example .env
  say "Created .env from .env.example."
fi
chmod 600 .env

# 3. Master key: one file, never a second key.
KEY_FILE="$(env_get ARGUS_MASTER_KEY_PATH)"
KEY_FILE="${KEY_FILE:-./secrets/argus_master_key}"
if [ -s "$KEY_FILE" ]; then
  say "Using the master key in $KEY_FILE."
else
  # An older install kept the key in this checkout's .env: move it. Never take a
  # key from a container, which may belong to another install.
  KEY="$(env_get ARGUS_MASTER_KEY)"
  if [ -n "$KEY" ]; then
    say "Moved the existing master key to $KEY_FILE."
  else
    command -v openssl >/dev/null 2>&1 || die "openssl is required to generate the master key."
    KEY="$(openssl rand -hex 32)"
    say "Generated a new master key in $KEY_FILE."
    say "Keep a copy somewhere safe: without it, stored credentials can't be decrypted."
  fi
  mkdir -p "$(dirname "$KEY_FILE")"
  (umask 077; printf '%s' "$KEY" > "$KEY_FILE")
  sed -i.bak '/^ARGUS_MASTER_KEY=/d' .env && rm -f .env.bak
fi

# 4. First admin password: a Compose secret file, so it never shows in
#    `docker inspect`. Empty means Argus generates one and prints it to its log.
PASSWORD_FILE=./secrets/argus_admin_password
PASSWORD="$(env_get ARGUS_ADMIN_PASSWORD)"
# Compose strips one pair of quotes around a .env value; do the same.
case "$PASSWORD" in
  \"*\") PASSWORD="${PASSWORD:1:${#PASSWORD}-2}" ;;
  \'*\') PASSWORD="${PASSWORD:1:${#PASSWORD}-2}" ;;
esac
mkdir -p "$(dirname "$PASSWORD_FILE")"
if [ -n "$PASSWORD" ]; then
  if [ -s "$PASSWORD_FILE" ]; then
    say "Removed ARGUS_ADMIN_PASSWORD from .env; $PASSWORD_FILE already has a password."
  else
    (umask 077; printf '%s' "$PASSWORD" > "$PASSWORD_FILE")
    say "Moved ARGUS_ADMIN_PASSWORD from .env to $PASSWORD_FILE."
  fi
fi
sed -i.bak '/^ARGUS_ADMIN_PASSWORD=/d' .env && rm -f .env.bak
[ -e "$PASSWORD_FILE" ] || (umask 077; : > "$PASSWORD_FILE")

# 5. Folders. The container runs as uid 1000; on Linux the bind mounts and the
#    secret files must belong to it.
mkdir -p data backups

# Older versions kept the data in a Docker volume. Copy it into ./data once, only
# while ./data has no database, so a live database is never overwritten.
OLD_VOLUME="$(env_get COMPOSE_PROJECT_NAME)"
OLD_VOLUME="${COMPOSE_PROJECT_NAME:-${OLD_VOLUME:-$(basename "$ROOT")}}"
OLD_VOLUME="$(printf '%s' "$OLD_VOLUME" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')_argus-data"
if [ ! -s data/argus.db ] && docker volume inspect "$OLD_VOLUME" >/dev/null 2>&1 \
  && docker run --rm -v "$OLD_VOLUME":/from:ro alpine test -s /from/argus.db; then
  # Stop whatever still uses the old volume, so the copy is consistent.
  OLD_CONTAINERS="$(docker ps -q --filter "volume=$OLD_VOLUME")"
  if [ -n "$OLD_CONTAINERS" ]; then
    say "Stopping the old Argus container to copy its data..."
    # shellcheck disable=SC2086
    docker stop $OLD_CONTAINERS >/dev/null
  fi
  say "Copying your data from the old Docker volume $OLD_VOLUME to ./data..."
  docker run --rm -v "$OLD_VOLUME":/from:ro -v "$ROOT/data":/to alpine \
    sh -c 'cp -a /from/. /to/ && chown -R 1000:1000 /to' \
    || die "Could not copy the data from $OLD_VOLUME. See 'Moving from an older install' in INSTALL.md."
  say "Copied. The old volume stays as it was; remove it with: docker volume rm $OLD_VOLUME"
fi

if [ "$(uname -s)" = "Linux" ]; then
  for p in data backups "$KEY_FILE" "$PASSWORD_FILE"; do
    [ "$(stat -c %u "$p")" = "1000" ] && continue
    if [ "$(id -u)" = "0" ]; then chown 1000:1000 "$p"; else sudo chown 1000:1000 "$p"; fi
  done
fi

if [ "$START" = "0" ]; then
  say "Ready. Start Argus with: docker compose up -d --build"
  exit 0
fi

# 6. Build and start
say "Building and starting Argus (the first build takes a few minutes)..."
docker compose up -d --build --remove-orphans

# 7. Wait for Docker's own health check
say "Waiting for Argus to start..."
status=starting
for _ in $(seq 1 60); do
  status="$(docker inspect -f '{{.State.Health.Status}}' argus 2>/dev/null || echo missing)"
  case "$status" in
    healthy) break ;;
    unhealthy) die "Argus is unhealthy. Check: docker compose logs argus" ;;
  esac
  sleep 2
done
[ "$status" = "healthy" ] || die "Argus did not start in time. Check: docker compose logs argus"

# 8. Next steps
PORT="$(env_get PORT)"; PORT="${PORT:-8100}"
say "Argus is running -> https://localhost:${PORT}"
say "Your browser will warn about the self-signed certificate once; accept it to continue."
# Until someone signs in, every start logs the first admin's password.
PASSWORD_LINE="$(docker compose logs argus 2>&1 | grep 'Admin password:' | tail -1 || true)"
if [ -n "$PASSWORD_LINE" ]; then
  say "Sign in as the admin. Admin password: ${PASSWORD_LINE##*Admin password: }"
  say "Argus asks you to choose your own password right after."
fi
say "Forgot a password later? docker compose exec argus bun run auth:reset-password <username>"
