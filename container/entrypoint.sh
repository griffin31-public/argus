#!/bin/sh
# Checks the key, applies migrations and seeds, then runs the command (the app
# by default, or the worker). tini is PID 1, so exec hands signals straight on.
set -eu

if [ -z "${ARGUS_MASTER_KEY:-}" ] && [ -z "${ARGUS_MASTER_KEY_FILE:-}" ]; then
  echo "[argus] Set ARGUS_MASTER_KEY or ARGUS_MASTER_KEY_FILE. ./install.sh creates one." >&2
  exit 1
fi
# A real read, not [ -r ]: shared folders on Docker Desktop and Colima report
# root-owned 0600 files as unreadable even though reading them works. Empty counts as missing.
if [ -n "${ARGUS_MASTER_KEY_FILE:-}" ] && [ -z "$(head -c1 "$ARGUS_MASTER_KEY_FILE" 2>/dev/null)" ]; then
  echo "[argus] Can't read ARGUS_MASTER_KEY_FILE, or it is empty ($ARGUS_MASTER_KEY_FILE). On Linux it must be readable by uid 1000." >&2
  exit 1
fi

if [ "${ARGUS_EXISTING_INSTALL:-0}" = 1 ] && [ ! -s "${ARGUS_DB_PATH:-/app/data/argus.db}" ]; then
  echo "[argus] Existing database missing. Refusing to seed a replacement." >&2
  exit 1
fi

# Only the web/all container migrates; the worker waits for it to be healthy.
if [ "${ARGUS_PROCESS_ROLE:-all}" != "worker" ]; then
  # A new database on an upgrade usually means the data is still in the old
  # Docker volume, which install.sh moves into ./data.
  if [ ! -s "${ARGUS_DB_PATH:-/app/data/argus.db}" ]; then
    echo "[argus] Starting with a new, empty database. Used Argus before? Your data may still be in the old Docker volume argus_argus-data: follow the manual bridge before continuing (INSTALL.md, \"Moving from an older install\")."
  fi
  bun run db:migrate
  bun run db:seed
fi

exec "$@"
