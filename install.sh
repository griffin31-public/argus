#!/usr/bin/env bash
# Argus installer: builds and starts Argus with Docker Compose, and updates it.
#   ./install.sh                  set up and start      -> https://localhost:8100
#   ./install.sh --no-start       only create .env, the secret files and the folders
#   ./install.sh update [--yes] [--edge]  update to the latest release (or main with --edge)
#   ./install.sh rollback [--yes] go back to the version before the last update
#   ./install.sh updater on|off|status   let admins update from the portal (Linux with systemd)
#   ./install.sh --help
# Safe to re-run. It never replaces or duplicates an existing master key.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

if [ -t 1 ]; then
  say() { printf '\033[1;36m[argus]\033[0m %s\n' "$1"; }
  warn() { printf '\033[1;33m[argus] %s\033[0m\n' "$1" >&2; }
  die() { printf '\033[1;31m[argus] %s\033[0m\n' "$1" >&2; exit 1; }
else
  say() { printf '[argus] %s\n' "$1"; }
  warn() { printf '[argus] %s\n' "$1" >&2; }
  die() { printf '[argus] %s\n' "$1" >&2; exit 1; }
fi
# A value from .env, without the one pair of quotes Compose strips.
env_get() {
  local v; v="$(sed -n "s/^$1=//p" .env 2>/dev/null | tail -1)"
  case "$v" in \"*\"|\'*\') v="${v:1:${#v}-2}" ;; esac
  printf '%s' "$v"
}
write_secret() { mkdir -p "$(dirname "$1")"; (umask 077; printf '%s' "$2" > "$1"); }
# Root's commands: directly as root, through sudo otherwise. No prompt when nobody can answer.
as_root() {
  if [ "$(id -u)" = "0" ]; then "$@"
  elif [ -t 0 ]; then sudo "$@"
  else sudo -n "$@"
  fi
}

CMD=install
START=1
YES=0
FROM_PORTAL=0
EDGE=0
UPDATER_ACTION=""
case "${1:-}" in
  "") ;;
  --no-start) START=0 ;;
  update|rollback)
    CMD="$1"; shift
    for a in "$@"; do
      case "$a" in
        --yes|-y) YES=1 ;;
        --from-portal) FROM_PORTAL=1; YES=1 ;;
        --edge) [ "$CMD" = "update" ] || die "--edge applies only to update."; EDGE=1 ;;
        *) die "Unknown option '$a'. See ./install.sh --help" ;;
      esac
    done
    ;;
  updater)
    CMD=updater; UPDATER_ACTION="${2:-status}"
    case "$UPDATER_ACTION" in on|off|status) ;; *) die "Use: ./install.sh updater on|off|status" ;; esac
    ;;
  -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) die "Unknown option '$1'. See ./install.sh --help" ;;
esac

# Where the portal and the updater meet (src/services/update/host.ts).
UPDATE_DIR=data/update
STATUS_FILE="$UPDATE_DIR/update-status.json"
REQUEST_FILE="$UPDATE_DIR/update-request.json"
LOG_FILE="$UPDATE_DIR/update.log"
PREVIOUS_FILE="$UPDATE_DIR/previous"
LOCK_DIR="$UPDATE_DIR/lock"
IMAGE=argus:local
# The version before the last good update (for rollback), and the running version
# while an update is under way (to go back to when it fails).
PREVIOUS_IMAGE=argus:previous
BEFORE_IMAGE=argus:before-update
OLD_IMAGE="$PREVIOUS_IMAGE"

# What the image runs, shown in the portal: passed to the build as args (docker-compose.yml).
export_build_info() {
  ARGUS_VERSION=""; ARGUS_COMMIT=""; ARGUS_COMMIT_DATE=""; ARGUS_BRANCH=""
  if command -v git >/dev/null 2>&1 && git rev-parse --git-dir >/dev/null 2>&1; then
    ARGUS_COMMIT="$(git rev-parse HEAD 2>/dev/null || true)"
    ARGUS_COMMIT_DATE="$(git log -1 --format=%cI 2>/dev/null || true)"
    ARGUS_BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || true)"
    ARGUS_VERSION="$(git describe --tags --exact-match --match 'v[0-9]*.[0-9]*.[0-9]*' 2>/dev/null || true)"
  fi
  if [ -z "$ARGUS_VERSION" ] && [ -f package.json ]; then
    ARGUS_VERSION="$(sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/v\1/p' package.json | head -1)"
  fi
  export ARGUS_VERSION ARGUS_COMMIT ARGUS_COMMIT_DATE ARGUS_BRANCH
}

latest_release_tag() {
  local v
  v="$(git tag --merged origin/main --list 'v[0-9]*.[0-9]*.[0-9]*' 2>/dev/null \
    | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' \
    | sed 's/^v//' \
    | sort -t. -k1,1n -k2,2n -k3,3n \
    | tail -1 || true)"
  [ -n "$v" ] && printf 'v%s' "$v"
}

