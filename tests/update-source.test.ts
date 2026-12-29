/** The host updater against a real Git repository, with GitHub's answers replaced and its API refused. */
import { afterAll, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeUpdate, type ReleaseFile } from "../src/services/update/release-source";

const top = mkdtempSync(join(tmpdir(), "argus-source-"));
const app = join(top, "app");
const upstream = join(top, "remote/griffin31-public/argus.git");
const main = join(process.cwd(), "scripts/updater/main.ts");
afterAll(() => rmSync(top, { recursive: true, force: true }));

const identity = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (cwd: string, ...args: string[]) => {
  const p = Bun.spawnSync(["git", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd, env: { ...process.env, ...identity } });
  if (p.exitCode) throw new Error(p.stderr.toString());
  return p.stdout.toString().trim();
};
const notes = (extra = "") =>
  `# Changelog\n\n## [Unreleased]\n${extra}\n## [1.0.0] — 2026-12-01\n\n### Added\n- First\n`;
const newer = "\n## [1.1.0] — 2026-12-20\n\n### Upgrading\n\n**Upgrading:** Read this.\n\n### Fixed\n- A fix\n";
const route = { from: "v1.0.0", to: "v1.1.0", layout: "stock-bind-v2" };

let from = "";
let to = "";
let file: ReleaseFile;
function release(version: string, changelog: string, paths: unknown) {
  const work = join(top, "work");
  mkdirSync(join(work, "release"), { recursive: true });
  writeFileSync(join(work, "package.json"), JSON.stringify({ version }));
  writeFileSync(join(work, "CHANGELOG.md"), changelog);
  writeFileSync(join(work, "release/upgrade-paths.json"), JSON.stringify(paths));
  if (!existsSync(join(work, ".git"))) git(work, "init", "-q", "-b", "main");
  git(work, "add", "-A");
  git(work, "commit", "-qm", version);
  git(work, "tag", `v${version}`);
  return git(work, "rev-parse", "HEAD");
}
function setUp(paths: unknown = [route]) {
  for (const f of ["work", "app", "remote"]) rmSync(join(top, f), { recursive: true, force: true });
  from = release("1.0.0", notes(), []);
  git(top, "clone", "-q", join(top, "work"), app);
  to = release("1.1.0", notes(newer), paths);
  git(top, "clone", "-q", "--bare", join(top, "work"), upstream);
  for (const d of ["data/update", ".argus-state", "scripts/updater"]) mkdirSync(join(app, d), { recursive: true });
  const report = { eligible: true, cliEligible: true, project: "t", role: "all", version: "v1.0.0", serviceId: "s", workerId: null, runningCommit: from, imageId: "i" };
  writeFileSync(join(app, "scripts/updater/doctor.sh"), `echo '${JSON.stringify(report)}'`);
  file = {
    schema: 1,
    tag: "v1.1.0",
    sha: to,
    date: "2026-12-20T10:00:00Z",
    changelog: notes(newer),
    paths: [route] as ReleaseFile["paths"],
    releases: { "v1.0.0": { sha: from, migrations: 1 }, "v1.1.0": { sha: to, migrations: 1 } },
  };
}
beforeEach(() => setUp());

