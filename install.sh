#!/usr/bin/env bash
# Argus installer: builds and starts Argus with Docker Compose, and updates it.
#   ./install.sh                  set up and start      -> https://localhost:8100
#   ./install.sh --no-start       only create .env, the secret files and the folders
#   ./install.sh update [--yes]     update to a verified stable release
#   ./install.sh rollback [--yes] go back to the version before the last update
#   ./install.sh updater on|off|status   let admins update from the portal (Linux with systemd)
#   ./install.sh doctor              inspect local update readiness (read-only)
#   ./install.sh --help
# Safe to re-run. It never replaces or duplicates an existing master key.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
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
  --edge) EDGE=1 ;;
  doctor) shift; exec bash "$ROOT/scripts/updater/doctor.sh" "$@" ;;
  update|rollback)
    CMD="$1"; shift
    for a in "$@"; do
      case "$a" in
        --yes|-y) YES=1 ;;
        --from-portal) FROM_PORTAL=1; YES=1 ;;
        *) die "Unknown option '$a'. See ./install.sh --help" ;;
      esac
    done
    ;;
  updater)
    CMD=updater; UPDATER_ACTION="${2:-status}"
    case "$UPDATER_ACTION" in on|off|status) ;; *) die "Use: ./install.sh updater on|off|status" ;; esac
    ;;
  -h|--help) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) die "Unknown option '$1'. See ./install.sh --help" ;;
esac

# Where the portal and the updater meet (src/services/update/host.ts).
UPDATE_DIR=data/update
STATUS_FILE="$UPDATE_DIR/update-status.json"
REQUEST_FILE="$UPDATE_DIR/update-request.json"
LOG_FILE="$UPDATE_DIR/update.log"
source "$ROOT/scripts/updater/instance.sh"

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

  # data/update: the portal (uid 1000) writes the update request and the updater
  # (whoever owns this folder) writes the progress, shared through the folder's group.
  [ -d "$UPDATE_DIR" ] || mkdir -p "$UPDATE_DIR" 2>/dev/null || as_root mkdir -p "$UPDATE_DIR"

  if [ "$(uname -s)" = "Linux" ]; then
    for p in data backups "$KEY_FILE" "$PASSWORD_FILE"; do
      [ "$(stat -c %u "$p")" = "1000" ] && continue
      as_root chown 1000:1000 "$p"
    done
    as_root chmod 700 data backups
    local gid; gid="$(stat -c %g "$ROOT")"
    if [ "$(stat -c '%u:%g:%a' "$UPDATE_DIR")" != "1000:$gid:2770" ]; then
      as_root chown "1000:$gid" "$UPDATE_DIR" && as_root chmod 2770 "$UPDATE_DIR"
    fi
  fi
}

# ── ./install.sh (fresh install or re-run) ────────────────────────────────────
install_and_start() {
  if [[ $START == 1 && $EDGE == 0 ]]; then verify_fresh; fi
  fresh_instance
  setup
  if [[ $START == 0 ]]; then say "Prepared. Run ./install.sh to verify and start."; return; fi
  export_build_info
  if [[ $EDGE == 1 ]]; then export ARGUS_BRANCH=edge; fi
  compose build argus
  compose up -d --no-build --pull never "${SERVICES[@]}"
  wait_healthy || die "A selected Argus service did not become healthy."

  local PORT; PORT="$(env_get PORT)"; PORT="${PORT:-8100}"
  say "Argus is running -> https://localhost:${PORT}"
  say "Your browser will warn about the self-signed certificate once; accept it to continue."
  say "See the selected project’s local Argus logs for first sign-in. Keep them private."
  offer_updater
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
  update|rollback) source "$ROOT/scripts/updater/transaction.sh"; transaction "$CMD" ;;
  updater)
    case "$UPDATER_ACTION" in
      on) updater_on ;;
      off) updater_off ;;
      status) updater_status ;;
    esac
    ;;
esac