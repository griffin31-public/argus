import { usersDao, normalizeUsername } from "@/db/dao/users";
import type { User } from "@/db/schema";
import { UnauthorizedError, ValidationError } from "@/lib/errors";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/access";

/**
 * User accounts: username + password (argon2id via Bun.password).
 *
 * - The first admin comes from the host (ARGUS_ADMIN_PASSWORD or a generated
 *   password in the log, see first-admin.ts). `bun run auth:reset-password`
 *   recovers any account.
 * - Failed sign-ins slow down instead of locking the account, so nobody can lock
 *   the admin out on purpose. Each failure is counted three ways:
 *     address + username  3 free tries, then 1 s, 2 s, 4 s … up to 15 minutes
 *     address             20 free tries (any username), then the same delays
 *     username            10 free tries from any address, then at most 30 s
 *   A successful sign-in clears the first and third; counts expire after an hour
 *   without failures. The state is in memory, so a restart clears it.
 */
const USERNAME_RE = /^[a-z0-9][a-z0-9._@-]{2,63}$/u;

interface Limit {
  free: number;
  capMs: number;
}
const LIMITS = {
  pair: { free: 3, capMs: 15 * 60_000 },
  ip: { free: 20, capMs: 15 * 60_000 },
  user: { free: 10, capMs: 30_000 },
} satisfies Record<string, Limit>;
const FORGET_AFTER_MS = 60 * 60_000;
const MAX_TRACKED = 10_000;

interface Bucket {
  count: number;
  /** No attempt is checked before this time (ms). */
  nextAt: number;
  lastAt: number;
}
interface AuthState {
  failures: Map<string, Bucket>;
}
const g = globalThis as unknown as { __argusAuth?: AuthState; __argusAuthChecking?: Set<string> };
const state: AuthState = (g.__argusAuth ??= { failures: new Map() });
/**
 * Usernames with a password check in progress. The failure is recorded only after the
 * slow hash, so parallel tries would all pass the throttle check: one check per username
 * at a time.
 */
const checking: Set<string> = (g.__argusAuthChecking ??= new Set());

export function validateUsername(raw: string): string {
  const u = normalizeUsername(raw);
  if (!USERNAME_RE.test(u)) {
    throw new ValidationError("Invalid username", {
      username: "3–64 characters: letters, digits, dot, dash, underscore or @",
    });
  }
  return u;
}

export function validatePassword(pw: string, field = "password"): void {
  if (pw.length < MIN_PASSWORD_LENGTH) {
    throw new ValidationError("Password too short", { [field]: `At least ${MIN_PASSWORD_LENGTH} characters` });
  }
  if (pw.length > 256) throw new ValidationError("Password too long", { [field]: "At most 256 characters" });
}

export function hashPassword(pw: string): Promise<string> {
  return Bun.password.hash(pw, { algorithm: "argon2id" });
}

function limitFor(key: string): Limit {
  if (key.startsWith("pair|")) return LIMITS.pair;
  return key.startsWith("ip|") ? LIMITS.ip : LIMITS.user;
}

function prune(now: number): void {
  if (state.failures.size < MAX_TRACKED) return;
  for (const [k, b] of state.failures) if (now - b.lastAt > FORGET_AFTER_MS) state.failures.delete(k);
  // Still full (a flood of fresh entries): drop the oldest half.
  if (state.failures.size >= MAX_TRACKED) {
    const keys = [...state.failures.keys()].slice(0, Math.floor(MAX_TRACKED / 2));
    for (const k of keys) state.failures.delete(k);
  }
}

function bucket(key: string, now: number): Bucket | undefined {
  const b = state.failures.get(key);
  if (b && now - b.lastAt > FORGET_AFTER_MS) {
    state.failures.delete(key);
    return undefined;
  }
  return b;
}

function assertNotThrottled(keys: string[], now: number): void {
  const waitMs = Math.max(0, ...keys.map((k) => (bucket(k, now)?.nextAt ?? 0) - now));
  if (waitMs > 0) {
    const secs = Math.ceil(waitMs / 1000);
    const when = secs >= 120 ? `${Math.ceil(secs / 60)} minutes` : `${secs} second${secs === 1 ? "" : "s"}`;
    throw new UnauthorizedError(`Too many failed attempts — try again in ${when}`);
  }
}

function recordFailure(keys: string[], now: number): void {
  prune(now);
  for (const key of keys) {
    const { free, capMs } = limitFor(key);
    const count = (bucket(key, now)?.count ?? 0) + 1;
    const delay = count < free ? 0 : Math.min(1000 * 2 ** (count - free), capMs);
    state.failures.set(key, { count, nextAt: now + delay, lastAt: now });
  }
}

