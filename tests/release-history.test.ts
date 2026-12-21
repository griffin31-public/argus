import { expect, test } from "bun:test";
import { STABLE_TAG_RE } from "../src/services/update/releases";

test("the published upgrade manifest only targets this stable release", async () => {
  const { version } = await Bun.file("package.json").json();
  const routes = await Bun.file("release/upgrade-paths.json").json();
  expect(Array.isArray(routes)).toBe(true);
  for (const route of routes) {
    expect(Object.keys(route).sort()).toEqual(["from", "layout", "to"]);
    expect(route.from).toMatch(STABLE_TAG_RE);
    expect(route.to).toMatch(STABLE_TAG_RE);
    expect(route.to).toBe(`v${version}`);
    expect(route.layout).toBe("stock-bind-v2");
  }
});

const history = [
  ["v0.5.0", "b83497dfcda633e49e8ed2a753ceb5c9b754a2f6", 21],
  ["v0.6.0", "5e0b20d239e2dc5872e3a7b8187c6ba666c396cd", 31],
  ["v0.6.1", "008fda93f1824302ca634a121969bc582d039935", 32],
  ["v0.6.3", "bd2b449c43b6bc31df9c933b50f6df952cf41f6b", 32],
  ["v0.7.0", "dcbedaa8ce994b18449929b83f4b6b7436cbaa27", 40],
  ["v0.7.1", "432d90cf87a20354953a14ed9b7ea335f5da8935", 40],
  ["v0.8.0", "cf3135751dd8f54ab379d52ff8c2641bd862a58f", 41],
  ["v0.8.1", "dc0331ee56611167f59f3f264a71604864768c88", 41],
  ["v0.9.0", "4855c90cbbfa3069c6bf7da47f6ee79c1ea3f679", 44],
] as const;
function git(...a: string[]) {
  const p = Bun.spawnSync(["git", ...a]);
  expect(p.exitCode).toBe(0);
  return p.stdout.toString().trim();
}
for (const [tag, sha, count] of history)
  test(`archive identity ${tag}`, () => {
    expect(git("rev-parse", `refs/tags/${tag}^{commit}`)).toBe(sha);
    expect(JSON.parse(git("show", `${sha}:package.json`)).version).toBe(tag.slice(1));
    expect(
      git("ls-tree", "-r", "--name-only", sha, "--", "drizzle")
        .split("\n")
        .filter((p) => /^drizzle\/\d+_.+\.sql$/.test(p)),
    ).toHaveLength(count);
  });

