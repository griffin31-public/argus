#!/usr/bin/env bash
# Invoked from the root of the installation, before any installer setup or logging.
set -euo pipefail
usage() {
  printf '%s\n' "Usage: ./install.sh doctor [--profile /absolute/path/to/profile.json]" "$1" >&2
  exit 64
}
# Installations run on Linux; the checks below use GNU tools and systemd.
if [[ $(uname -s) != Linux ]]; then
  printf '%s\n' "./install.sh doctor supports Linux hosts only (this host: $(uname -s))." >&2
  exit 69
fi
for tool in docker git jq; do
  command -v "$tool" >/dev/null || { printf '%s\n' "./install.sh doctor needs $tool, which is not installed." >&2; exit 69; }
done
mode=stock
compose=(docker compose)
root=$(pwd -P)
file=$root/docker-compose.yml
data=$root/data
backups=$root/backups
if (( $# )); then
  [[ $# == 2 && $1 == --profile ]] || usage "Unknown option: $*"
  [[ $2 == /* && -f $2 && -O $2 && ! -L $2 ]] || usage "The profile must be an absolute path to a regular file you own (not a link)."
  [[ $(stat -c %a "$2") =~ ^(400|600)$ ]] || usage "The profile must be readable only by you (chmod 600)."
  spec=$(jq -ce 'select(keys==["backups","compose","data","mode","project"] and .mode=="manual" and
    (.project|test("^[a-z0-9][a-z0-9_-]*$")) and
    ([.compose,.data,.backups]|all(startswith("/") and (test("[[:cntrl:]]")|not))))' "$2" 2>/dev/null) || usage "The profile must be JSON with exactly mode \"manual\", project, compose, data and backups (absolute paths)."
  mode=manual
  file=$(jq -r .compose <<<"$spec"); data=$(jq -r .data <<<"$spec"); backups=$(jq -r .backups <<<"$spec")
  [[ -f $file && $data != "$backups" ]] || usage "The profile's compose file must exist, and data and backups must be different folders."
  for p in "$file" "$data" "$backups"; do [[ $(realpath -m -- "$p") == "$p" ]] || usage "The profile's paths must be canonical (no .., no links)."; done
  compose+=(--project-name "$(jq -r .project <<<"$spec")" -f "$file")
else
  # Another user can't see into data/, so the checks below would call the database missing.
  source scripts/updater/instance.sh
  problem=$(user_problem "$root")
  [[ -z $problem ]] || { printf '%s\n' "$problem" >&2; exit 69; }
fi
unit=argus-updater-$(printf %s "$root" | sha256sum | cut -c1-8)
# Raw Compose/inspect output may contain secrets. Never emit it, even on errors.
# Only the name of the check that was running is reported (probe runs in a subshell).
step_file=$(mktemp)
trap 'rm -f "$step_file"' EXIT
step() { printf '%s' "$1" >"$step_file"; }
probe() {
  local config project image image_id commit ids id rows='[]' row registered=false active=false
  step "read the Docker Compose configuration (run it from the installation folder)"
  config=$("${compose[@]}" config --format json | jq -ce '{project:.name,image:.services.argus.image,
    pull:.services.argus.pull_policy,role:(.services.argus.environment.ARGUS_PROCESS_ROLE // "all"),keyFile:.secrets.argus_master_key.file}')
  project=$(jq -er '.project|select(test("^[a-z0-9][a-z0-9_-]*$"))' <<<"$config")
  image=$(jq -er '.image|select(test("^[a-z0-9][a-zA-Z0-9._:/@-]*$"))' <<<"$config")
  step "inspect the Argus image (build it with ./install.sh first)"
  image_id=$(docker image inspect --format '{{.Id}}' "$image")
  step "read the Git checkout"
  commit=$(git rev-parse --verify HEAD)
  # Keep filenames local and never refresh the user's index during diagnosis.
  local changes dirty=false
  changes=$(git --no-optional-locks status --porcelain --untracked-files=all --ignore-submodules=none)
  if [[ -n $changes ]]; then dirty=true; fi
  step "list the Argus containers"
  ids=$(docker ps -aq --no-trunc --filter "label=com.docker.compose.project=$project")
  while IFS= read -r id; do
    [[ -n $id ]] || continue
    [[ $id =~ ^[0-9a-f]{64}$ ]] || exit 1
    row=$(docker inspect "$id" | jq -ce --arg id "$id" -f scripts/updater/inspect.jq)
    rows=$(jq -c --argjson row "$row" '.+[$row]' <<<"$rows")
  done <<<"$ids"
  local names name owner collision=false
  names=$(docker ps -a --format '{{.Names}} {{.Label "com.docker.compose.project"}}')
  while read -r name owner; do
    if [[ ( $name == argus || $name == argus-worker ) && $owner != "$project" ]]; then collision=true; fi
  done <<<"$names"
  step "check the data folder, master key and updater"
  local db=false key=false key_path
  [[ -d $data && ! -L $data && -f $data/argus.db && ! -L $data/argus.db && -s $data/argus.db ]] && db=true
  key_path=$(jq -r '.keyFile // empty' <<<"$config")
  [[ $key_path == /* && -f $key_path && ! -L $key_path && -s $key_path ]] && key=true
  local marker=$data/update/updater.json paths=false
  if [[ -d $data/update && -d $backups && ! -L $backups && ! -L $data && ! -L $data/update && ! -L $root/secrets ]]; then paths=true; fi
  if [[ $paths == true && $mode == stock && -f $marker && ! -L $marker ]] && jq -e --arg unit "$unit" '.unit==$unit and .protocol==2 and (.installedAt|fromdateiso8601|type=="number")' "$marker" >/dev/null; then registered=true; fi
  if [[ $mode == stock ]] && systemctl is-enabled --quiet "$unit.path" && systemctl is-active --quiet "$unit.path"; then active=true; fi
  jq -n --argjson dirty "$dirty" --argjson paths "$paths" --arg mode "$mode" --argjson db "$db" --argjson key "$key" --argjson collision "$collision" --argjson config "$config" --argjson rows "$rows" --arg file "$file" --arg imageId "$image_id" \
    --arg commit "$commit" --arg data "$data" --arg backups "$backups" --arg unit "$unit" \
    --argjson registered "$registered" --argjson active "$active" -f scripts/updater/doctor.jq
}
trap 'printf "%s\n" "Unable to inspect this installation: could not $(cat "$step_file" 2>/dev/null || echo "start the checks")." >&2; exit 65' ERR
result=$(set -e; probe 2>/dev/null)
printf '%s\n' "$result"
jq -e '.eligible' <<<"$result" >/dev/null || exit 2