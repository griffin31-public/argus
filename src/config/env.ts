import { z } from "zod";
import { loadMasterKeyFile } from "./master-key-file";

/**
 * Environment schema. Only ARGUS_MASTER_KEY is a true secret; everything else
 * is optional with sane defaults. All other credentials live in the encrypted
 * vault, not the environment.
 */
const envSchema = z.object({
  // 32 bytes as 64 hex chars. Optional at import time so the app can boot into a
  // "generate a key" UI state; the vault layer enforces presence when used.
  ARGUS_MASTER_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/u, "ARGUS_MASTER_KEY must be 64 hex characters (32 bytes)")
    .optional(),
  // Read the key from this file instead (Docker / Compose secrets, e.g.
  // /run/secrets/argus_master_key). See src/config/master-key-file.ts.
  ARGUS_MASTER_KEY_FILE: z.string().optional(),
  // 8100 = the hundred eyes of Argus Panoptes (Ovid). Override with PORT.
  PORT: z.coerce.number().int().positive().default(8100),
  ARGUS_DB_PATH: z.string().min(1).default("./data/argus.db"),
  // Whole-database snapshots (src/services/db-backup.ts). Default: backups/ next to the DB.
  ARGUS_BACKUP_DIR: z.string().optional(),
  // How many daily snapshots to keep (pre-migrate and manual snapshots keep 3 each).
  ARGUS_BACKUP_KEEP: z.coerce.number().int().min(1).max(365).default(7),
  // Hosts on a private network that webhooks may still call (comma separated names
  // or IPs), e.g. an internal n8n. Everything else private is refused (src/lib/outbound-url.ts).
  ARGUS_ALLOWED_PRIVATE_HOSTS: z.string().optional(),
  // Max scheduled jobs allowed to run Graph queries simultaneously. Caps the
  // burst when many jobs share a fire time (e.g. all "daily" at 08:00) so the
  // tenant isn't throttled. Excess runs queue. See scheduler runQueue.
  ARGUS_MAX_CONCURRENT_RUNS: z.coerce.number().int().positive().max(64).default(4),
  // AI investigations get their own cap (review finding 16): a 10-minute
  // investigation must never hold a slot that scheduled reports need.
  ARGUS_MAX_CONCURRENT_AGENTS: z.coerce.number().int().positive().max(16).default(1),
  // Which part of Argus this process runs (src/services/worker.ts):
  //   all    — web + scheduler + queue worker in one process (default; `bun run dev`)
  //   web    — UI and API only; runs are queued for a separate worker
  //   worker — scheduler + queue worker only (`bun run worker`, the argus-worker service)
  ARGUS_PROCESS_ROLE: z.enum(["all", "web", "worker"]).default("all"),
  ARGUS_ENV: z.enum(["production", "staging", "dev"]).default("production"),
  // Sign-in gate (src/proxy.ts). "password" (default) requires a signed-in user
  // (username + password); "access-key" is the old name for the same
  // thing. "off" is only for a host nobody else can reach (local dev, isolated CI).
  ARGUS_AUTH_MODE: z.enum(["password", "access-key", "off"]).default("password"),
  // The machine access key derived from ARGUS_MASTER_KEY (`bun run auth:access-key`).
  // "off" disables it once scripts use revocable API tokens (Settings → API).
  ARGUS_ACCESS_KEY_MODE: z.enum(["on", "off"]).default("on"),
  // First admin (src/services/auth/first-admin.ts). Used once, while no account exists:
  // Argus creates this admin on start. Without a password it generates one and prints it
  // to the log. Later changes here do nothing; use `bun run auth:reset-password`.
  ARGUS_ADMIN_USERNAME: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().default("admin")),
  ARGUS_ADMIN_PASSWORD: z.string().optional(),
  // Read the first admin's password from this file instead (Compose secret).
  ARGUS_ADMIN_PASSWORD_FILE: z.string().optional(),
  // How the host commands Argus shows reach it (src/services/auth/host-commands.ts). The
  // Docker image sets the Compose service. Set the container name for a container started
  // with `docker run --name`. Both unset: Argus shows the plain `bun run …` command.
  ARGUS_COMPOSE_SERVICE: z.string().trim().regex(/^[\w.-]{1,128}$/u).optional(),
  ARGUS_CONTAINER_NAME: z.string().trim().regex(/^[\w.-]{1,128}$/u).optional(),
  // Container HTTPS front (scripts/container-start.ts). "on" serves HTTPS on PORT
  // with a self-signed or provided certificate; "off" serves plain HTTP.
  ARGUS_TLS: z.enum(["on", "off"]).default("on"),
  // Extra names/IPs for the self-signed certificate (comma separated).
  ARGUS_TLS_HOSTNAMES: z.string().optional(),
  // Use your own certificate instead of the self-signed one (PEM file paths).
  ARGUS_TLS_CERT_FILE: z.string().min(1).optional(),
  ARGUS_TLS_KEY_FILE: z.string().min(1).optional(),
  // The https:// origin people open Argus at (e.g. https://argus.example.com). When set,
  // Microsoft sign-in redirects for admin Authorize are built from it instead of
  // request headers. Must match the redirect URI registered on the Entra app.
  ARGUS_PUBLIC_ORIGIN: z.string().trim().optional(),
  // "auto": device-code only to create the first Reporting app, then certificate-backed
  // Authorization Code + PKCE for later admin setup. Explicit modes keep their
  // original behavior; "auth-code" never falls back to device-code.
  ARGUS_M365_SETUP_FLOW: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.enum(["auto", "device-code", "auth-code"]).default("auto"),
  ),
  // Loopback port `next start` listens on behind the HTTPS front.
  ARGUS_INTERNAL_PORT: z.coerce.number().int().positive().default(8180),
  // Default Ollama server URL in Settings → AI. The image sets
  // http://host.docker.internal:11434/v1 (localhost is the container itself).
  ARGUS_OLLAMA_URL: z.string().optional(),
  // Twice a day, ask GitHub's public API whether a newer release is available
  // (src/services/update/check.ts). "off" for servers that must never call out.
  ARGUS_UPDATE_CHECK: z.enum(["on", "off"]).default("on"),
  // Build info, set by install.sh as Docker build args (container/Dockerfile).
  // Empty when the image was built some other way.
  ARGUS_VERSION: z.string().optional(),
  ARGUS_COMMIT: z.string().optional(),
  ARGUS_COMMIT_DATE: z.string().optional(),
  ARGUS_BRANCH: z.string().optional(),
  // Proxy for the update check's call to GitHub (docker-compose.yml passes the host's HTTPS_PROXY).
  ARGUS_HTTPS_PROXY: z.string().optional(),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Parse and validate the environment from process.env. Not cached: parsing a
 * handful of vars is cheap, and caching breaks test isolation (a key set after
 * the first read would be invisible). Throws on malformed values.
 */
export function getEnv(): Env {
  loadMasterKeyFile();
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}

/** True when a usable master key is present in the environment. */
export function hasMasterKey(): boolean {
  return Boolean(getEnv().ARGUS_MASTER_KEY);
}
