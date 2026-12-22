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
RUN bun run build && rm -rf .next/cache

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
    ARGUS_CONTAINER_NAME=argus \
    NEXT_TELEMETRY_DISABLED=1

COPY package.json bun.lock ./
# next lists @playwright/test as an optional peer, which bun installs even with
# --production; the app never uses it.
RUN bun install --frozen-lockfile --production \
  && rm -rf node_modules/@playwright node_modules/playwright node_modules/playwright-core \
     /root/.bun/install/cache

# Only what runs: the build output, plus the TypeScript the container scripts run
# directly with Bun (migrate, seed, container-start, auth:*, db:backup), the
# migrations, and the report plugin manifests/fixtures read from disk.
COPY --from=build /app/.next ./.next
COPY public ./public
COPY tsconfig.json next.config.mjs ./
COPY drizzle ./drizzle
COPY examples ./examples
COPY community-reports ./community-reports
COPY reports ./reports
COPY automations ./automations
COPY drift-packs ./drift-packs
COPY scripts ./scripts
COPY src ./src
COPY --chmod=0755 container/entrypoint.sh /usr/local/bin/argus-entrypoint
COPY container/healthcheck.ts /usr/local/lib/argus/healthcheck.ts

# /app stays root-owned and read-only to the app. Writable: the data and backup
# folders and Next's cache dir (a tmpfs under read_only in docker-compose.yml).
# The installed updater extracts with umask 077. Keep code root-owned but
# readable by the runtime user, including nested directories and the probe.
RUN chmod -R go=rX package.json bun.lock tsconfig.json next.config.mjs public drizzle \
      examples community-reports reports automations drift-packs scripts src \
      /usr/local/lib/argus/healthcheck.ts \
  && mkdir -p /app/data /app/backups /app/.next/cache \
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