test("bridge requires canonical target metadata and exact stock pair", async () => {
  expect(await Bun.file("src/services/update/compatibility.ts").exists()).toBe(true);
  const { eligible, managed } = await import("../src/services/update/compatibility");
  const route = { from: "v1.0.0", to: "v1.2.0", layout: "stock-bind-v2" } as const;
  expect(managed(route.from, route.to)).toBe(false);
  expect(managed(route.from, route.to, [route])).toBe(true);
  expect(managed("v1.0.1", route.to, [route])).toBe(false);
  for (const value of [[], [null], {}, [{ ...route, layout: "volume" }], [route, {}]]) {
    expect(await eligible(async () => Response.json(value), "a".repeat(40), route.from, route.to)).toBe(false);
  }
  for (const resp of [new Response(null, { status: 404 }), new Response("{")])
    expect(await eligible(async () => resp, "a".repeat(40), route.from, route.to)).toBe(false);
  const paths: string[] = [];
  expect(
    await eligible(
      async (path) => {
        paths.push(path);
        return Response.json([route]);
      },
      "a".repeat(40),
      route.from,
      route.to,
    ),
  ).toBe(true);
  expect(paths).toEqual([`contents/release/upgrade-paths.json?ref=${"a".repeat(40)}`]);
});

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
for (const [tag, sha, count] of history)
  test(`migrate from ${tag}`, () => {
    const root = mkdtempSync(join(tmpdir(), "argus-history-")),
      file = join(root, "argus.db");
    const archive = Bun.spawnSync(["git", "archive", sha, "drizzle"]);
    expect(archive.exitCode).toBe(0);
    expect(Bun.spawnSync(["tar", "-x", "-C", root], { stdin: archive.stdout }).exitCode).toBe(0);
    const backups = join(root, "backups");
    mkdirSync(backups, { mode: 0o700 });
    const env = {
      PATH: process.env.PATH ?? "",
      HOME: root,
      ARGUS_DB_PATH: file,
      ARGUS_BACKUP_DIR: backups,
      ARGUS_UPDATE_CHECK: "off",
      ARGUS_MASTER_KEY: "9c".repeat(32),
    };
    function migrate(folder: string) {
      const p = Bun.spawnSync(
        [
          process.execPath,
          "--no-env-file",
          "-e",
          'import {runMigrations} from "./src/db/migrate"; runMigrations(process.env.FOLDER);',
        ],
        { env: { ...env, FOLDER: folder } },
      );
      expect(p.exitCode).toBe(0);
      const db = new Database(file, { readonly: true });
      try {
        expect(db.query("PRAGMA integrity_check").values()).toEqual([["ok"]]);
        expect(db.query("PRAGMA foreign_key_check").values()).toEqual([]);
        return db.query("SELECT hash,created_at FROM __drizzle_migrations ORDER BY created_at").values();
      } finally {
        db.close();
      }
    }
    expect(migrate(join(root, "drizzle"))).toHaveLength(count);
    if (tag === "v0.6.1") {
      const raw = new Database(file);
      raw.exec(`INSERT INTO users(id,username,password_hash,role,auth_source) VALUES
     ('local-test','local-test','not-a-login','admin','local'),
     ('op-test','op-test','not-a-login','operator','local'),
     ('entra-test','entra-test','not-a-login','admin','entra');
     INSERT INTO api_tokens(id,name,prefix,token_hash,role) VALUES ('fixture','fixture','fixture','non-credential','operator')`);
      raw.close();
      const bad = join(root, "not-a-dir");
      writeFileSync(bad, "invalid");
      const blocked = Bun.spawnSync([process.execPath, "--no-env-file", "src/db/migrate.ts"], {
        env: { ...env, ARGUS_BACKUP_DIR: bad },
      });
      expect(blocked.exitCode).not.toBe(0);
      const before = new Database(file, { readonly: true });
      expect(before.query("SELECT count(*) FROM __drizzle_migrations").values()).toEqual([[count]]);
      before.close();
    }
    for (let i = 0; i < 2; i++) {
      const upgraded = Bun.spawnSync([process.execPath, "--no-env-file", "src/db/migrate.ts"], { env });
      expect(upgraded.exitCode, upgraded.stderr.toString()).toBe(0);
    }
    const after = new Database(file, { readonly: true });
    if (tag === "v0.6.1") {
      expect(
        after
          .query(
            "SELECT id,role,disabled_at IS NOT NULL,sessions_revoked_at IS NOT NULL FROM users WHERE id LIKE '%-test' ORDER BY id",
          )
          .values(),
      ).toEqual([
        ["entra-test", "admin", 1, 1],
        ["local-test", "admin", 0, 0],
        ["op-test", "viewer", 0, 0],
      ]);
      expect(after.query("SELECT role FROM api_tokens WHERE id='fixture'").values()).toEqual([["viewer"]]);
    }
    after.close();
    expect(readdirSync(backups).filter((name) => name.endsWith(".db"))).toHaveLength(
      count < journal.entries.length ? 1 : 0,
    );
    const next = migrate(join(process.cwd(), "drizzle"));
    expect(next.length).toBe(journal.entries.length);
    expect(migrate(join(process.cwd(), "drizzle"))).toEqual(next);
  }, 30000);
