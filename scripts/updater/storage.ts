import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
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
  const suffixes = ["", "-wal", "-shm", "-journal"].filter((s) => existsSync(file + s));
  for (const s of suffixes) {
    const stat = lstatSync(file + s);
    if (!stat.isFile() || stat.nlink !== 1) throw Error("Unexpected database sidecar");
  }
  // A crash leaves the hold in place and this swap record for manual recovery.
  writeFileSync(join(failed, "swap.json"), JSON.stringify({ file, suffixes, sha: receipt.sha }), {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  for (const s of suffixes) renameSync(file + s, prior + s);
  renameSync(stage, file);
  verifyCopy({ ...receipt, path: file }, keyFile);
  return prior;
}