# The worker container comes along when its profile is in use.
COMPOSE_ARGS=()
compose_args() {
  COMPOSE_ARGS=()
  if docker container inspect argus-worker >/dev/null 2>&1; then COMPOSE_ARGS=(--profile worker); fi
}
compose() { docker compose ${COMPOSE_ARGS[@]+"${COMPOSE_ARGS[@]}"} "$@"; }

# Wait for Docker's own health check. Prints the last status.
wait_healthy() {
  local status=starting container="${2:-argus}"
  for _ in $(seq 1 "${1:-60}"); do
    status="$(docker inspect -f '{{.State.Health.Status}}' "$container" 2>/dev/null || echo missing)"
    case "$status" in healthy|unhealthy) break ;; esac
    sleep 2
  done
  printf '%s' "$status"
}

ask() { # ask "<question>" <default y|n>
  if [ "$YES" = "1" ]; then return 0; fi
  if [ ! -t 0 ]; then [ "$2" = "y" ]; return; fi
  local hint="[y/N]"; [ "$2" = "y" ] && hint="[Y/n]"
  local a; read -r -p "[argus] $1 $hint " a || a=""
  a="${a:-$2}"
  case "$a" in y|Y|yes|YES) return 0 ;; *) return 1 ;; esac
}
has_systemd() { [ "$(uname -s)" = "Linux" ] && [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; }
now_iso() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# ── Setup: .env, master key, admin password, folders ──────────────────────────
setup() {
  command -v docker >/dev/null 2>&1 || die "Docker is not installed."
  docker info >/dev/null 2>&1 || die "Docker is not running. Start it and re-run ./install.sh."
  docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is required (docker compose)."
  local quiet="${ARGUS_UPDATING:-0}"

  # .env
  if [ ! -f .env ]; then
    cp .env.example .env
    say "Created .env from .env.example."
  fi
  chmod 600 .env

  # Master key: one file, never a second key.
  KEY_FILE="$(env_get ARGUS_MASTER_KEY_PATH)"
  KEY_FILE="${KEY_FILE:-./secrets/argus_master_key}"
  if [ -s "$KEY_FILE" ]; then
    [ "$quiet" = "1" ] || say "Using the master key in $KEY_FILE."
  else
    # An older install kept the key in this checkout's .env: move it. Never take a
    # key from a container, which may belong to another install.
    local KEY; KEY="$(env_get ARGUS_MASTER_KEY)"
    if [ -n "$KEY" ]; then
      say "Moved the existing master key to $KEY_FILE."
    else
      command -v openssl >/dev/null 2>&1 || die "openssl is required to generate the master key."
      KEY="$(openssl rand -hex 32)"
      say "Generated a new master key in $KEY_FILE."
      say "Keep a copy somewhere safe: without it, stored credentials can't be decrypted."
    fi
    write_secret "$KEY_FILE" "$KEY"
    sed -i.bak '/^ARGUS_MASTER_KEY=/d' .env && rm -f .env.bak
  fi

  # First admin password: a Compose secret file, so it never shows in
  # `docker inspect`. Empty means Argus generates one and prints it to its log.
  PASSWORD_FILE=./secrets/argus_admin_password
  local PASSWORD; PASSWORD="$(env_get ARGUS_ADMIN_PASSWORD)"
  if [ -n "$PASSWORD" ]; then
    if [ -s "$PASSWORD_FILE" ]; then
      say "Removed ARGUS_ADMIN_PASSWORD from .env; $PASSWORD_FILE already has a password."
    else
      write_secret "$PASSWORD_FILE" "$PASSWORD"
      say "Moved ARGUS_ADMIN_PASSWORD from .env to $PASSWORD_FILE."
    fi
  fi
  sed -i.bak '/^ARGUS_ADMIN_PASSWORD=/d' .env && rm -f .env.bak
  [ -e "$PASSWORD_FILE" ] || write_secret "$PASSWORD_FILE" ""

  # Folders. The container runs as uid 1000; on Linux the bind mounts and the
  # secret files must belong to it.
  mkdir -p data backups

  # Older versions kept the data in a Docker volume. Copy it into ./data once, only
  # while ./data has no database, so a live database is never overwritten.
  local OLD_VOLUME; OLD_VOLUME="$(env_get COMPOSE_PROJECT_NAME)"
  OLD_VOLUME="${COMPOSE_PROJECT_NAME:-${OLD_VOLUME:-$(basename "$ROOT")}}"
  OLD_VOLUME="$(printf '%s' "$OLD_VOLUME" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')_argus-data"
  if [ ! -s data/argus.db ] && docker volume inspect "$OLD_VOLUME" >/dev/null 2>&1 \
    && docker run --rm -v "$OLD_VOLUME":/from:ro alpine test -s /from/argus.db; then
    # Stop whatever still uses the old volume, so the copy is consistent.
    local OLD_CONTAINERS; OLD_CONTAINERS="$(docker ps -q --filter "volume=$OLD_VOLUME")"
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

  # data/update: the portal (uid 1000) writes the update request and the updater
  # (whoever owns this folder) writes the progress, shared through the folder's group.
  [ -d "$UPDATE_DIR" ] || mkdir -p "$UPDATE_DIR" 2>/dev/null || as_root mkdir -p "$UPDATE_DIR"

  if [ "$(uname -s)" = "Linux" ]; then
    for p in data backups "$KEY_FILE" "$PASSWORD_FILE"; do
      [ "$(stat -c %u "$p")" = "1000" ] && continue
      as_root chown 1000:1000 "$p"
    done
    case "$(stat -c %a data)" in 700|750) as_root chmod 755 data ;; esac
    local gid; gid="$(stat -c %g "$ROOT")"
    if [ "$(stat -c '%u:%g:%a' "$UPDATE_DIR")" != "1000:$gid:2770" ]; then
      as_root chown "1000:$gid" "$UPDATE_DIR" && as_root chmod 2770 "$UPDATE_DIR"
    fi
  fi
}

