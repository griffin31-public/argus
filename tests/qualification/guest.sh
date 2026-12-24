#!/usr/bin/env bash
set -euo pipefail
[[ $PWD == /var/lib/argus-qa && $(hostname) == colima-argus-qa-* && $(id -u) == 1000 ]]
for host in api.github.com github.com ghcr.io; do
  [[ $(getent ahostsv4 "$host" | awk '{print $1}' | sort -u) == 127.0.0.1 ]]
done
umask 022
lab=$PWD
target=$1; shift
export NODE_EXTRA_CA_CERTS="$lab/cert.pem" GIT_SSL_CAINFO="$lab/cert.pem" GIT_TERMINAL_PROMPT=0
export GIT_AUTHOR_NAME=Qualification GIT_AUTHOR_EMAIL=qa@example.invalid
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL
mirror=$lab/griffin31-public/argus.git
# What release.yml builds for a tag, for the guest's registry. Nobody signs it yet.
build_release() {
  local tag=$1 sha=$2 context
  context=$(mktemp -d)
  git archive "$sha" | tar -xf - -C "$context"
  docker build -q --provenance=false -t "qa-release:$tag" -f "$context/container/Dockerfile" \
    --build-arg "ARGUS_VERSION=$tag" --build-arg "ARGUS_COMMIT=$sha" \
    --build-arg "ARGUS_COMMIT_DATE=$(git log -1 --format=%cI "$sha")" --build-arg ARGUS_BRANCH=HEAD "$context" >/dev/null
  docker save "qa-release:$tag" | python3 "$lab/registry.py" add "$tag"
  docker image rm "qa-release:$tag" >/dev/null
  rm -rf "$context"
}
sign() { echo "$1 $2" > "$lab/registry/signed/$(cut -d: -f2 "$lab/registry/tags/$1")"; }
git clone -q --bare source.bundle "$mirror"
git clone -q source.bundle candidate
cd candidate
base=$(git rev-parse HEAD)
previous=$(git rev-parse "refs/tags/$1^{commit}")
for tag in "$@"; do
  git merge-base --is-ancestor "refs/tags/$tag^{commit}" "$previous"
  mkdir "$lab/notes-$tag"
  git archive "$tag" package.json CHANGELOG.md scripts src/services/update | tar xf - -C "$lab/notes-$tag"
  (cd "$lab/notes-$tag"; bun run scripts/release-notes.ts "$tag") > "$lab/$tag.md"
done
# A squash promotion creates a new commit with main as its parent. Never
# modify a real branch, tag, changelog or route to do the rehearsal.
if [[ v$(jq -r .version package.json) != "$target" ]]; then
  jq --arg v "${target#v}" '.version=$v' package.json > pkg && mv pkg package.json
  sed -i "0,/^## \[Unreleased\]/{s/^## \[Unreleased\]/## [${target#v}] — $(date -u +%F)\n\n### Upgrading\n\n- Test candidate only./;}" CHANGELOG.md
  printf '%s\n' "$@" | jq -Rn --arg to "$target" '[inputs|{from:.,to:$to,layout:"stock-bind-v2"}]' > release/upgrade-paths.json
  git add CHANGELOG.md package.json release/upgrade-paths.json
  echo "PROVISIONAL: repeat on the final release tree before qualification"
fi
bun run scripts/release-notes.ts "$target" > "$lab/$target.md"
tree=$(git write-tree)
candidate=$(git commit-tree "$tree" -p "$previous" -m "Local qualification $target")
echo "input=$base tree=$tree simulated-main=$candidate"
bash tests/qualification/umask.sh "$candidate"
# Transfer only inside this VM. The mirror initially advertises the source releases.
git --git-dir="$mirror" fetch -q "$PWD" "$candidate"
git --git-dir="$mirror" update-ref "refs/tags/$target" "$candidate" ""
git update-ref "refs/tags/$target" "$candidate" ""
bun run --silent scripts/release-file.ts "$target" > "$lab/$target.json"
build_release "$target" "$candidate"
for tag in "$@"; do
  if git cat-file -e "$tag:scripts/release-file.ts" 2>/dev/null; then
    bun run --silent scripts/release-file.ts "$tag" > "$lab/$tag.json"
  fi
  git cat-file -e "$tag:scripts/updater/image.ts" 2>/dev/null || continue
  if [[ ! -e $lab/registry/tags/$tag ]]; then
    build_release "$tag" "$(git rev-parse "$tag^{commit}")"
    sign "$tag" "$(git rev-parse "$tag^{commit}")"
  # The stand-in has no part in this one: cosign itself refuses a published image for another commit.
  elif answer=$(bun --no-env-file scripts/updater/image.ts check "$tag" "$candidate" "$(cat "$lab/registry/tags/$tag")" 2>&1) ||
    [[ $answer != *"isn't signed by the Argus release"* ]]; then
    echo "cosign didn't refuse $tag for another commit: $answer"; exit 1
  fi
done
cd "$lab"
docker run -d --name argus --network none oven/bun:1.4.5 tail -f /dev/null >/dev/null
port=18100
failures=0
for source in "$@"; do
  for mode in main HEAD; do
    project=q${port}
    from=$(git --git-dir="$mirror" rev-parse "refs/tags/$source^{commit}")
    git --git-dir="$mirror" update-ref refs/heads/main "$from"
    git --git-dir="$mirror" symbolic-ref HEAD refs/heads/main
    echo "$source" > published
    git clone -q --no-tags --branch main "$mirror" "$project"
    cd "$project"
    git fetch -q origin "refs/tags/$source:refs/tags/$source"
    git remote set-url origin https://github.com/griffin31-public/argus.git
    if [[ $mode == HEAD ]]; then git switch -q --detach "$from"; fi
    mkdir -m700 data backups
    mkdir data/update; chmod 2770 data/update
    role=all
    if [[ $mode == HEAD ]]; then role=web; fi
    mkdir -m700 secrets
    ( umask 077
      openssl rand -hex 20 > secrets/argus_admin_password
      printf 'PORT=%s\nARGUS_UPDATE_CHECK=off\nARGUS_PROCESS_ROLE=%s\n' "$port" "$role" >.env
    )
    echo "Installing $source ($mode, $role)"
    ./install.sh </dev/null > "$lab/$project-install.log" 2>&1 || { tail -15 "$lab/$project-install.log"; exit 1; }
    git --git-dir="$mirror" update-ref refs/heads/main "$candidate"
    echo "$target $*" > "$lab/published"
    if ! python3 "$lab/exercise.py" "$from" "$candidate" "$port" "$mode"; then
      echo "Failed rehearsal: $source ($mode)"
      failures=$((failures+1))
    fi
    cd "$lab"
    port=$((port+1))
  done
done
exit "$failures"
