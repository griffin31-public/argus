import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { inspectDb, regular } from "./check-db";

export type Receipt = ReturnType<typeof inspectDb> & { path: string; sha: string };
function digest(path: string) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/** The caller has stopped every writer. VACUUM includes committed WAL frames. */
export function snapshot(file: string, keyFile: string, dir: string, expectedKey?: string): Receipt {
  const before = inspectDb(file, keyFile, expectedKey);
  if (realpathSync(dirname(dir)) !== resolve(dirname(dir))) throw Error("Unsafe recovery directory");
  mkdirSync(dir, { mode: 0o700 });
  const path = join(dir, "argus.db");
  const db = new Database(file, { readonly: true, create: false });
  try {
    db.run("VACUUM INTO ?", [path]);
  } finally {
    db.close();
  }
  chmodSync(path, 0o600);
  const after = inspectDb(path, keyFile, before.fingerprint);
  if (JSON.stringify(before) !== JSON.stringify(after)) throw Error("Invalid snapshot");
  const receipt = { ...after, path, sha: digest(path) };
  writeFileSync(join(dir, "receipt.json"), JSON.stringify(receipt), { mode: 0o600, flag: "wx", flush: true });
  return receipt;
}

export function verifyCopy(receipt: Receipt, keyFile: string) {
  regular(receipt.path);
  if (digest(receipt.path) !== receipt.sha) throw Error("Snapshot changed");
  const facts = inspectDb(receipt.path, keyFile, receipt.fingerprint);
  if (JSON.stringify(facts.ledger) !== JSON.stringify(receipt.ledger) || facts.vaultRows !== receipt.vaultRows)
    throw Error("Snapshot mismatch");
}

function syncPath(path: string) {
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

const sidecars = ["-wal", "-shm", "-journal"];
function hasSidecar(file: string) {
  return sidecars.some((suffix) => lstatSync(file + suffix, { throwIfNoEntry: false }));
}

/** Only after verified stop. Stage and retain the interrupted set on the DB filesystem. */
export function restore(file: string, keyFile: string, receipt: Receipt) {
  verifyCopy(receipt, keyFile);
  const root = dirname(file);
  if (realpathSync(root) !== resolve(root)) throw Error("Unsafe restore root");
  const failed = mkdtempSync(join(root, ".recovery-"));
  const stage = join(failed, "staged.db");
  copyFileSync(receipt.path, stage, constants.COPYFILE_EXCL);
  chmodSync(stage, 0o600);
  verifyCopy({ ...receipt, path: stage }, keyFile);
  const prior = join(failed, "argus.db");
  const suffixes = ["", ...sidecars].filter((s) => {
    const stat = lstatSync(file + s, { throwIfNoEntry: false });
    if (!stat) return false;
    if (!stat.isFile() || stat.nlink !== 1) throw Error("Unexpected database sidecar");
    return true;
  });
  if (!suffixes.includes("") && suffixes.length) throw Error("Orphan database sidecar");
  // Preserve the failed set byte-for-byte before SQLite can checkpoint or recover it.
  syncPath(stage);
  for (const s of suffixes) {
    copyFileSync(file + s, prior + s, constants.COPYFILE_EXCL);
    chmodSync(prior + s, 0o600);
    syncPath(prior + s);
  }
  writeFileSync(join(failed, "swap.json"), JSON.stringify({ file, suffixes, sha: receipt.sha }), {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  syncPath(failed);
  syncPath(root);

  // Moving the WAL away first would lose committed rows if interrupted. Let SQLite
  // recover any hot journal and fold committed frames into the still-live old DB.
  if (hasSidecar(file)) {
    const db = new Database(file, { readwrite: true, create: false });
    try {
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=0; PRAGMA synchronous=FULL");
      const checkpoint = db.query("PRAGMA wal_checkpoint(TRUNCATE)").values()[0];
      if (checkpoint?.[0] !== 0) throw Error("Database checkpoint busy");
    } finally {
      db.close();
    }
    syncPath(file);
    syncPath(root);
  }
  if (hasSidecar(file) || hasSidecar(stage)) throw Error("Unresolved database sidecar");
  // One same-filesystem replacement: the live name is never moved out of the way.
  renameSync(stage, file);
  syncPath(root);
  syncPath(failed);
  verifyCopy({ ...receipt, path: file }, keyFile);
  return prior;
}
