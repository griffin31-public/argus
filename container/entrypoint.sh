#!/bin/sh
# Checks the key, applies migrations and seeds, then runs the command (the app
# by default, or the worker). tini is PID 1, so exec hands signals straight on.
set -eu

if [ -z "${ARGUS_MASTER_KEY:-}" ] && [ -z "${ARGUS_MASTER_KEY_FILE:-}" ]; then
  echo "[argus] Set ARGUS_MASTER_KEY or ARGUS_MASTER_KEY_FILE. ./install.sh creates one." >&2
  exit 1
fi
# A real read, not [ -r ]: shared folders on Docker Desktop and Colima report
# root-owned 0600 files as unreadable even though reading them works.
if [ -n "${ARGUS_MASTER_KEY_FILE:-}" ] && ! head -c1 "$ARGUS_MASTER_KEY_FILE" >/dev/null 2>&1; then
  echo "[argus] Can't read ARGUS_MASTER_KEY_FILE ($ARGUS_MASTER_KEY_FILE). On Linux it must be readable by uid 1000." >&2
  exit 1
fi

# Only the web/all container migrates; the worker waits for it to be healthy.
if [ "${ARGUS_PROCESS_ROLE:-all}" != "worker" ]; then
  bun run db:migrate
  bun run db:seed
fi

exec "$@"
