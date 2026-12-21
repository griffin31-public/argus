#!/usr/bin/env bash
# In the disposable Linux guest, reproduce transaction.sh's private extraction.
set -euo pipefail
[[ $(id -u) == 1000 && $(hostname) == colima-argus-qa-* && $PWD == /var/lib/argus-qa/candidate ]]
umask 077
context=$(mktemp -d)
git archive "$1" | tar -xf - -C "$context"
[[ $(stat -c %a "$context/package.json") == 600 && $(stat -c %a "$context/src") == 700 ]]
image=$(docker build -q -f "$context/container/Dockerfile" "$context")
export ARGUS_MASTER_KEY=$(openssl rand -hex 32)
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
  -e ARGUS_MASTER_KEY "$image" sh -ec '
    test "$(id -u)" = 1000
    test -s /app/data/argus.db
    for path in package.json src scripts src/db/migrate.ts /usr/local/lib/argus/healthcheck.ts; do
      test "$(stat -c %u "$path")" = 0
      test -r "$path" && ! test -w "$path" || exit 1
    done
    test -x src && test -x scripts
  '
echo "Private checkout startup and permissions passed"
