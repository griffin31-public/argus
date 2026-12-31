# Stock layouts only. Do not source a profile or any file writable by the app.
configure_instance() {
  [[ $1 =~ ^[a-z0-9][a-z0-9_-]{0,99}$ && ( $2 == all || $2 == web ) ]] || return 1
  PROJECT=$1 ROLE=$2 IMAGE="argus-$1:local"
  COMPOSE_ARGS=(--project-name "$PROJECT" -f "$ROOT/docker-compose.yml")
  SERVICES=(argus)
  if [[ $ROLE == web ]]; then
    COMPOSE_ARGS+=(--profile worker)
    SERVICES+=(argus-worker)
  fi
}
compose() { docker compose "${COMPOSE_ARGS[@]}" "$@"; }
# The container runs as uid 1000 and keeps data/ closed to everyone else, so updates run as that user.
# Says what is wrong with the user or the owner of folder $1. Prints nothing when both are right.
user_problem() {
  [[ $(uname -s) != Linux || ( $(id -u) == 1000 && -O $1 ) ]] ||
    printf 'Only the user with id 1000 can check or update Argus, and that user must own its folder. Your id is %s, and the folder belongs to id %s. INSTALL.md shows how to fix it, under "The user with id 1000".' \
      "$(id -u)" "$(stat -c %u "$1")"
}
service_id() {
  local id
  id=$(compose ps -aq --no-trunc "$1") || return 1
  [[ $id =~ ^[a-f0-9]{64}$ ]] || return 1
  printf '%s\n' "$id"
}
require_fresh() { [[ $1 == false && $2 == false ]]; }

# Never choose a legacy volume or stop an unknown container by basename.
fresh_instance() {
  local config old=false db=false volumes ids
  config=$(docker compose -f "$ROOT/docker-compose.yml" config --format json |
    jq -ce '[.name,.services.argus.environment.ARGUS_PROCESS_ROLE]')
  configure_instance "$(jq -r '.[0]' <<<"$config")" "$(jq -r '.[1]' <<<"$config")" || die "Invalid project or role."
  ids=$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT")
  [[ -z $ids ]] || die "Compose project already in use. Inspect with ./install.sh doctor."
  volumes=$(docker volume ls --format '{{.Name}}')
  if grep -Fxq "${PROJECT}_argus-data" <<<"$volumes"; then old=true; fi
  local path
  for path in data/argus.db{,-wal,-shm,-journal} backups/.argus-initialized; do
    if [[ -e $path || -L $path ]]; then db=true; fi
  done
  require_fresh "$db" "$old" || die "Existing storage detected. Follow the manual bridge in INSTALL.md."
  for path in .env data backups secrets data/update data/argus.db secrets/argus_master_key secrets/argus_admin_password; do
    [[ ! -L $path ]] || die "Refusing a symlink in the installation."
  done
}

wait_healthy() {
  local service id status n
  for service in "${SERVICES[@]}"; do
    id=$(service_id "$service") || return 1
    for ((n=0; n<60; n++)); do
      status=$(docker inspect -f '{{.State.Health.Status}}' "$id") || return 1
      [[ $status != unhealthy ]] || return 1
      if [[ $status == healthy ]]; then break; fi
      sleep 2
    done
    [[ $status == healthy ]] || return 1
  done
}

pinned_release() {
  jq -e --arg sha "$2" --arg version "v$3" '
    .sha==$sha and .tag==$version and ($sha|test("^[0-9a-f]{40}$")) and
    ($version|test("^v[0-9]+[.][0-9]+[.][0-9]+$"))' <<<"$1" >/dev/null
}

verify_fresh() {
  local head release tag
  [[ $(git remote get-url origin) == https://github.com/griffin31-public/argus.git ]] || die "Use the canonical HTTPS origin."
  head=$(git rev-parse --verify HEAD)
  git merge-base --is-ancestor "$head" origin/main || die "Release is not on main."
  [[ -z $(git status --porcelain --untracked-files=all) ]] || die "Use a clean release checkout."
  release=$(bun --no-env-file scripts/updater/resolve.ts "${VERSION:-}") || die "Argus was not installed."
  pinned_release "$release" "$head" "$(jq -er .version package.json)" || die "Checkout is not the ${VERSION:-current} published release."
  tag=$(jq -er .tag <<<"$release")
  VERIFIED_TAG=$tag
  [[ $(git rev-parse --verify "refs/tags/$tag^{commit}") == "$head" ]] || die "Tag does not match the release."
}