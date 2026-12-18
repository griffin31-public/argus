import { and, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { getDb } from "../client";
import { isEmailAddress } from "../../lib/email";
import { alertsDao } from "./alerts";
import { users, type User, type UserRole } from "../schema";

export { isEmailAddress };

const nowIso = () => new Date().toISOString();

/** Usernames are stored lowercased so sign-in is case-insensitive. */
export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Safe-to-show user fields (never the password hash). */
export type UserSummary = Omit<User, "passwordHash">;

export interface NewUserOptions {
  role?: UserRole;
  displayName?: string | null;
  email?: string | null;
  mustChangePassword?: boolean;
}

const summaryColumns = {
  id: users.id,
  username: users.username,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
  lastLoginAt: users.lastLoginAt,
  role: users.role,
  disabledAt: users.disabledAt,
  displayName: users.displayName,
  email: users.email,
  mustChangePassword: users.mustChangePassword,
  sessionsRevokedAt: users.sessionsRevokedAt,
};

export const usersDao = {
  count(): number {
    return getDb().select({ n: sql<number>`count(*)` }).from(users).get()?.n ?? 0;
  },

  /** Enabled admins: the last one must never be removed, disabled or demoted. */
  countActiveAdmins(): number {
    return (
      getDb()
        .select({ n: sql<number>`count(*)` })
        .from(users)
        .where(and(eq(users.role, "admin"), isNull(users.disabledAt)))
        .get()?.n ?? 0
    );
  },

  /** Has any account ever signed in? (The sign-in page's first-run hint.) */
  anyoneSignedIn(): boolean {
    return Boolean(getDb().select({ id: users.id }).from(users).where(isNotNull(users.lastLoginAt)).limit(1).get());
  },

  findByUsername(username: string): User | undefined {
    return getDb().select().from(users).where(eq(users.username, normalizeUsername(username))).get();
  },

  findById(id: string): User | undefined {
    return getDb().select().from(users).where(eq(users.id, id)).get();
  },

  create(username: string, passwordHash: string, opts: NewUserOptions = {}): User {
    const name = normalizeUsername(username);
    const email = opts.email ?? null;
    return getDb()
      .insert(users)
      .values({
        id: crypto.randomUUID(),
        username: name,
        passwordHash,
        role: opts.role ?? "admin",
        displayName: opts.displayName ?? null,
        email,
        mustChangePassword: opts.mustChangePassword ?? false,
      })
      .returning()
      .get();
  },

  update(
    id: string,
    patch: Partial<Pick<User, "role" | "disabledAt" | "displayName" | "email" | "username" | "mustChangePassword">>,
  ): User | undefined {
    return getDb()
      .update(users)
      .set({ ...patch, updatedAt: nowIso() })
      .where(eq(users.id, id))
      .returning()
      .get();
  },

  /** Store a password hash; `mustChange` marks it as a one-time password. */
  setPassword(id: string, passwordHash: string, mustChange = false): User | undefined {
    return getDb().update(users).set({ passwordHash, mustChangePassword: mustChange, updatedAt: nowIso() }).where(eq(users.id, id)).returning().get();
  },

  /** End every session issued before `at` (default: now) for this user. */
  revokeSessions(id: string, at: string = nowIso()): void {
    getDb().update(users).set({ sessionsRevokedAt: at }).where(eq(users.id, id)).run();
  },

  touchLogin(id: string): void {
    getDb().update(users).set({ lastLoginAt: nowIso() }).where(eq(users.id, id)).run();
  },

  delete(id: string): void {
    getDb().delete(users).where(eq(users.id, id)).run();
    alertsDao.forgetUser(id);
  },

  list(): UserSummary[] {
    return getDb().select(summaryColumns).from(users).orderBy(users.username).all();
  },

  /** One page of accounts by username, after the username `after` (usernames are unique). */
  page(limit: number, after: string | null): UserSummary[] {
    return getDb()
      .select(summaryColumns)
      .from(users)
      .where(after ? gt(users.username, after) : undefined)
      .orderBy(users.username)
      .limit(limit)
      .all();
  },

  /** Email of each enabled user with an address, optionally limited to `ids`. */
  activeEmails(ids?: readonly string[]): Map<string, string> {
    if (ids && ids.length === 0) return new Map();
    const filter = ids
      ? and(inArray(users.id, [...ids]), isNotNull(users.email), isNull(users.disabledAt))
      : and(isNotNull(users.email), isNull(users.disabledAt));
    const rows = getDb().select({ id: users.id, email: users.email }).from(users).where(filter).all();
    return new Map(rows.flatMap((u) => (u.email ? [[u.id, u.email] as [string, string]] : [])));
  },
};
