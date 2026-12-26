# container/

Everything that builds the Argus image. The release workflow builds and signs the published image from these files; `./install.sh --edge` and `docker compose up --build` build the same image locally. Most people never need this folder: run `./install.sh` in the repo root (see [INSTALL.md](../INSTALL.md)).

| File | What it does |
|------|--------------|
| `Dockerfile` | Two stages. `build` installs every dependency and runs `next build`; `runtime` installs only the packages that run, without optional and peer packages, and takes the built `.next` and the five scripts the container uses. CI fails when the image is over 120 MB compressed. The Bun base image is pinned by digest (bump it by hand together with `.bun-version`; Dependabot cannot read it). `tini` runs as PID 1. |
| `Dockerfile.dockerignore` | What stays out of the build context. BuildKit picks it up automatically because it sits next to the Dockerfile. |
| `entrypoint.sh` | Stops with a clear message when no master key is set, applies database migrations and seeds (not in the worker), then runs the command. |
| `healthcheck.ts` | Docker's health check: exits 0 when `/api/health` answers on the loopback app port. |

## Building and running without Compose

For a new, empty manual installation only. Start from [verified source](../INSTALL.md#install). Use a unique name and port. This example is outside managed updates; existing installations use the [manual bridge](../INSTALL.md#manual-bridge).

```bash
docker build -f container/Dockerfile -t argus-example:local .

mkdir -p data backups secrets
(umask 077; openssl rand -hex 32 > secrets/argus_master_key)
# Linux only: the container runs as uid 1000
sudo chown 1000:1000 data backups secrets/argus_master_key

docker run -d --name argus-example \
  --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  --tmpfs /tmp:size=256m,mode=1777,noexec,nosuid,nodev \
  --tmpfs /app/.next/cache:size=256m,uid=1000,gid=1000,noexec,nosuid,nodev \
  -p 127.0.0.1:8100:8100 \
  -v "$PWD/data":/app/data \
  -v "$PWD/backups":/app/backups \
  -v "$PWD/secrets/argus_master_key":/run/secrets/argus_master_key:ro \
  -e ARGUS_MASTER_KEY_FILE=/run/secrets/argus_master_key \
  -e ARGUS_CONTAINER_NAME=argus-example \
  argus-example:local
```

Then open `https://localhost:8100`. The first admin's password is in `docker logs argus-example 2>&1 | grep "Admin password"`.

Mount both folders: without `-v`, the database lives only inside the container and is lost when it is removed.