/** Run the updater. `answer` is what github.com says to the one download; api.github.com always refuses. */
async function update(answer: string, opts: { portal?: boolean; remote?: string; version?: string } = {}) {
  const preload = join(top, "github.ts");
  writeFileSync(
    preload,
    `globalThis.fetch = (async (url) => {
      if (new URL(url).hostname !== "github.com") throw new Error("Unexpected host " + url);
      return ${answer};
    }) as never;`,
  );
  const base = opts.remote ?? `file://${join(top, "remote")}/`;
  const p = Bun.spawn(
    [process.execPath, "--no-env-file", "--preload", preload, main, "update", opts.portal ? "1" : "0", opts.portal ? "0" : "1", opts.version ?? ""],
    {
      cwd: app,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${base}.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/" },
    },
  );
  const err = await new Response(p.stderr).text();
  expect(await p.exited).toBe(2);
  const status = JSON.parse(readFileSync(join(app, "data/update/update-status.json"), "utf8"));
  // Every run leaves its reason in the log the portal offers, without local paths.
  const log = readFileSync(join(app, "data/update/update.log"), "utf8");
  expect(log).toContain(status.message.split(" Nothing was changed.")[0]);
  expect(log).not.toContain(top);
  expect(status.source).toBe(opts.portal ? "portal" : "terminal");
  return { err, status, log, started: readdirSync(join(app, ".argus-state")).filter((f) => /^[a-f0-9]{32}$/.test(f)) };
}
/** What the portal writes when an admin presses Update now. */
function approve() {
  const notesHash = describeUpdate(file, { version: "v1.0.0", commit: from }, "t").notesHash;
  const request = join(app, "data/update/update-request.json");
  writeFileSync(
    request,
    JSON.stringify({ protocol: 2, id: crypto.randomUUID(), by: "t", requestedAt: new Date().toISOString(), from, target: to, version: "v1.1.0", notesHash }),
  );
  chmodSync(request, 0o640);
}
const good = () => `Response.json(${JSON.stringify(file)})`;
const untouched = () => {
  expect(git(app, "rev-parse", "HEAD")).toBe(from);
  expect(existsSync(join(app, "data/update/maintenance"))).toBe(false);
};

test("a tested release is found, read from Git and handed on, without GitHub's API", async () => {
  for (const version of ["", "v1.1.0"]) {
    setUp();
    const r = await update(good(), { version });
    // This fixture isn't an installation, so the first check of the server itself stops it.
    expect(r.started).toHaveLength(1);
    const phase = JSON.parse(readFileSync(join(app, ".argus-state", r.started[0], "phase.json"), "utf8"));
    expect(phase.target).toMatchObject({ tag: "v1.1.0", sha: to, notes: "**Upgrading:** Read this." });
    untouched();
  }
});

for (const [name, answer, message, timed] of [
  ["403", `new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 900) } })`, "GitHub is limiting requests from this network. Nothing was changed.", true],
  ["429", `new Response("", { status: 429, headers: { "retry-after": "120" } })`, "GitHub is limiting requests from this network. Nothing was changed.", true],
  ["timeout", `(() => { throw new DOMException("", "TimeoutError"); })()`, "GitHub didn't answer in time. Nothing was changed.", false],
  ["damaged", `new Response("{")`, "The release information on GitHub is incomplete. Nothing was changed.", false],
] as const)
  test(`${name}: an approved portal update says why it stopped and changes nothing`, async () => {
    approve();
    const r = await update(answer, { portal: true });
    expect(r.status).toMatchObject({ state: "failed", message });
    expect(Boolean(r.status.retryAt)).toBe(timed);
    expect(r.err).not.toContain("bridge");
    expect(r.started).toEqual([]);
    untouched();
  });

test("a portal update says it runs before it takes the request, so the last result never shows as its own", async () => {
  const status = join(app, "data/update/update-status.json");
  const seen = join(top, "seen.json");
  const last = { state: "succeeded", step: 5, steps: 5, source: "portal", startedAt: "2026-12-01T10:00:00.000Z", message: "v1.0.0 runs." };
  // What the portal reads while the updater waits for GitHub.
  const answer = `(require("node:fs").copyFileSync(${JSON.stringify(status)}, ${JSON.stringify(seen)}), new Response("{"))`;
  for (const portal of [true, false]) {
    writeFileSync(status, JSON.stringify(last));
    if (portal) approve();
    const r = await update(answer, { portal });
    const during = JSON.parse(readFileSync(seen, "utf8"));
    // From the terminal nothing runs before the person there confirms.
    if (portal) expect(during).toMatchObject({ state: "running", step: 1, steps: 5, source: "portal", startedAt: r.status.startedAt });
    else expect(during).toEqual(last);
    expect(r.status.state).toBe("failed");
  }
});

