/** Offline host checks: no application configuration, migrations, or automatic DB creation. */
import { Database } from "bun:sqlite";
import { createDecipheriv, createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";

export function regular(file: string) {
  const stat = lstatSync(file);
  if (!stat.isFile() || !stat.size || stat.nlink !== 1 || realpathSync(file) !== resolve(file))
    throw Error("Unsafe file");
}

export function inspectDb(file: string, keyFile: string, expectedKey?: string) {
  regular(file);
  regular(keyFile);
  const hex = readFileSync(keyFile, "utf8").trim();
  if (!/^[0-9a-f]{64}$/iu.test(hex)) throw Error("Invalid key");
  const key = Buffer.from(hex, "hex");
  const fingerprint = createHash("sha256").update(key).digest("hex");
  if (expectedKey && fingerprint !== expectedKey) throw Error("Changed key");
  const db = new Database(file, { readonly: true, create: false });
  try {
    db.exec("PRAGMA trusted_schema=OFF");
    if (db.query("PRAGMA integrity_check").values()[0]?.[0] !== "ok" || db.query("PRAGMA foreign_key_check").get()) {
      throw Error("Integrity check failed");
    }
    const ledger = db.query("SELECT created_at,hash FROM __drizzle_migrations ORDER BY created_at").values();
    if (!ledger.length) throw Error("Migration ledger missing");
    for (const table of ["executions", "automation_runs", "agent_runs", "run_queue"]) {
      const match = table === "executions" || table === "automation_runs" ? "ended_at IS NULL" : "status='running'";
      if (db.query(`SELECT 1 FROM ${table} WHERE ${match} LIMIT 1`).get()) throw Error("Work in progress");
    }
    const vault = db.query("SELECT key,value,iv,tag FROM vault").all() as { key: string; value: string; iv: string; tag: string }[];
    if (!vault.length && !expectedKey) throw Error("No independent key proof");
    for (const row of vault) {
      const iv = Buffer.from(row.iv, "base64"),
        tag = Buffer.from(row.tag, "base64");
      if (iv.length !== 12 || tag.length !== 16) throw Error("Invalid vault entry");
      const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
      decipher.setAuthTag(tag);
      // Same format as src/services/vault/vault.ts: "v2:" values are bound to their key name.
      const bound = row.value.startsWith("v2:");
      if (bound) decipher.setAAD(Buffer.from(`argus:vault:v2:${row.key}`, "utf8"));
      decipher.update(Buffer.from(bound ? row.value.slice(3) : row.value, "base64"));
      decipher.final();
    }
    return { fingerprint, ledger, vaultRows: vault.length };
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  try {
    inspectDb(process.argv[2], process.argv[3]);
  } catch {
    console.error("Database, pending work or vault verification failed.");
    process.exitCode = 2;
  }
}