function clearKeys(keys: string[]): void {
  for (const k of keys) state.failures.delete(k);
}

function throttleKeys(username: string, ip: string | undefined): { all: string[]; onSuccess: string[] } {
  const addr = ip || "unknown";
  const pair = `pair|${addr}|${username}`;
  const user = `user|${username}`;
  return { all: [pair, `ip|${addr}`, user], onSuccess: [pair, user] };
}

const WRONG_PASSWORD = "Username or password is incorrect";

// A real argon2id hash so unknown usernames cost the same as wrong passwords.
let dummyHash: Promise<string> | null = null;

/** Check a username + password. `ip` is the client address (for the failure counters). */
export async function verifyLogin(
  username: string,
  password: string,
  opts: { ip?: string; now?: number } = {},
): Promise<User> {
  const now = opts.now ?? Date.now();
  const key = normalizeUsername(username);
  const keys = throttleKeys(key, opts.ip);
  assertNotThrottled(keys.all, now);
  if (checking.has(key)) throw new UnauthorizedError("Another sign-in for this username is being checked — try again in a moment");
  checking.add(key);
  try {
    return await checkPassword(key, password, keys, now);
  } finally {
    checking.delete(key);
  }
}

async function checkPassword(
  key: string,
  password: string,
  keys: { all: string[]; onSuccess: string[] },
  now: number,
): Promise<User> {
  const found = usersDao.findByUsername(key);
  // Disabled users fail like a wrong password (same cost, same message) so usernames
  // cannot be probed.
  const user = found && !found.disabledAt ? found : undefined;
  dummyHash ??= hashPassword("argus-dummy-password");
  const ok = await Bun.password.verify(password, user?.passwordHash || (await dummyHash));
  if (!user || !ok) {
    recordFailure(keys.all, now);
    throw new UnauthorizedError(WRONG_PASSWORD);
  }
  clearKeys(keys.onSuccess);
  usersDao.touchLogin(user.id);
  return user;
}

export async function changePassword(username: string, current: string | undefined, next: string, ip?: string): Promise<void> {
  validatePassword(next, "newPassword");
  // Right after a one-time password sign-in the session already proved it: don't ask again.
  const found = current === undefined ? usersDao.findByUsername(username) : undefined;
  const forced = found?.mustChangePassword === true && !found.disabledAt;
  const user = forced ? found : await verifyCurrent(username, current, ip);
  // A verified current password is the stored one, so a plain compare is enough then.
  if (forced ? await Bun.password.verify(next, user.passwordHash) : next === current) {
    throw new ValidationError("Choose a different password", { newPassword: "Must differ from your current password" });
  }
  // Also clears a one-time password flag: from now on this is their own password.
  usersDao.setPassword(user.id, await hashPassword(next), false);
  // Sign out every other session; the route re-issues the caller's own cookie.
  usersDao.revokeSessions(user.id);
}

async function verifyCurrent(username: string, current: string | undefined, ip?: string): Promise<User> {
  if (!current) throw new ValidationError("Enter your current password", { currentPassword: "Enter your current password" });
  try {
    return await verifyLogin(username, current, { ip });
  } catch (err) {
    // Keep other messages (too many attempts) as they are.
    if (err instanceof UnauthorizedError && err.message === WRONG_PASSWORD) throw new UnauthorizedError("Your current password is incorrect");
    throw err;
  }
}

/**
 * Host-side recovery: set (or create) an account's password. Recovery must always get
 * someone back in, so an existing local account is also re-enabled and made admin.
 * `oneTime`: the password was printed for someone else to type once, so the first
 * sign-in asks only for a new password (like the first admin's generated one).
 */
export async function resetPassword(
  username: string,
  password: string,
  opts: { oneTime?: boolean } = {},
): Promise<{ created: boolean }> {
  const oneTime = opts.oneTime ?? false;
  const u = validateUsername(username);
  validatePassword(password);
  const hash = await hashPassword(password);
  const existing = usersDao.findByUsername(u);
  if (existing) {
    usersDao.setPassword(existing.id, hash, oneTime);
    usersDao.update(existing.id, { role: "admin", disabledAt: null });
    usersDao.revokeSessions(existing.id);
    clearFailures(u);
    return { created: false };
  }
  usersDao.create(u, hash, { role: "admin", mustChangePassword: oneTime });
  return { created: true };
}

/** Forget failed attempts for a username (after an admin resets its password). */
export function clearFailures(username: string): void {
  const u = normalizeUsername(username);
  for (const k of [...state.failures.keys()]) {
    if (k === `user|${u}` || (k.startsWith("pair|") && k.endsWith(`|${u}`))) state.failures.delete(k);
  }
}

/** Tests only. */
export function resetAuthState(): void {
  state.failures.clear();
}
