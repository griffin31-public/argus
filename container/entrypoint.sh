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

db=${ARGUS_DB_PATH:-/app/data/argus.db}
role=${ARGUS_PROCESS_ROLE:-all}
marker=${ARGUS_BACKUP_DIR:+$ARGUS_BACKUP_DIR/.argus-initialized}
refuse() {
  echo "[argus] Existing database missing or unsafe. Refusing to seed a replacement. See the manual bridge in INSTALL.md." >&2
  exit 1
}

# The worker must never be the first process to create a database. A surviving
# backup mount also identifies an existing install after a data mount is lost.
for path in "$db" "$db-wal" "$db-shm" "$db-journal"; do
  if [ -L "$path" ] || { [ -e "$path" ] && [ ! -f "$path" ]; }; then refuse; fi
done
if [ ! -s "$db" ]; then
  if [ "${ARGUS_EXISTING_INSTALL:-0}" = 1 ] || [ "$role" = worker ] || [ -e "$marker" ] || [ -L "$marker" ]; then refuse; fi
  if [ -e "$db" ] || [ -e "$db-wal" ] || [ -e "$db-shm" ] || [ -e "$db-journal" ]; then refuse; fi
  echo "[argus] Starting a new database. Existing installations must use the manual bridge in INSTALL.md."
fi

# Only the web/all container migrates; the worker waits for it to be healthy.
if [ "$role" != worker ]; then
  bun run db:migrate
  bun run db:seed
  [ -s "$db" ] || refuse
  if [ -n "$marker" ] && [ ! -d "$marker" ]; then mkdir -m 700 "$marker"; fi
fi

exec "$@"