# ── ./install.sh (fresh install or re-run) ────────────────────────────────────
install_and_start() {
  setup
  if [ "$START" = "0" ]; then
    [ "${ARGUS_UPDATING:-0}" = "1" ] || say "Ready. Start Argus with: docker compose up -d --build"
    exit 0
  fi

  say "Building and starting Argus (the first build takes a few minutes)..."
  export_build_info
  compose_args
  compose up -d --build --remove-orphans

  say "Waiting for Argus to start..."
  local status; status="$(wait_healthy 60)"
  case "$status" in
    healthy) ;;
    unhealthy) die "Argus is unhealthy. Check: docker compose logs argus" ;;
    *) die "Argus did not start in time. Check: docker compose logs argus" ;;
  esac

  local PORT; PORT="$(env_get PORT)"; PORT="${PORT:-8100}"
  say "Argus is running -> https://localhost:${PORT}"
  say "Your browser will warn about the self-signed certificate once; accept it to continue."
  # Until someone signs in, every start logs the first admin's password.
  local PASSWORD_LINE; PASSWORD_LINE="$(docker compose logs argus 2>&1 | grep 'Admin password:' | tail -1 || true)"
  if [ -n "$PASSWORD_LINE" ]; then
    say "Sign in as the admin. Admin password: ${PASSWORD_LINE##*Admin password: }"
    say "Argus asks you to choose your own password right after."
  fi
  say "Forgot a password later? docker compose exec argus bun run auth:reset-password <username>"
  offer_updater
}

# ── Update: shared helpers ────────────────────────────────────────────────────
json_escape() {
  local s="$1"
  s="${s//\\/\\\\}"; s="${s//\"/\\\"}"; s="${s//$'\n'/\\n}"; s="${s//$'\r'/}"; s="${s//$'\t'/ }"
  printf '%s' "$s"
}

STATE_SOURCE=terminal
STATE_BY=""
STATE_FROM=""
STATE_TO=""
STATE_STARTED=""
STATE_BACKUP=""
# status <state> <step> [message]: what the portal's update panel shows.
status() {
  local state="$1" step="$2" message="${3:-}" finished=""
  case "$state" in running) ;; *) finished="$(now_iso)" ;; esac
  local tmp="$STATUS_FILE.$$.tmp"
  {
    printf '{"state":"%s","step":%s,"steps":5,"source":"%s"' "$state" "$step" "$STATE_SOURCE"
    if [ -n "$STATE_BY" ]; then printf ',"by":"%s"' "$(json_escape "$STATE_BY")"; fi
    if [ -n "$STATE_FROM" ]; then printf ',"from":"%s"' "$STATE_FROM"; fi
    if [ -n "$STATE_TO" ]; then printf ',"to":"%s"' "$STATE_TO"; fi
    if [ -n "$STATE_STARTED" ]; then printf ',"startedAt":"%s"' "$STATE_STARTED"; fi
    if [ -n "$finished" ]; then printf ',"finishedAt":"%s"' "$finished"; fi
    if [ -n "$STATE_BACKUP" ]; then printf ',"backup":"%s"' "$(json_escape "$STATE_BACKUP")"; fi
    if [ -n "$message" ]; then printf ',"message":"%s"' "$(json_escape "$message")"; fi
    printf '}\n'
  } > "$tmp" 2>/dev/null && chmod 0644 "$tmp" && mv -f "$tmp" "$STATUS_FILE" || rm -f "$tmp"
}

# One update at a time, from the terminal or the portal.
LOCKED=0
LOG_REDIRECTED=0
take_lock() {
  if ! mkdir "$LOCK_DIR" 2>/dev/null; then
    local pid; pid="$(cat "$LOCK_DIR/pid" 2>/dev/null || true)"
    if [ -n "$pid" ] && ps -p "$pid" >/dev/null 2>&1; then return 1; fi
    rm -rf "$LOCK_DIR"
    mkdir "$LOCK_DIR" 2>/dev/null || return 1
  fi
  echo $$ > "$LOCK_DIR/pid"
  LOCKED=1
}
cleanup() {
  if [ "$LOCKED" = "1" ]; then rm -rf "$LOCK_DIR"; fi
  if [ "$LOG_REDIRECTED" = "1" ]; then
    exec >&- 2>&-
    wait 2>/dev/null || true
  fi
}
trap cleanup EXIT

