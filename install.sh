#!/usr/bin/env bash
#
# Argus one-command installer.
#
#   ./install.sh              # Docker (default)            → https://localhost:8100
#   ./install.sh local        # from source with Bun        → http://localhost:8100
#   ./install.sh dev          # isolated dev from source    → http://localhost:8101
#   ./install.sh docker-dev   # isolated dev container      → https://localhost:8101
#
# Idempotent: safe to re-run. Generates an encrypted-vault master key into .env
# on first run (never overwrites an existing one). Prints how to sign in as the
# first admin (ARGUS_ADMIN_PASSWORD, or the password Argus generated in its log).

set -euo pipefail

MODE="${1:-docker}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

say() { printf '\033[1;36m[argus]\033[0m %s\n' "$1"; }
die() { printf '\033[1;31m[argus] %s\033[0m\n' "$1" >&2; exit 1; }

# 0. An existing Argus container already has a key: reuse it, or its stored
#    credentials could never be decrypted again.
if { [ ! -f .env ] || ! grep -q '^ARGUS_MASTER_KEY=..*' .env; } && command -v docker >/dev/null 2>&1; then
  case "$MODE" in docker-dev|dev) name=argus-dev ;; *) name=argus ;; esac
  EXISTING="$(docker inspect "$name" --format '{{range .Config.Env}}{{println .}}{{end}}' 2>/dev/null | sed -n 's/^ARGUS_MASTER_KEY=//p' | head -1 || true)"
  if [ "${#EXISTING}" -eq 64 ]; then
    if [ -f .env ] && grep -q '^ARGUS_MASTER_KEY=' .env; then
      sed -i.bak "s|^ARGUS_MASTER_KEY=.*|ARGUS_MASTER_KEY=$EXISTING|" .env && rm -f .env.bak
    else
      printf 'ARGUS_MASTER_KEY=%s\n' "$EXISTING" >> .env
    fi
    chmod 600 .env
    say "Found an existing '$name' container: reusing its ARGUS_MASTER_KEY in .env."
  fi
fi

# 1. Master key — the ONE required secret. 32 bytes as 64 hex chars.
if [ ! -f .env ] || ! grep -q '^ARGUS_MASTER_KEY=..*' .env 2>/dev/null; then
  command -v openssl >/dev/null 2>&1 || die "openssl is required to generate ARGUS_MASTER_KEY"
  KEY="$(openssl rand -hex 32)"
  if [ -f .env ]; then
    # replace an empty key line or append
    grep -q '^ARGUS_MASTER_KEY=' .env \
      && sed -i.bak "s|^ARGUS_MASTER_KEY=.*|ARGUS_MASTER_KEY=$KEY|" .env && rm -f .env.bak \
      || printf 'ARGUS_MASTER_KEY=%s\n' "$KEY" >> .env
  else
    printf 'ARGUS_MASTER_KEY=%s\n' "$KEY" > .env
  fi
  chmod 600 .env
  say "Generated ARGUS_MASTER_KEY into .env (keep it safe — lost key = unrecoverable credentials)."
else
  say "Reusing existing ARGUS_MASTER_KEY from .env."
fi

case "$MODE" in docker|docker-dev|local|dev) ;; *) die "Unknown mode '$MODE' (docker | local | dev | docker-dev)" ;; esac

if [ "$MODE" = "docker" ] || [ "$MODE" = "docker-dev" ]; then
  command -v docker >/dev/null 2>&1 || die "Docker is not installed."
  docker info >/dev/null 2>&1 || die "Docker is not running. Start Docker and re-run ./install.sh."
  command -v curl >/dev/null 2>&1 || die "curl is required to check that Argus started."
  ARGUS_MASTER_KEY="$(grep '^ARGUS_MASTER_KEY=' .env | cut -d= -f2)"
  export ARGUS_MASTER_KEY
  if [ "$MODE" = "docker-dev" ]; then
    export ARGUS_DEV_MASTER_KEY="${ARGUS_DEV_MASTER_KEY:-$ARGUS_MASTER_KEY}"
    COMPOSE=(docker compose -f docker-compose.dev.yml)
    TARGET_PORT="${DEV_PORT:-8101}"
    CONTAINER=argus-dev
  else
    COMPOSE=(docker compose)
    TARGET_PORT="${PORT:-8100}"
    CONTAINER=argus
  fi
  # The published image is ready to run; build from source only if it can't be pulled.
  say "Pulling the Argus image…"
  if "${COMPOSE[@]}" pull --quiet; then
    "${COMPOSE[@]}" up -d --no-build --remove-orphans
  else
    say "Could not pull the image — building it from source instead (takes a few minutes)…"
    "${COMPOSE[@]}" up -d --build --remove-orphans
  fi
  say "Waiting for Argus to start…"
  for _ in $(seq 1 90); do
    if curl -fsk "https://localhost:${TARGET_PORT}/api/health" 2>/dev/null | grep -q healthy; then
      FIRST_RUN=""
      if curl -fsk "https://localhost:${TARGET_PORT}/api/auth/setup" 2>/dev/null | grep -q '"firstRun":true'; then
        FIRST_RUN=1
      fi
      say "Argus is running → https://localhost:${TARGET_PORT}"
      say "Your browser will warn about the self-signed certificate once; accept it to continue."
      if [ -n "$FIRST_RUN" ]; then
        PASSWORD_LINE="$(docker logs "$CONTAINER" 2>&1 | grep 'Admin password:' | tail -1 || true)"
        if [ -n "$PASSWORD_LINE" ]; then
          say "Sign in as the admin: ${PASSWORD_LINE#*Created the admin account }"
          say "Argus asks you to choose your own password right after."
        else
          say "Sign in as the admin with ARGUS_ADMIN_USERNAME / ARGUS_ADMIN_PASSWORD from .env."
        fi
      fi
      say "Argus only listens on this machine. To open it to others set ARGUS_BIND=0.0.0.0 in .env."
      say "Forgot a password later? An admin resets it on the Users page, or: docker exec ${CONTAINER} bun run auth:reset-password <username>"
      exit 0
    fi
    sleep 1
  done
  die "Argus did not start in time — check: ${COMPOSE[*]} logs"
fi

# Local path.
command -v bun >/dev/null 2>&1 || die "Bun is not installed. See https://bun.sh"
if [ "$MODE" = "dev" ]; then
  export ARGUS_ENV=dev
  export PORT="${PORT:-8101}"
  export ARGUS_DB_PATH="${ARGUS_DB_PATH:-./data/argus-dev.db}"
fi
say "Installing dependencies…"
bun install
say "Applying migrations…"
bun run db:migrate
say "Seeding the default report template…"
bun run db:seed
say "First run: Argus creates the admin from ARGUS_ADMIN_USERNAME / ARGUS_ADMIN_PASSWORD, or prints a generated admin password in its output when it starts."
if [ "$MODE" = "dev" ]; then
  say "Starting isolated dev server → http://localhost:${PORT} (DB: ${ARGUS_DB_PATH})  (Ctrl-C to stop)"
  exec bun run dev
fi
say "Building…"
bun run build
say "Starting Argus → http://localhost:${PORT:-8100}  (Ctrl-C to stop)"
exec bun run start
