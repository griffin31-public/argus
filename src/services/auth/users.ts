import { randomInt } from "node:crypto";
import { usersDao, isEmailAddress, type UserSummary } from "@/db/dao/users";
import { auditDao } from "@/db/dao/audit";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { ROLE_LABEL, type Role } from "@/lib/auth/roles";
import { hashPassword, validateUsername, clearFailures } from "./accounts";

/**
 * Admin user management (the Users page). Every change is written to the audit log
 * with the acting user, so it shows in Activity → Logs & events.
 *
 * No email is involved: an admin adds a user (or resets their password) and Argus shows
 * a one-time password once, for the admin to pass on. At their first sign-in the user
 * must choose their own before anything else works. An admin who forgot their own
 * password uses `bun run auth:reset-password` on the host.
 *
 * Guards: the last active admin can never be removed, disabled or demoted, and an
 * admin cannot remove themselves.
 */

function record(action: string, actor: string, username: string, extra: Record<string, unknown> = {}) {
  auditDao.record({ action, outcome: "success", detail: { username, actor, ...extra } });
}

function mustFind(id: string) {
  const u = usersDao.findById(id);
  if (!u) throw new NotFoundError("User not found");
  return u;
}

function summary<T extends { passwordHash: string }>(u: T): Omit<T, "passwordHash"> {
  const { passwordHash: _omit, ...rest } = u;
  return rest;
}

function isLastActiveAdmin(u: { role: Role; disabledAt: string | null }): boolean {
  return u.role === "admin" && !u.disabledAt && usersDao.countActiveAdmins() <= 1;
}

const LAST_ADMIN = "Argus needs at least one active admin. Make someone else an admin first.";

/** 14 characters from an unambiguous alphabet (~80 bits), generated on the server only. */
export function oneTimePassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 14 }, () => alphabet[randomInt(alphabet.length)]).join("");
}

function normalizeEmail(raw: string | null | undefined): string | null {
  const value = raw?.trim().toLowerCase() || null;
  if (value && !isEmailAddress(value)) throw new ValidationError("Invalid email", { email: "Enter a valid email address" });
  return value;
}

export function listUsers(): UserSummary[] {
  return usersDao.list();
}

/**
 * Add a password account. Returns its one-time password, shown to the admin once and
 * never stored in plain text.
 */
export async function createUser(
  input: { username: string; role: Role; displayName?: string | null; email?: string | null },
  actor: string,
): Promise<{ user: UserSummary; password: string }> {
  const username = validateUsername(input.username);
  if (usersDao.findByUsername(username)) throw new ConflictError(`A user named "${username}" already exists`);
  const email = normalizeEmail(input.email);
  const password = oneTimePassword();
  const created = usersDao.create(username, await hashPassword(password), {
    role: input.role,
    displayName: input.displayName?.trim() || null,
    email,
    mustChangePassword: true,
  });
  record("user.create", actor, created.username, { role: ROLE_LABEL[input.role] });
  return { user: summary(created), password };
}

export function updateUser(
  id: string,
  patch: { role?: Role; disabled?: boolean; displayName?: string | null; email?: string | null },
  actor: string,
): UserSummary {
  const user = mustFind(id);
  if (patch.role !== undefined && patch.role !== user.role) {
    if (patch.role !== "admin" && isLastActiveAdmin(user)) throw new ValidationError(LAST_ADMIN);
  }
  if (patch.disabled === true && !user.disabledAt) {
    if (user.username === actor) throw new ValidationError("You can't disable your own account.");
    if (isLastActiveAdmin(user)) throw new ValidationError(LAST_ADMIN);
  }
  const email = patch.email === undefined ? undefined : normalizeEmail(patch.email);
  const displayName = patch.displayName === undefined ? undefined : patch.displayName?.trim() || null;

  // Disabling signs the user out everywhere, so re-enabling never revives old sessions.
  if (patch.disabled === true && !user.disabledAt) usersDao.revokeSessions(id);
  const next = usersDao.update(id, {
    ...(patch.role !== undefined ? { role: patch.role } : {}),
    ...(patch.disabled !== undefined ? { disabledAt: patch.disabled ? new Date().toISOString() : null } : {}),
    ...(email !== undefined ? { email } : {}),
    ...(displayName !== undefined ? { displayName } : {}),
  })!;
  if (patch.role !== undefined && patch.role !== user.role) {
    record("user.role_change", actor, user.username, { from: ROLE_LABEL[user.role], to: ROLE_LABEL[patch.role] });
  }
  if (patch.disabled !== undefined && Boolean(user.disabledAt) !== patch.disabled) {
    record(patch.disabled ? "user.disable" : "user.enable", actor, user.username);
  }
  if (email !== undefined && email !== user.email) {
    record("user.email_change", actor, user.username, { from: user.email, to: email });
  }
  return summary(next);
}

/**
 * Replace a user's password with a new one-time password and sign them out everywhere.
 * Returns the password, shown to the admin once.
 */
export async function resetUserPassword(id: string, actor: string): Promise<{ password: string }> {
  const user = mustFind(id);
  const password = oneTimePassword();
  usersDao.setPassword(id, await hashPassword(password), true);
  usersDao.revokeSessions(id);
  clearFailures(user.username);
  record("user.password_reset", actor, user.username);
  return { password };
}

/**
 * Sign a user out of every browser and device; each session ends on its next request.
 * Admins can do this to themselves too.
 */
export function signOutEverywhere(id: string, actor: string): UserSummary {
  const user = mustFind(id);
  const at = new Date().toISOString();
  usersDao.revokeSessions(id, at);
  record("user.sessions_revoked", actor, user.username);
  return summary({ ...user, sessionsRevokedAt: at });
}

export function deleteUser(id: string, actor: string): void {
  const user = mustFind(id);
  if (user.username === actor) throw new ValidationError("You can't remove your own account.");
  if (isLastActiveAdmin(user)) throw new ValidationError(LAST_ADMIN);
  usersDao.delete(id);
  record("user.delete", actor, user.username);
}
