import { desc, eq } from "drizzle-orm";
import { getDb } from "../client";
import { mailSends, type MailSend, type NewMailSend } from "../schema";

export interface BounceInfo {
  recipient: string;
  code: string;
  diagnostic: string;
}

/** Proof of each Graph sendMail call, and its bounce if one comes back. */
export const mailSendsDao = {
  record(entry: Omit<NewMailSend, "id" | "createdAt" | "status"> & { id?: string }): MailSend {
    return getDb()
      .insert(mailSends)
      .values({ ...entry, id: entry.id ?? crypto.randomUUID(), createdAt: new Date().toISOString() })
      .returning()
      .get();
  },

  findById(id: string): MailSend | undefined {
    return getDb().select().from(mailSends).where(eq(mailSends.id, id)).get();
  },

  listForExecution(executionId: string): MailSend[] {
    return getDb().select().from(mailSends).where(eq(mailSends.executionId, executionId)).orderBy(desc(mailSends.createdAt)).all();
  },

  /** Newest-first, capped. */
  recent(limit = 20): MailSend[] {
    return getDb().select().from(mailSends).orderBy(desc(mailSends.createdAt)).limit(limit).all();
  },

  /** First bounce wins: a later NDR for the same send does not overwrite it. Returns whether it changed. */
  markBounced(id: string, bounce: BounceInfo, at = new Date().toISOString()): boolean {
    const row = this.findById(id);
    if (!row || row.status === "bounced") return false;
    getDb()
      .update(mailSends)
      .set({ status: "bounced", bouncedAt: at, bounceRecipient: bounce.recipient, bounceCode: bounce.code, bounceDiagnostic: bounce.diagnostic })
      .where(eq(mailSends.id, id))
      .run();
    return true;
  },
};
