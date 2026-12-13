import { readFileSync } from "node:fs";
import { usersDao } from "@/db/dao/users";
import { auditDao } from "@/db/dao/audit";
import { getEnv } from "@/config/env";
import { readSecretFile } from "@/config/master-key-file";
import { hashPassword, validatePassword, validateUsername } from "./accounts";
import { oneTimePassword, resetUserPassword } from "./users";
import { createEverythingAlertFor } from "@/services/alerts/everything";

/**
 * The first admin comes from the host, like pgAdmin: whoever controls the machine
 * controls Argus.
 *
 * While no account exists, Argus creates one admin on start:
 *   - ARGUS_ADMIN_USERNAME (default "admin")
 *   - ARGUS_ADMIN_PASSWORD, or ARGUS_ADMIN_PASSWORD_FILE (the argus_admin_password Compose
 *     secret, which Docker Compose always mounts; an empty file counts as no password)
 *   - no password set: Argus generates one and prints it to the log. Until someone signs
 *     in, each start prints a new one (a recreated container has an empty log).
 * Either way the password is only for the first sign-in: the admin then chooses their own.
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

const g = globalThis as unknown as {
  __argusFirstAdmin?: Promise<FirstAdminResult> | null;
  /** This process already created or re-printed the admin password. */
  __argusFirstAdminChecked?: boolean;
};

function adminPassword(env: ReturnType<typeof getEnv>, read: (path: string) => string): string | undefined {
  const file = env.ARGUS_ADMIN_PASSWORD_FILE?.trim();
  if (file) {
    if (env.ARGUS_ADMIN_PASSWORD) throw new Error("Set ARGUS_ADMIN_PASSWORD or ARGUS_ADMIN_PASSWORD_FILE, not both");
    // An empty file (install.sh always creates one) means "generate and print", like an
    // empty ARGUS_ADMIN_PASSWORD.
    return readSecretFile("ARGUS_ADMIN_PASSWORD_FILE", file, read) || undefined;
  }
  return env.ARGUS_ADMIN_PASSWORD || undefined;
}

/** Where to reset a lost password: in the container when Argus runs in one. */
function lostItLine(username: string): string {
  const cmd = `bun run auth:reset-password ${username}`;
  const container = getEnv().ARGUS_CONTAINER_NAME;
  return `[argus] Sign in and choose your own password. Lost it? Run: ${container ? `docker exec ${container} ${cmd}` : cmd}`;
}

async function seed(
  read: (path: string) => string,
  log: (line: string) => void,
): Promise<FirstAdminResult> {
  const env = getEnv();
  const username = validateUsername(env.ARGUS_ADMIN_USERNAME);
  const configured = adminPassword(env, read);
  if (configured) validatePassword(configured, "ARGUS_ADMIN_PASSWORD");
  const password = configured ?? oneTimePassword();
  const hash = await hashPassword(password);
  // Another process may have won the race while we hashed.
  if (usersDao.count() > 0) return { created: false };
  try {
    const admin = usersDao.create(username, hash, { role: "admin", mustChangePassword: true });
    // Fresh install: new jobs are covered by one alert to the admin (DESIGN.md → Alerts).
    createEverythingAlertFor(admin.id);
  } catch {
    return { created: false };
  }
  auditDao.record({ action: "auth.first_admin", outcome: "success", detail: { username, generated: !configured } });
  if (configured) {
    log(`[argus] Created the admin account "${username}" with the password from ARGUS_ADMIN_PASSWORD; choose your own at first sign-in.`);
    return { created: true, username };
  }
  log(`[argus] Created the admin account "${username}". Admin password: ${password}`);
  log(lostItLine(username));
  return { created: true, username, generatedPassword: password };
}

/**
 * A restart before anyone signed in: the log that held the generated password may be
 * gone (a recreated container starts with an empty `docker logs`), and Argus keeps only
 * its hash. So generate a new one and print it again. Never touches a password from
 * ARGUS_ADMIN_PASSWORD (the host still knows it) or anything once someone has signed in.
 */
async function reprint(userCount: number, read: (path: string) => string, log: (line: string) => void): Promise<FirstAdminResult> {
  if (userCount !== 1 || usersDao.anyoneSignedIn()) return { created: false };
  if (adminPassword(getEnv(), read)) return { created: false };
  const username = validateUsername(getEnv().ARGUS_ADMIN_USERNAME);
  const admin = usersDao.findByUsername(username);
  if (!admin || admin.role !== "admin" || !admin.mustChangePassword || admin.disabledAt) return { created: false };
  const { password } = await resetUserPassword(admin.id, "argus");
  log(`[argus] Nobody has signed in yet. Admin password: ${password}`);
  log(lostItLine(username));
  return { created: false, username, generatedPassword: password };
}

/**
 * Create the first admin if there is no account yet, or (once per process) print a new
 * generated password if nobody has signed in yet. Called lazily (sign-in page, sign-in,
 * health check); concurrent calls share one attempt.
 */
export async function ensureFirstAdmin(
  opts: { read?: (path: string) => string; log?: (line: string) => void } = {},
): Promise<FirstAdminResult> {
  if (g.__argusFirstAdmin) return g.__argusFirstAdmin;
  // Once per process: later calls (every health check) cost nothing.
  if (g.__argusFirstAdminChecked) return { created: false };
  g.__argusFirstAdminChecked = true;
  const log = opts.log ?? ((l) => console.log(l));
  const count = usersDao.count();
  const read = opts.read ?? ((f: string) => readFileSync(f, "utf8"));
  g.__argusFirstAdmin = (count > 0 ? reprint(count, read, log) : seed(read, log))
    .catch((err: unknown) => {
      // A bad setting (say, a too-short ARGUS_ADMIN_PASSWORD) is tried again on the next call.
      g.__argusFirstAdminChecked = false;
      throw err;
    })
    .finally(() => {
      g.__argusFirstAdmin = null;
    });
  return g.__argusFirstAdmin;
}

/** For the public routes that trigger seeding: log a failure instead of failing the request. */
export async function ensureFirstAdminLogged(): Promise<void> {
  await ensureFirstAdmin().catch((err) =>
    console.error(`[argus] Could not create the admin account: ${err instanceof Error ? err.message : err}`),
  );
}

/** Tests only: act like a new process. */
export function resetFirstAdminState(): void {
  g.__argusFirstAdmin = null;
  g.__argusFirstAdminChecked = false;
}