# The "**Upgrading…**" paragraphs a diff adds to CHANGELOG.md (same rule as the portal).
upgrade_notes() {
  git diff "$1" "$2" -- CHANGELOG.md 2>/dev/null | awk '
    /^\+\+\+/ { next }
    /^\+/ { t = substr($0, 2)
            if (t ~ /^#/) { on = 0; next }
            if (t ~ /^\*\*Upgrading/) { if (n) print ""; on = 1; n++ }
            if (on) print t; next }
    { on = 0 }'
}

# The new version's .env.schema against .env. A new required setting that .env
# doesn't set, and that has no default, stops the update before anything changes.
FAIL_MESSAGE=""
check_settings() {
  local old new
  old="$(git show "$1:.env.schema" 2>/dev/null || true)"
  new="$(git show "$2:.env.schema" 2>/dev/null || true)"
  if [ -z "$new" ] || [ -z "$old" ]; then return 0; fi
  local keys_old keys_new missing="" k
  keys_old="$(printf '%s\n' "$old" | sed -n 's/^\([A-Z][A-Z0-9_]*\)=.*/\1/p' | sort -u)"
  keys_new="$(printf '%s\n' "$new" | sed -n 's/^\([A-Z][A-Z0-9_]*\)=.*/\1/p' | sort -u)"
  for k in $(comm -13 <(printf '%s\n' "$keys_old") <(printf '%s\n' "$keys_new")); do
    # The comment block right above the key says whether it's required.
    local block default
    block="$(printf '%s\n' "$new" | awk -v k="$k" '
      /^#/ { b = b $0 "\n"; next }
      index($0, k "=") == 1 { printf "%s", b; exit }
      { b = "" }')"
    default="$(printf '%s\n' "$new" | sed -n "s/^$k=//p" | head -1)"
    if printf '%s' "$block" | grep -q 'Required' && [ -z "$(env_get "$k")" ] && [ -z "$default" ]; then
      missing="$missing $k"
    else
      say "New setting $k${default:+ (default $default)}. Optional; set it in .env to change it."
    fi
  done
  for k in $(comm -23 <(printf '%s\n' "$keys_old") <(printf '%s\n' "$keys_new")); do
    if grep -q "^$k=" .env 2>/dev/null; then warn "$k in .env is no longer used by Argus. You can remove it."; fi
  done
  if [ -n "$missing" ]; then
    FAIL_MESSAGE="The new version needs a setting that .env doesn't have:$missing. Add it to .env (see .env.schema), then update again."
    return 1
  fi
}

# Copy the database (and its -wal/-shm) with the old image, as uid 1000, so host
# permissions don't matter. Argus is stopped, so the copy is exact.
copy_db() { # copy_db <backup-folder-name>
  docker run --rm --network none --user 1000:1000 --entrypoint /bin/sh \
    -v "$ROOT/data:/d" -v "$ROOT/backups:/b" "$OLD_IMAGE" -c '
      set -e
      mkdir -p "/b/$1"
      for f in argus.db argus.db-wal argus.db-shm; do
        if [ -f "/d/$f" ]; then cp -p "/d/$f" "/b/$1/$f"; fi
      done
      chmod 700 "/b/$1"; chmod 600 "/b/$1"/* 2>/dev/null || true' sh "$1"
}
restore_db() { # restore_db <backup-folder-name>
  docker run --rm --network none --user 1000:1000 --entrypoint /bin/sh \
    -v "$ROOT/data:/d" -v "$ROOT/backups:/b" "$OLD_IMAGE" -c '
      set -e
      test -f "/b/$1/argus.db"
      rm -f /d/argus.db-wal /d/argus.db-shm
      for f in argus.db argus.db-wal argus.db-shm; do
        if [ -f "/b/$1/$f" ]; then cp -p "/b/$1/$f" "/d/$f"; fi
      done' sh "$1"
}
# Keep the newest three pre-update copies.
rotate_copies() {
  docker run --rm --network none --user 1000:1000 --entrypoint /bin/sh \
    -v "$ROOT/backups:/b" "$OLD_IMAGE" -c '
      ls -1d /b/pre-update-* 2>/dev/null | sort -r | tail -n +4 | while read -r d; do rm -rf "$d"; done' \
    || true
}

new_migrations() { # migrations added between two commits
  git diff --name-only --diff-filter=A "$1" "$2" -- 'drizzle/*.sql' 2>/dev/null | grep -c . || true
}
prev_get() { sed -n "s/^$1=//p" "$PREVIOUS_FILE" 2>/dev/null | tail -1; }
commit_date() { git log -1 --format=%cd --date=format:'%d %b %Y' "$1" 2>/dev/null || printf '%s' "$1"; }

# Back to the old image, the old commit and (when the new version ran) the
# database copy. Used when an update fails after the stop, and by rollback.
go_back() { # go_back <from-commit> <backup-name> <restore-db 0|1>
  say "Going back to the version you ran before..."
  compose stop >/dev/null 2>&1 || true
  docker image tag "$OLD_IMAGE" "$IMAGE"
  git reset --quiet --keep "$1" || git checkout --quiet "$1" || return 1
  if [ "$3" = "1" ]; then
    say "Putting back the database copy from before the update..."
    restore_db "$2" || return 1
  fi
  export_build_info
  compose up -d --remove-orphans || return 1
  [ "$(wait_healthy 60)" = "healthy" ] || return 1
  if [ "${#COMPOSE_ARGS[@]}" -gt 0 ]; then
    [ "$(wait_healthy 45 argus-worker)" = "healthy" ] || return 1
  fi
}

# ── ./install.sh update ───────────────────────────────────────────────────────
do_update() {
  local by="" target=""
  if [ "$FROM_PORTAL" = "1" ]; then
    STATE_SOURCE=portal
    # Consume the request first so a pre-flight error doesn't leave PathExists= looping.
    [ -f "$REQUEST_FILE" ] || exit 0
    local req; req="$(head -c 4096 "$REQUEST_FILE" 2>/dev/null || true)"
    rm -f "$REQUEST_FILE" 2>/dev/null || true
    target="$(printf '%s' "$req" | sed -n 's/.*"target" *: *"\([0-9a-f]\{40\}\)".*/\1/p')"
    by="$(printf '%s' "$req" | sed -n 's/.*"by" *: *"\([^"\\]*\)".*/\1/p' | cut -c1-100)"
    local at at_s now_s
    at="$(printf '%s' "$req" | sed -n 's/.*"requestedAt" *: *"\([^"]*\)".*/\1/p')"
    at_s="$(date -u -d "$at" +%s 2>/dev/null || echo 0)"; now_s="$(date -u +%s)"
    if [ -z "$target" ] || [ $((now_s - at_s)) -gt 600 ]; then
      say "Ignored an update request that was malformed or older than 10 minutes."
      exit 0
    fi
  fi
  command -v git >/dev/null 2>&1 || die "git is required to update."
  git rev-parse --git-dir >/dev/null 2>&1 \
    || die "This folder isn't a git checkout, so it can't update itself. See 'Updating' in INSTALL.md."
  mkdir -p "$UPDATE_DIR" 2>/dev/null || true
  [ -w "$UPDATE_DIR" ] || die "Can't write to $UPDATE_DIR. Run ./install.sh once to fix the folder's owner."
  STATE_BY="${by:-$(id -un 2>/dev/null || echo terminal)}"

  take_lock || die "Another update is running. Wait for it to finish."
  # Replace any old log (which may belong to another user) and keep log lines plain.
  rm -f "$LOG_FILE" 2>/dev/null || true
  : > "$LOG_FILE" 2>/dev/null || true
  chmod 0644 "$LOG_FILE" 2>/dev/null || true
  say() { printf '[argus] %s\n' "$1"; }
  warn() { printf '[argus] %s\n' "$1" >&2; }
  die() { printf '[argus] %s\n' "$1" >&2; exit 1; }
  exec > >(tee -a "$LOG_FILE") 2>&1
  LOG_REDIRECTED=1

  STATE_STARTED="$(now_iso)"
  local from status_written=0
  from="$(git rev-parse HEAD)"
  STATE_FROM="$from"
  # Nothing changed yet: say why and stop.
  fail_early() {
    docker image rm "$BEFORE_IMAGE" >/dev/null 2>&1 || true
    if [ "$FROM_PORTAL" = "1" ] || [ "$status_written" = "1" ]; then
      status failed "$1" "$FAIL_MESSAGE"
    fi
    die "$FAIL_MESSAGE"
  }

  # 1. The checkout: tracked files untouched.
  if [ "$FROM_PORTAL" = "1" ]; then status running 1; status_written=1; fi
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    FAIL_MESSAGE="Files in the Argus folder were changed by hand, so the update stopped. Put local Compose changes in docker-compose.override.yml, then check: git status"
    fail_early 1
  fi

  # 2. The server: Docker, a running install, disk space.
  docker info >/dev/null 2>&1 || { FAIL_MESSAGE="Docker is not running."; fail_early 1; }
  docker image inspect "$IMAGE" >/dev/null 2>&1 || { FAIL_MESSAGE="Argus isn't installed here yet. Run ./install.sh first."; fail_early 1; }
  local free_kb db_kb need_kb
  free_kb="$(df -Pk "$ROOT" | awk 'NR==2 {print $4}')"
  # data/tls is 0700 owned by uid 1000; tolerate du exiting 1 on unreadable subdirs.
  db_kb="$({ du -sk data 2>/dev/null || true; } | awk 'NR==1 {print $1}')"; db_kb="${db_kb:-0}"
  need_kb=$((2 * 1024 * 1024 + 2 * db_kb))
  if [ "${free_kb:-0}" -lt "$need_kb" ]; then
    FAIL_MESSAGE="Not enough free disk space for a build and a database copy (about $((need_kb / 1024)) MB needed)."
    fail_early 1
  fi
  compose_args

  # 3. Fetch releases/main and compare.
  local to tag="" target_label="main"
  if [ "$EDGE" = "1" ]; then
    say "Looking for updates on main (--edge)..."
    if ! git fetch --quiet origin "+refs/heads/main:refs/remotes/origin/main"; then
      FAIL_MESSAGE="Couldn't download from GitHub (git fetch failed)."
      fail_early 1
    fi
    to="$(git rev-parse origin/main)"
    if [ "$FROM_PORTAL" = "1" ] && [ "$to" != "$target" ]; then
      FAIL_MESSAGE="main changed since the last check. Check for updates again, then update."
      fail_early 1
    fi
    if [ "$from" = "$to" ] || git merge-base --is-ancestor "$to" "$from"; then
      say "Argus is up to date."
      if [ "$FROM_PORTAL" = "1" ]; then status succeeded 5 "Already up to date."; fi
      exit 0
    fi
  else
    say "Looking for the latest release..."
    if ! git fetch --quiet --tags origin "+refs/heads/main:refs/remotes/origin/main"; then
      FAIL_MESSAGE="Couldn't download from GitHub (git fetch failed)."
      fail_early 1
    fi
    tag="$(latest_release_tag)"
    if [ -z "$tag" ]; then
      FAIL_MESSAGE="No stable release tag (vX.Y.Z) found on main."
      fail_early 1
    fi
    target_label="$tag"
    to="$(git rev-parse "${tag}^{commit}")"
    if [ "$FROM_PORTAL" = "1" ] && [ "$to" != "$target" ]; then
      FAIL_MESSAGE="A newer release landed since the last check. Check for updates again, then update."
      fail_early 1
    fi
    if [ "$from" = "$to" ] || git merge-base --is-ancestor "$to" "$from"; then
      say "Argus is up to date ($tag)."
      if [ "$FROM_PORTAL" = "1" ]; then status succeeded 5 "Already up to date ($tag)."; fi
      exit 0
    fi
  fi
  STATE_TO="$to"
  local branch; branch="$(git rev-parse --abbrev-ref HEAD)"
  if [ "$branch" != "main" ] && [ "$branch" != "HEAD" ]; then
    FAIL_MESSAGE="This checkout follows $branch, not main. Switch with: git checkout main"
    fail_early 1
  fi
  if ! git merge-base --is-ancestor "$from" "$to"; then
    FAIL_MESSAGE="This checkout has commits that aren't in $target_label, so it can't move forward automatically. Update it by hand."
    fail_early 1
  fi

  # 4. What's coming.
  local count newest migrations notes
  count="$(git rev-list --count "$from..$to")"
  newest="$(commit_date "$to")"
  migrations="$(new_migrations "$from" "$to")"
  if [ -n "$tag" ]; then
    say "$tag is available ($newest, $count change(s)):"
  else
    say "$count new change(s) on main, the newest from $newest:"
  fi
  git log --format='  - %s' -n 10 "$from..$to"
  if [ "$migrations" -gt 0 ]; then say "The database gets $migrations change(s). A copy is taken first."; fi
  notes="$(upgrade_notes "$from" "$to")"
  if [ -n "$notes" ]; then
    printf '\n%s\n\n' "$notes"
    if ! ask "Read the upgrade notes above. Continue?" n; then
      die "Stopped before changing anything."
    fi
  elif ! ask "Update now? Argus is offline for about a minute." y; then
    die "Stopped before changing anything."
  fi

  if [ "$status_written" = "0" ]; then status running 1; status_written=1; fi

  # 5. Settings: .env against the new .env.schema, before anything changes.
  check_settings "$from" "$to" || fail_early 1

  # 6. Keep the running version to go back to.
  OLD_IMAGE="$BEFORE_IMAGE"
  docker image tag "$IMAGE" "$BEFORE_IMAGE"

  # 7. Move to target (release tag or main), then the new version's own setup.
  if [ -n "$tag" ]; then
    git checkout --quiet --detach "$tag" || { FAIL_MESSAGE="Couldn't check out $tag."; fail_early 1; }
  elif [ "$branch" = "main" ]; then
    git merge --quiet --ff-only "$to" || { FAIL_MESSAGE="Couldn't fast-forward to main."; fail_early 1; }
  else
    if git show-ref --verify --quiet refs/heads/main && ! git merge-base --is-ancestor main "$to"; then
      FAIL_MESSAGE="The local main branch has commits that aren't on GitHub's main. Update it by hand."
      fail_early 1
    fi
    git checkout --quiet -B main "$to"
  fi
  if ! ARGUS_UPDATING=1 ./install.sh --no-start; then
    git reset --quiet --keep "$from" || true
    FAIL_MESSAGE="The new version's setup failed. Nothing changed; see the log."
    fail_early 1
  fi

  # 8. Build while the old version keeps running.
  status running 2
  say "Building the new version (Argus keeps running)..."
  export_build_info
  if ! compose build; then
    git reset --quiet --keep "$from" || true
    docker image tag "$BEFORE_IMAGE" "$IMAGE"
    FAIL_MESSAGE="The new version didn't build. Nothing changed; Argus still runs the old version."
    fail_early 2
  fi
  local new_image; new_image="$(docker image inspect -f '{{.Id}}' "$IMAGE")"

  # From here on Argus is down, so a failure goes back to the old version.
  local name started=0
  name="pre-update-$(date -u +%Y%m%dT%H%M%SZ)"
  STATE_BACKUP="$name"
  fail_late() {
    warn "$FAIL_MESSAGE"
    if ! ask "Go back to the version you ran before?" y; then
      docker image tag "$BEFORE_IMAGE" "$PREVIOUS_IMAGE"
      docker image rm "$BEFORE_IMAGE" >/dev/null 2>&1 || true
      if [ -f "$PREVIOUS_FILE.new" ]; then mv -f "$PREVIOUS_FILE.new" "$PREVIOUS_FILE"; fi
      status failed "$1" "$FAIL_MESSAGE The new version was left as it is; ./install.sh rollback goes back."
      exit 1
    fi
    local how="" back; back="$(commit_date "$from")"
    if [ "$started" = "1" ]; then how=", with the database copy from before the update"; fi
    if go_back "$from" "$name" "$started"; then
      docker image rm "$BEFORE_IMAGE" >/dev/null 2>&1 || true
      rm -f "$PREVIOUS_FILE.new"
      status rolled-back "$1" "$FAIL_MESSAGE Argus went back to the version from $back$how."
      die "Went back to the version from $back."
    fi
    status rollback-failed "$1" "$FAIL_MESSAGE Going back didn't work either. The database copy is in backups/$name."
    die "Going back failed. The database copy is in backups/$name. Check: docker compose logs argus"
  }

  # 9. Stop and copy the database.
  status running 3
  say "Stopping Argus and copying the database to backups/$name..."
  compose stop || { FAIL_MESSAGE="Couldn't stop Argus."; fail_late 3; }
  copy_db "$name" || { FAIL_MESSAGE="Couldn't copy the database."; fail_late 3; }
  printf 'from=%s\nto=%s\ntag=%s\nbackup=%s\nmigrations=%s\nat=%s\n' "$from" "$to" "$tag" "$name" "$migrations" "$(now_iso)" > "$PREVIOUS_FILE.new"

  # 10. Start. Migrations run on the first start.
  status running 4
  say "Starting the new version..."
  started=1
  compose up -d --remove-orphans || { FAIL_MESSAGE="The new version didn't start."; fail_late 4; }

  # 11. Health: Docker's check passes, on the new image and the new commit.
  status running 5
  say "Waiting for Argus to answer..."
  local health running_image running_commit
  health="$(wait_healthy 90)"
  if [ "$health" != "healthy" ]; then
    FAIL_MESSAGE="The new version didn't come up healthy ($health)."
    fail_late 5
  fi
  running_image="$(docker inspect -f '{{.Image}}' argus 2>/dev/null || true)"
  running_commit="$(docker exec argus printenv ARGUS_COMMIT 2>/dev/null || true)"
  if [ "$running_image" != "$new_image" ] || [ "$running_commit" != "$to" ]; then
    FAIL_MESSAGE="Argus answered, but not on the new version."
    fail_late 5
  fi
  if [ "${#COMPOSE_ARGS[@]}" -gt 0 ]; then
    local worker_health; worker_health="$(wait_healthy 45 argus-worker)"
    if [ "$worker_health" != "healthy" ]; then
      FAIL_MESSAGE="The worker container didn't come up healthy ($worker_health)."
      fail_late 5
    fi
  fi

  # 12. Done. The old version becomes the one rollback goes back to; keep the
  #     newest three database copies.
  docker image tag "$BEFORE_IMAGE" "$PREVIOUS_IMAGE"
  docker image rm "$BEFORE_IMAGE" >/dev/null 2>&1 || true
  OLD_IMAGE="$PREVIOUS_IMAGE"
  mv -f "$PREVIOUS_FILE.new" "$PREVIOUS_FILE"
  status succeeded 5 "Updated to ${tag:-the version from $newest}."
  docker image prune -f --filter "label=org.opencontainers.image.title=Argus" >/dev/null 2>&1 || true
  rotate_copies
  say "Argus is updated: ${tag:-$count change(s)}, now on $(git rev-parse --short HEAD) from $newest."
  say "To go back: ./install.sh rollback"
}

# ── ./install.sh rollback ─────────────────────────────────────────────────────
do_rollback() {
  [ -f "$PREVIOUS_FILE" ] || die "There's no update to go back from."
  local from backup migrations at current back restore=0
  from="$(prev_get from)"; backup="$(prev_get backup)"; migrations="$(prev_get migrations)"; at="$(prev_get at)"
  current="$(git rev-parse HEAD)"
  [ "$current" != "$from" ] || die "Argus already runs the version from before the last update."
  docker image inspect "$PREVIOUS_IMAGE" >/dev/null 2>&1 \
    || die "The previous image is gone, so rollback can't run. Check out $from and run ./install.sh."
  take_lock || die "An update is running. Wait for it to finish."
  compose_args
  back="$(commit_date "$from")"
  say "Going back to the version from $back ($(git rev-parse --short "$from"))."
  if [ "${migrations:-0}" -gt 0 ]; then
    docker run --rm --network none --user 1000:1000 --entrypoint /bin/sh \
      -v "$ROOT/backups:/b:ro" "$PREVIOUS_IMAGE" -c 'test -f "/b/$1/argus.db"' sh "$backup" \
      || die "The pre-update database copy (backups/$backup/argus.db) is missing, so rollback can't restore it."
    say "The update changed the database, and the old version can't read it."
    say "Going back puts back the database copy from $at (backups/$backup)."
    say "Everything Argus saved since then is lost."
    ask "Put back the database copy and go back?" n || die "Nothing changed."
    restore=1
  elif ! ask "Go back now? Argus is offline for a few seconds." y; then
    die "Nothing changed."
  fi
  STATE_FROM="$current"; STATE_TO="$from"; STATE_STARTED="$(now_iso)"; STATE_BY="$(id -un 2>/dev/null || echo terminal)"
  local how=""; if [ "$restore" = "1" ]; then how=", with the database copy from $at"; fi
  if go_back "$from" "$backup" "$restore"; then
    rm -f "$PREVIOUS_FILE"
    status rolled-back 5 "Went back to the version from $back$how."
    say "Argus runs the version from $back again."
  else
    status rollback-failed 5 "Going back didn't work. The database copy is in backups/$backup."
    die "Going back failed. Check: docker compose logs argus"
  fi
}

# ── ./install.sh updater on|off|status ────────────────────────────────────────
updater_unit() { printf 'argus-updater-%s' "$(printf '%s' "$ROOT" | sha256sum | cut -c1-8)"; }

updater_on() {
  has_systemd || die "The updater needs Linux with systemd. Update with ./install.sh update instead."
  case "$ROOT" in *[[:space:]]*) die "The updater can't watch a folder whose path has spaces: $ROOT" ;; esac
  [ -d "$UPDATE_DIR" ] || die "Run ./install.sh first."
  local unit user group
  unit="$(updater_unit)"
  # The updater runs as whoever owns the checkout, so git always runs as that user.
  user="$(stat -c %U "$ROOT")"; group="$(stat -c %G "$ROOT")"
  if [ "$user" != "root" ] && ! id -nG "$user" | tr ' ' '\n' | grep -qx docker; then
    die "$user owns the Argus folder but isn't in the docker group, so the updater couldn't run Docker."
  fi
  local tmp ext; tmp="$(mktemp -d)"
  for ext in path service; do
    sed -e "s#@ROOT@#$ROOT#g" -e "s#@USER@#$user#g" -e "s#@GROUP@#$group#g" -e "s#@UNIT@#$unit#g" \
      "scripts/updater/argus-updater.$ext.in" > "$tmp/$unit.$ext"
    as_root install -m 0644 "$tmp/$unit.$ext" "/etc/systemd/system/$unit.$ext"
  done
  rm -rf "$tmp"
  as_root systemctl daemon-reload
  as_root systemctl enable --now "$unit.path" >/dev/null
  printf '{"unit":"%s","installedAt":"%s"}\n' "$unit" "$(now_iso)" > "$UPDATE_DIR/updater.json"
  chmod 0644 "$UPDATE_DIR/updater.json"
  say "The updater is on ($unit). Admins can now press Update now in the portal."
  say "It runs ./install.sh update as $user. Turn it off with: ./install.sh updater off"
}

updater_off() {
  local unit; unit="$(updater_unit)"
  if has_systemd; then
    as_root systemctl disable --now "$unit.path" >/dev/null 2>&1 || true
    as_root rm -f "/etc/systemd/system/$unit.path" "/etc/systemd/system/$unit.service"
    as_root systemctl daemon-reload || true
  fi
  rm -f "$UPDATE_DIR/updater.json"
  say "The updater is off. Update with ./install.sh update."
}

updater_status() {
  local unit; unit="$(updater_unit)"
  if [ -f "$UPDATE_DIR/updater.json" ] && has_systemd && systemctl is-enabled --quiet "$unit.path" 2>/dev/null; then
    say "The updater is on ($unit)."
  else
    say "The updater is off. Turn it on with: ./install.sh updater on"
  fi
}

# After an install on a Linux server: offer the updater once.
offer_updater() {
  has_systemd || return 0
  [ -f "$UPDATE_DIR/updater.json" ] && return 0
  if [ ! -t 0 ]; then say "To update from the portal later: ./install.sh updater on"; return 0; fi
  if ask "Let admins update Argus from the portal? This adds a small systemd service." y; then
    ( updater_on ) || warn "Couldn't set up the updater. Try again with: ./install.sh updater on"
  else
    say "Skipped. Turn it on later with: ./install.sh updater on"
  fi
}

case "$CMD" in
  install) install_and_start ;;
  update) do_update ;;
  rollback) do_rollback ;;
  updater)
    case "$UPDATER_ACTION" in
      on) updater_on ;;
      off) updater_off ;;
      status) updater_status ;;
    esac
    ;;
esac
