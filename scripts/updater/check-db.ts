/** Offline host checks: no application configuration, migrations, or automatic DB creation. */
import { Database } from "bun:sqlite";
import { createDecipheriv, createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Refused } from "./host";

export function regular(file: string) {
  const stat = lstatSync(file);
  if (!stat.isFile() || !stat.size || stat.nlink !== 1 || realpathSync(file) !== resolve(file))
    throw Error("Unsafe file");
}

/** Throws unless `key` opens a value that Argus encrypted (the format of src/services/vault/crypto.ts). */
function mustOpen(key: Buffer, sealed: { value: string; iv: string; tag: string }, context?: string) {
  const iv = Buffer.from(sealed.iv, "base64"),
    tag = Buffer.from(sealed.tag, "base64");
  if (iv.length !== 12 || tag.length !== 16) throw Error("Invalid encrypted value");
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  if (context) decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.update(Buffer.from(sealed.value, "base64"));
  decipher.final();
}

/**
 * With an empty vault, such as before Microsoft 365 is connected, the key must open everything else
 * Argus encrypts with it: webhook secrets (src/db/dao/webhooks.ts) and the private key of the HTTPS
 * certificate it makes on its first start (src/services/tls/certificate.ts).
 */
function proveWithoutVault(db: Database, dataDir: string, key: Buffer) {
  const secrets = db.query("SELECT secret FROM webhooks WHERE secret LIKE 'enc:v1:%'").all() as { secret: string }[];
  for (const { secret } of secrets) {
    const [iv = "", tag = "", value = ""] = secret.slice("enc:v1:".length).split(":");
    mustOpen(key, { iv, tag, value });
  }
  const tls = join(dataDir, "tls", "key.enc.json");
  if (lstatSync(tls, { throwIfNoEntry: false })) {
    regular(tls);
    mustOpen(key, JSON.parse(readFileSync(tls, "utf8")).key);
  } else if (!secrets.length) {
    throw new Refused(
      "Argus has nothing saved yet to check the master key with. Connect Microsoft 365 in Settings → Integrations, then try again.",
    );
  }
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
    if (!vault.length && !expectedKey) proveWithoutVault(db, dirname(file), key);
    for (const row of vault) {
      // Same format as src/services/vault/vault.ts: "v2:" values are bound to their key name.
      const bound = row.value.startsWith("v2:");
      mustOpen(key, { ...row, value: bound ? row.value.slice(3) : row.value }, bound ? `argus:vault:v2:${row.key}` : undefined);
    }
    return { fingerprint, ledger, vaultRows: vault.length };
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  try {
    inspectDb(process.argv[2], process.argv[3]);
  } catch (e) {
    console.error(e instanceof Refused ? e.message : "Database, pending work or vault verification failed.");
    process.exitCode = 2;
  }
}
