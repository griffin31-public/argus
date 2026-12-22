#!/usr/bin/env bash
# Check Argus running as two containers: the web container (ARGUS_PROCESS_ROLE=web)
# and the argus-worker container. Run it from the folder with docker-compose.yml,
# after: ARGUS_PROCESS_ROLE=web docker compose --profile worker up -d --wait
# Usage: scripts/smoke-worker.sh [BASE_URL]
# Needs jq, ARGUS_ACCESS_KEY (bun run auth:access-key) and, for HTTPS,
# ARGUS_SMOKE_CACERT as in scripts/smoke.sh.
set -euo pipefail
BASE="${1:-https://localhost:8100}"
: "${ARGUS_ACCESS_KEY:?set ARGUS_ACCESS_KEY (bun run auth:access-key)}"
TLS=()
if [ -n "${ARGUS_SMOKE_CACERT:-}" ]; then
  TLS=(--cacert "$ARGUS_SMOKE_CACERT")
fi
api() { curl "${TLS[@]}" -sS -H "Authorization: Bearer $ARGUS_ACCESS_KEY" "$@"; }
health() { api -f "$BASE/api/health"; }
runs() { api -f "$BASE/api/jobs/$1/executions" | jq '.data | length'; }
fail() { echo "  ✗ $*" >&2; exit 1; }

echo "→ the worker container is healthy"
docker compose exec -T argus-worker bun run scripts/worker.ts --check || fail "worker heartbeat is missing or stale"
echo "  ✓ heartbeat is fresh"

echo "→ the web container only serves, and sees the worker"
worker_host=$(docker compose exec -T argus-worker hostname | tr -d '\r')
h=$(health)
role=$(jq -r .data.queue.role <<<"$h")
[ "$role" = web ] || fail "web container runs as '$role', expected 'web'"
jq -e --arg host "$worker_host" '.data.queue.workers | any(.role == "worker" and .hostname == $host)' <<<"$h" >/dev/null \
  || fail "no live worker from $worker_host: $(jq -c .data.queue.workers <<<"$h")"
echo "  ✓ role web, worker $worker_host is live"

# A container that ran with role "all" just before (the single-container check)
# still counts as a live worker until its last heartbeat is 45s old.
echo "→ no other worker is live"
for _ in $(seq 1 60); do
  others=$(health | jq --arg host "$worker_host" '[.data.queue.workers[] | select(.hostname != $host)] | length')
  [ "$others" = 0 ] && break
  sleep 1
done
[ "$others" = 0 ] || fail "another worker is still live: $(health | jq -c .data.queue.workers)"
echo "  ✓ only $worker_host"

echo "→ a job started in the web container is run by the worker"
jid=$(api -f -X POST "$BASE/api/jobs" -H 'content-type: application/json' \
  -d '{"name":"smoke-worker","reportType":"sign-in-anomalies","scheduleType":"preset","schedulePreset":"daily"}' | jq -r .data.id)
trap 'api -o /dev/null -X DELETE "$BASE/api/jobs/$jid" || true' EXIT
api -f -o /dev/null -X POST "$BASE/api/jobs/$jid/run" || fail "the run did not finish"
[ "$(runs "$jid")" = 1 ] || fail "expected 1 run in the history"
echo "  ✓ ran"

echo "→ with the worker stopped, a run waits in the queue"
docker compose stop argus-worker >/dev/null
code=$(api -o /dev/null -w '%{http_code}' --max-time 60 -X POST "$BASE/api/jobs/$jid/run" || true)
[ "$code" = 503 ] || fail "expected 503 while the worker is stopped, got $code"
[ "$(runs "$jid")" = 1 ] || fail "the web container ran the job itself"
echo "  ✓ 503, not run"

echo "→ the worker runs it once it is back"
docker compose start argus-worker >/dev/null
for _ in $(seq 1 90); do
  [ "$(runs "$jid")" = 2 ] && break
  sleep 1
done
[ "$(runs "$jid")" = 2 ] || fail "the queued run did not run after the worker came back"
echo "  ✓ the queued run finished"

echo "All web + worker checks passed."
