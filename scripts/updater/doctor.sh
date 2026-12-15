#!/usr/bin/env bash
# Invoked from the root of the installation, before any installer setup or logging.
set -euo pipefail
mode=stock
compose=(docker compose)
root=$(pwd -P)
file=$root/docker-compose.yml
data=$root/data
backups=$root/backups
if (( $# )); then
  [[ $# == 2 && $1 == --profile && $2 == /* && -f $2 && -O $2 && ! -L $2 ]] || exit 64
  [[ $(stat -c %a "$2") =~ ^(400|600)$ ]] || exit 64
  spec=$(jq -ce 'select(keys==["backups","compose","data","mode","project"] and .mode=="manual" and
    (.project|test("^[a-z0-9][a-z0-9_-]*$")) and
    ([.compose,.data,.backups]|all(startswith("/") and (test("[[:cntrl:]]")|not))))' "$2" 2>/dev/null) || exit 64
  mode=manual
  file=$(jq -r .compose <<<"$spec"); data=$(jq -r .data <<<"$spec"); backups=$(jq -r .backups <<<"$spec")
  [[ -f $file && $data != "$backups" ]] || exit 64
  for p in "$file" "$data" "$backups"; do [[ $(realpath -m -- "$p") == "$p" ]] || exit 64; done
  compose+=(--project-name "$(jq -r .project <<<"$spec")" -f "$file")
fi
unit=argus-updater-$(printf %s "$root" | sha256sum | cut -c1-8)
# Raw Compose/inspect output may contain secrets. Never emit it, even on errors.
probe() {
  local config project image image_id commit ids id rows='[]' row registered=false active=false
  config=$("${compose[@]}" config --format json | jq -ce '{project:.name,image:.services.argus.image,
    pull:.services.argus.pull_policy,role:(.services.argus.environment.ARGUS_PROCESS_ROLE // "all"),keyFile:.secrets.argus_master_key.file}')
  project=$(jq -er '.project|select(test("^[a-z0-9][a-z0-9_-]*$"))' <<<"$config")
  image=$(jq -er '.image|select(test("^[a-z0-9][a-zA-Z0-9._:/@-]*$"))' <<<"$config")
  image_id=$(docker image inspect --format '{{.Id}}' "$image")
  commit=$(git rev-parse --verify HEAD)
  # Keep filenames local and never refresh the user's index during diagnosis.
  local changes dirty=false
  changes=$(git --no-optional-locks status --porcelain --untracked-files=all --ignore-submodules=none)
  if [[ -n $changes ]]; then dirty=true; fi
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
trap 'printf "%s\n" "Unable to inspect this installation. Check Docker Compose, Git and jq." >&2; exit 65' ERR
result=$(set -e; probe 2>/dev/null)
printf '%s\n' "$result"
jq -e '.eligible' <<<"$result" >/dev/null || exit 2