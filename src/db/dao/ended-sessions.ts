import { eq, lt } from "drizzle-orm";
import { getDb } from "../client";
import { endedSessions } from "../schema";
import { SESSION_TTL_MS } from "@/lib/auth/access";

const idOf = (username: string, issuedAt: number) => `${username}|${issuedAt}`;

/** Sessions ended by signing out. Rows go once the cookie would have expired anyway. */
export const endedSessionsDao = {
  end(username: string, issuedAt: number): void {
    const db = getDb();
    db.delete(endedSessions).where(lt(endedSessions.expiresAt, new Date().toISOString())).run();
    db.insert(endedSessions)
      .values({ id: idOf(username, issuedAt), expiresAt: new Date(issuedAt + SESSION_TTL_MS).toISOString() })
      .onConflictDoNothing()
      .run();
  },

  isEnded(username: string, issuedAt: number): boolean {
    return Boolean(getDb().select({ id: endedSessions.id }).from(endedSessions).where(eq(endedSessions.id, idOf(username, issuedAt))).get());
  },
};