test("every status of one update has the same start time", async () => {
  approve();
  const seen = join(top, "seen.json");
  const status = join(app, "data/update/update-status.json");
  const r = await update(`(require("node:fs").copyFileSync(${JSON.stringify(status)}, ${JSON.stringify(seen)}), ${good()})`, { portal: true });
  expect(r.started).toHaveLength(1);
  expect(r.status.startedAt).toBe(JSON.parse(readFileSync(seen, "utf8")).startedAt);
});

test("GitHub refusing the Git download is named too", async () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("", { status: 429 }) });
  try {
    const r = await update(good(), { remote: `http://127.0.0.1:${server.port}/` });
    expect(r.status.message).toBe("GitHub is limiting requests from this network. Nothing was changed.");
  } finally {
    server.stop(true);
  }
  const gone = await update(good(), { remote: "http://127.0.0.1:9/" });
  expect(gone.status.message).toBe("Couldn't reach github.com from this server. Nothing was changed.");
  untouched();
});

test("only Git decides which update is tested, whatever the download says", async () => {
  setUp([]);
  const r = await update(good());
  expect(r.status.message).toStartWith("There is no tested update from v1.0.0 to v1.1.0. Use the manual bridge in INSTALL.md. Nothing was changed.");
  expect(r.started).toEqual([]);
  untouched();
});

test("a download that names another commit is refused", async () => {
  file.sha = file.releases["v1.1.0"].sha = "f".repeat(40);
  const r = await update(good());
  expect(r.status.message).toBe("v1.1.0 isn't on Argus's main branch. Nothing was changed.");
  expect(r.started).toEqual([]);
  untouched();
});

const doctor = (script: string) => writeFileSync(join(app, "scripts/updater/doctor.sh"), script);

test("a server that isn't ready names every check that failed, and nothing else", async () => {
  doctor(`echo '{"eligible":false,"cliEligible":false,"blockers":["dirty-tree","health","/etc/secret"]}'; exit 2`);
  const r = await update(good());
  expect(r.status.message).toBe(
    "This installation isn't ready for an update: files in the Argus folder were changed or added; an Argus container isn't healthy. Run ./install.sh doctor on the server for details. Nothing was changed.",
  );
  doctor("echo /private/path >&2; exit 65");
  expect((await update(good())).status.message).toBe(
    "The server couldn't inspect this installation. Run ./install.sh doctor on it to see why. Nothing was changed.",
  );
  untouched();
});

test("every doctor blocker has words", async () => {
  const { blockerReason } = await import("../scripts/updater/apply");
  const names = [...readFileSync("scripts/updater/doctor.jq", "utf8").matchAll(/;\s*"([a-z-]+)"\)/g)].map((m) => m[1]);
  expect(names).toHaveLength(13);
  for (const name of names) expect(blockerReason([name], true), name).toContain("ready for an update: ");
});

test("an old or broken request is named and doesn't stay to start the updater again", async () => {
  const request = join(app, "data/update/update-request.json");
  writeFileSync(request, "{}", { mode: 0o640 });
  const r = await update(good(), { portal: true });
  expect(r.status.message).toStartWith("The update request was incomplete or older than ten minutes.");
  expect(existsSync(request)).toBe(false);
});

test("after a recovery that needs help, a new try leaves its status and log alone", async () => {
  await update(`new Response("", { status: 429 })`);
  mkdirSync(join(app, "data/update/maintenance"));
  const r = await update(good());
  expect(r.status.message).toStartWith("GitHub is limiting");
  expect(r.err).toContain("needs manual recovery");
  expect(r.started).toEqual([]);
});

test("a link planted as the log is replaced, never followed", async () => {
  const other = join(top, "other.txt");
  writeFileSync(other, "keep");
  symlinkSync(other, join(app, "data/update/update.log"));
  await update(`new Response("", { status: 429 })`);
  expect(readFileSync(other, "utf8")).toBe("keep");
});
