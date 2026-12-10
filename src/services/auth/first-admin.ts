import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { usersDao } from "@/db/dao/users";
import { auditDao } from "@/db/dao/audit";
import { getEnv } from "@/config/env";
import { hashPassword, validatePassword, validateUsername } from "./accounts";

/**
 * The first admin comes from the host, like pgAdmin: whoever controls the machine
 * controls Argus.
 *
 * While no account exists, Argus creates one admin on start:
 *   - ARGUS_ADMIN_USERNAME (default "admin")
 *   - ARGUS_ADMIN_PASSWORD, or ARGUS_ADMIN_PASSWORD_FILE (a Compose secret)
 *   - no password set: Argus generates one, prints it once to the log, and asks the
 *     admin to choose their own at first sign-in.
 *
 * The variables only seed an empty database. Changing them later does nothing, so a
 * Compose file never overrides a password someone changed; use
 * `bun run auth:reset-password <username>` on the host instead.
 */

export interface FirstAdminResult {
  created: boolean;
  username?: string;
  /** Set only when Argus generated the password (it is printed to the log). */
  generatedPassword?: string;
}

const g = globalThis as unknown as { __argusFirstAdmin?: Promise<FirstAdminResult> | null };

function adminPassword(env: ReturnType<typeof getEnv>, read: (path: string) => string): string | undefined {
  const file = env.ARGUS_ADMIN_PASSWORD_FILE?.trim();
  if (file) {
    if (env.ARGUS_ADMIN_PASSWORD) throw new Error("Set ARGUS_ADMIN_PASSWORD or ARGUS_ADMIN_PASSWORD_FILE, not both");
    try {
      return read(file).trim();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code ?? "read failed";
      throw new Error(`ARGUS_ADMIN_PASSWORD_FILE could not be read (${file}: ${code})`);
    }
  }
  return env.ARGUS_ADMIN_PASSWORD || undefined;
}

/** 18 random bytes → 24 URL-safe characters. */
export function generatePassword(): string {
  return randomBytes(18).toString("base64url");
}

async function seed(
  read: (path: string) => string,
  log: (line: string) => void,
): Promise<FirstAdminResult> {
  if (usersDao.count() > 0) return { created: false };
  const env = getEnv();
  const username = validateUsername(env.ARGUS_ADMIN_USERNAME);
  const configured = adminPassword(env, read);
  if (configured) validatePassword(configured, "ARGUS_ADMIN_PASSWORD");
  const password = configured ?? generatePassword();
  const hash = await hashPassword(password);
  // Another process may have won the race while we hashed.
  if (usersDao.count() > 0) return { created: false };
  try {
    usersDao.create(username, hash, { role: "admin", mustChangePassword: !configured });
  } catch {
    return { created: false };
  }
  auditDao.record({ action: "auth.first_admin", outcome: "success", detail: { username, generated: !configured } });
  if (configured) {
    log(`[argus] Created the admin account "${username}" with the password from ARGUS_ADMIN_PASSWORD.`);
    return { created: true, username };
  }
  log(`[argus] Created the admin account "${username}". Admin password: ${password}`);
  log("[argus] Sign in and choose your own password. Lost it? Run: bun run auth:reset-password " + username);
  return { created: true, username, generatedPassword: password };
}

/**
 * Create the first admin if there is no account yet. Called lazily (sign-in page,
 * sign-in, health check); concurrent calls share one attempt.
 */
export async function ensureFirstAdmin(
  opts: { read?: (path: string) => string; log?: (line: string) => void } = {},
): Promise<FirstAdminResult> {
  if (usersDao.count() > 0) return { created: false };
  g.__argusFirstAdmin ??= seed(opts.read ?? ((f) => readFileSync(f, "utf8")), opts.log ?? ((l) => console.log(l))).finally(() => {
    g.__argusFirstAdmin = null;
  });
  return g.__argusFirstAdmin;
}

/** Tests only. */
export function resetFirstAdminState(): void {
  g.__argusFirstAdmin = null;
}
