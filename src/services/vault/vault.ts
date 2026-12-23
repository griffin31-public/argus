import { eq, like, not } from "drizzle-orm";
import { getDb } from "@/db/client";
import { vault } from "@/db/schema";
import { VaultError } from "@/lib/errors";
import { encrypt, decrypt, type Encrypted } from "./crypto";

/**
 * Marks a value that is encrypted together with its key name, so it opens only in
 * its own row. Rows from v0.9.2 and older have no mark (":" is not a base64
 * character) and are read the old way until `bindLegacy()` rewrites them. A marked
 * value that doesn't open is never tried the old way. The updater has its own copy
 * of this format in scripts/updater/check-db.ts.
 */
const BOUND = "v2:";
const context = (key: string) => `argus:vault:v2:${key}`;

function seal(key: string, plaintext: string): Encrypted {
  const enc = encrypt(plaintext, context(key));
  return { ...enc, value: BOUND + enc.value };
}

function open(row: Encrypted & { key: string }): string {
  const { key, value, iv, tag } = row;
  if (value.startsWith(BOUND)) return decrypt({ value: value.slice(BOUND.length), iv, tag }, context(key));
  return decrypt({ value, iv, tag });
}

/** Credential keys Argus knows about. Free-form keys are also allowed. */
export const VAULT_KEYS = ["tenantId", "clientId", "clientSecret", "mailbox"] as const;
export type VaultKey = (typeof VAULT_KEYS)[number] | (string & {});

/**
 * Secret vault keys whose values must never be decrypted or partially revealed
 * in listings: any app's clientSecret / clientPrivateKey (reporting or dedicated
 * `<prefix>_*`), AI provider API keys (`ai_key_*`), and remote backup credentials (`backup_*`).
 */
const isSecretKey = (key: string) =>
  /(^|_)(clientSecret|clientPrivateKey)$/u.test(key) ||
  key.startsWith("ai_key_") ||
  key.startsWith("backup_");

export interface MaskedEntry {
  key: string;
  masked: string;
  hasValue: boolean;
  updatedAt: string;
}

function mask(row: Encrypted & { key: string }): string {
  // An unbound value could be a secret moved here from another row: show nothing of it.
  if (isSecretKey(row.key) || !row.value.startsWith(BOUND)) return "••••••••";
  const plaintext = open(row);
  if (plaintext.length <= 6) return "••••";
  return `${plaintext.slice(0, 3)}••••${plaintext.slice(-3)}`;
}

export const vaultService = {
  /** Upsert an encrypted credential. */
  set(key: VaultKey, value: string): void {
    const enc = seal(key, value);
    getDb()
      .insert(vault)
      .values({
        id: crypto.randomUUID(),
        key,
        value: enc.value,
        iv: enc.iv,
        tag: enc.tag,
        updatedAt: new Date().toISOString(),
      })
      .onConflictDoUpdate({
        target: vault.key,
        set: { value: enc.value, iv: enc.iv, tag: enc.tag, updatedAt: new Date().toISOString() },
      })
      .run();
  },

  /** Decrypt and return a credential, or undefined if not set. */
  get(key: VaultKey): string | undefined {
    const row = getDb().select().from(vault).where(eq(vault.key, key)).get();
    if (!row) return undefined;
    return open(row);
  },

  /**
   * Rewrite the rows of older versions so each value is bound to its key name.
   * All or nothing: one row that can't be read leaves every row as it was.
   * Older versions can't read the result, and their updater checks the vault right
   * after it starts a new version, so never call this at start-up or in a migration:
   * only right after a successful backup (see maintenance.ts). Returns the row count.
   */
  bindLegacy(): number {
    return getDb().transaction(
      (tx) => {
        const rows = tx.select().from(vault).where(not(like(vault.value, `${BOUND}%`))).all();
        for (const row of rows) {
          let bound: Encrypted;
          try {
            bound = seal(row.key, open(row));
          } catch (err) {
            throw new VaultError(`The saved credential "${row.key}" can't be read. Save it again`, { cause: err });
          }
          tx.update(vault).set(bound).where(eq(vault.id, row.id)).run();
        }
        return rows.length;
      },
      { behavior: "immediate" },
    );
  },

  has(key: VaultKey): boolean {
    return Boolean(getDb().select({ k: vault.key }).from(vault).where(eq(vault.key, key)).get());
  },

  remove(key: VaultKey): void {
    getDb().delete(vault).where(eq(vault.key, key)).run();
  },

  /** List all stored keys with masked values — safe for API responses. */
  list(): MaskedEntry[] {
    return getDb()
      .select()
      .from(vault)
      .all()
      .map((row) => ({
        key: row.key,
        masked: mask(row),
        hasValue: true,
        updatedAt: row.updatedAt,
      }));
  },

  /** Authentication mode currently configured in the vault. */
  authMode(): "certificate" | "secret" | "none" {
    if (this.has("clientPrivateKey") && this.has("certThumbprintX5t")) return "certificate";
    if (this.has("clientSecret")) return "secret";
    return "none";
  },

  /** True when tenant/client/mailbox plus either a certificate or client secret are stored. */
  isConfigured(): boolean {
    return (
      this.has("tenantId") &&
      this.has("clientId") &&
      this.has("mailbox") &&
      this.authMode() !== "none"
    );
  },

  /** Authentication mode of a dedicated Entra app (`auto_`, `agent_`, `drift_` vault prefix). */
  appAuthMode(prefix: string): "certificate" | "secret" | "none" {
    if (this.has(`${prefix}clientPrivateKey`) && this.has(`${prefix}certThumbprintX5t`)) return "certificate";
    if (this.has(`${prefix}clientSecret`)) return "secret";
    return "none";
  },

  /** True when a dedicated Entra app's credentials are stored (tenant falls back to the reporting tenant). */
  isAppConfigured(prefix: string): boolean {
    return (
      (this.has(`${prefix}tenantId`) || this.has("tenantId")) &&
      this.has(`${prefix}clientId`) &&
      this.appAuthMode(prefix) !== "none"
    );
  },

  /** Authentication mode for the dedicated Microsoft 365 Automation integration. */
  automationAuthMode(): "certificate" | "secret" | "none" {
    return this.appAuthMode("auto_");
  },

  /** True when dedicated Automation Entra app credentials are stored in the vault. */
  isAutomationConfigured(): boolean {
    return this.isAppConfigured("auto_");
  },
};
