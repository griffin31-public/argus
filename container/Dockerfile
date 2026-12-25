# syntax=docker/dockerfile:1
# Argus runs under Bun at runtime: required for the bun:sqlite driver.
# Build from the repo root: docker build -f container/Dockerfile .
#
# The build stage installs every dependency and runs `next build`.
# The runtime stage installs production dependencies only (its own install, so
# no slow cross-stage node_modules copy) and takes just the built `.next` from
# the build stage. Playwright, drizzle-kit, eslint, TypeScript, Tailwind and
# tests/ never reach the image.
#
# Bun is pinned to the same version as CI (.bun-version), and the base image by
# digest. Bump both together by hand: Dependabot cannot read an image from ARG.
ARG BUN_IMAGE=oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b

# Both stages inherit the same Alpine security fixes. Fail the build if a
# mirror cannot supply the fixed packages, including split BusyBox/musl tools.
FROM ${BUN_IMAGE} AS patched
RUN apk add --no-cache --upgrade \
    'busybox>=1.37.0-r21' 'busybox-binsh>=1.37.0-r21' 'ssl_client>=1.37.0-r21' \
    'musl>=1.2.5-r13' 'musl-utils>=1.2.5-r13' \
    'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0' 'zlib>=1.3.2-r1'

FROM patched AS build
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
# We run `next start` under Bun (not standalone) because the SQLite driver is
# loaded via createRequire and isn't captured by Next tracing.
# container/ only matters to the runtime stage: excluding it keeps this build
# cached when the entrypoint or healthcheck changes.
COPY --exclude=container . .
RUN bun run build && rm -rf .next/cache .next/types .next/trace .next/trace-build .next/diagnostics

FROM patched AS runtime
LABEL org.opencontainers.image.title="Argus" \
      org.opencontainers.image.description="Self-hosted Microsoft 365 reporting and automation" \
      org.opencontainers.image.source="https://github.com/griffin31-public/argus" \
      org.opencontainers.image.licenses="MIT"

# tini as PID 1: forwards signals and reaps zombies, also with a plain `docker run`.
# hadolint ignore=DL3018
RUN apk add --no-cache tini

WORKDIR /app
# ARGUS_OLLAMA_URL: localhost inside the container is the container itself.
# Docker Desktop resolves host.docker.internal; on Linux, uncomment extra_hosts
# in docker-compose.yml.
ENV NODE_ENV=production \
    PORT=8100 \
    ARGUS_ENV=production \
    ARGUS_DB_PATH=/app/data/argus.db \
    ARGUS_BACKUP_DIR=/app/backups \
    ARGUS_OLLAMA_URL=http://host.docker.internal:11434/v1 \
    ARGUS_COMPOSE_SERVICE=argus \
    NEXT_TELEMETRY_DISABLED=1

COPY --chmod=go=rX package.json bun.lock ./
# Leave out what only a build needs or nobody uses. Optional: the Next.js compiler
# and image resizing (sharp), each in a musl and a glibc copy. Peer: types and
# Playwright. The .map files only help when debugging other people's packages.
# CI fails when the image grows past its size limit (.github/workflows/ci.yml).
RUN bun install --frozen-lockfile --omit=dev --omit=optional --omit=peer \
  && find node_modules -name '*.map' -delete \
  && rm -rf /root/.bun/install/cache

# Only what runs: the build output, plus the TypeScript the container scripts run
# directly with Bun (migrate, seed, container-start, worker, auth:*, db:backup), the
# migrations, and the report plugin manifests/fixtures read from disk. A new script
# that must run in the container is added to the list below.
# --chmod: the installed updater extracts with umask 077. Code stays root-owned but
# readable by the runtime user, nested directories included. A separate chmod step
# would store every file twice.
COPY --from=build /app/.next ./.next
COPY --chmod=go=rX public ./public
COPY --chmod=go=rX tsconfig.json next.config.mjs ./
COPY --chmod=go=rX drizzle ./drizzle
COPY --chmod=go=rX community-reports ./community-reports
COPY --chmod=go=rX reports ./reports
COPY --chmod=go=rX automations ./automations
COPY --chmod=go=rX drift-packs ./drift-packs
COPY --chmod=go=rX scripts/access-key.ts scripts/container-start.ts scripts/db-backup.ts \
     scripts/reset-password.ts scripts/worker.ts ./scripts/
COPY --chmod=go=rX src ./src
COPY --chmod=0755 container/entrypoint.sh /usr/local/bin/argus-entrypoint
COPY --chmod=go=rX container/healthcheck.ts /usr/local/lib/argus/healthcheck.ts

# /app stays root-owned and read-only to the app. Writable: the data and backup
# folders and Next's cache dir (a tmpfs under read_only in docker-compose.yml).
RUN mkdir -p /app/data /app/backups /app/.next/cache \
  && chown 1000:1000 /app/data /app/backups /app/.next/cache

# bun user (uid/gid 1000 in the oven/bun image), numeric so the host can resolve it.
USER 1000:1000
# HTTPS (self-signed on first boot, or ARGUS_TLS_CERT_FILE/KEY_FILE). Next itself
# listens on 127.0.0.1:8180 inside the container only.
EXPOSE 8100

# What this image runs, passed in by install.sh (version, git commit, its date, the branch).
# Last on purpose: a new commit doesn't throw away the cached layers above. Empty
# when built some other way; the portal then says "Version unknown".
ARG ARGUS_VERSION=""
ARG ARGUS_COMMIT=""
ARG ARGUS_COMMIT_DATE=""
ARG ARGUS_BRANCH=""
LABEL org.opencontainers.image.revision="${ARGUS_COMMIT}" org.opencontainers.image.version="${ARGUS_VERSION}"
ENV ARGUS_VERSION=${ARGUS_VERSION} \
    ARGUS_COMMIT=${ARGUS_COMMIT} \
    ARGUS_COMMIT_DATE=${ARGUS_COMMIT_DATE} \
    ARGUS_BRANCH=${ARGUS_BRANCH}

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD ["bun", "/usr/local/lib/argus/healthcheck.ts"]

ENTRYPOINT ["/sbin/tini", "--", "argus-entrypoint"]
CMD ["bun", "run", "start:container"]
