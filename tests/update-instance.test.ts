import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

function rendered(project: string) {
  const p = Bun.spawnSync(
    ["docker", "compose", "--project-name", project, "--profile", "worker", "config", "--format", "json"],
    { env: { PATH: process.env.PATH ?? "", DOCKER_HOST: "unix:///nonexistent/argus-test.sock" } },
  );
  expect(p.exitCode, p.stderr.toString()).toBe(0);
  return JSON.parse(p.stdout.toString()).services;
}

test("Compose scopes image aliases and both roles to a single project", () => {
  for (const project of ["blue", "green"]) {
    const services = rendered(project);
    for (const name of ["argus", "argus-worker"]) {
      expect(services[name].container_name).toBeUndefined();
      expect(services[name].image).toBe(`argus-${project}:local`);
      expect(services[name].pull_policy).toBe("never");
    }
  }
});

test("qualification registers cleanup before starting the guest", () => {
  const script = readFileSync("tests/qualification/qualify.sh", "utf8");
  const trap = script.indexOf("trap 'colima delete");
  expect(trap).toBeGreaterThanOrEqual(0);
  expect(trap).toBeLessThan(script.indexOf("colima start"));
});

test("CI builds and scans the image it boots without publishing it", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  expect(ci).toContain("COMPOSE_PROJECT_NAME: ci");
  expect(ci).toContain("tags: argus-ci:local");
  expect(ci).toContain("umask 077");
  expect(ci).toContain('git archive HEAD | tar -xf - -C "$RUNNER_TEMP/argus-source"');
  expect(ci).toContain("context: ${{ runner.temp }}/argus-source");
  expect(ci).toContain("bash scripts/smoke.sh");
  expect(ci).toContain("image-ref: argus-ci:local");
  expect(ci).toContain("push: false");
  expect(ci.indexOf("Build Docker image")).toBeLessThan(ci.indexOf("Prepare with install.sh"));
  expect(readFileSync("install.sh", "utf8")).toContain("git archive --format=tar HEAD");
  expect(readFileSync("container/Dockerfile", "utf8")).toContain('org.opencontainers.image.revision="${ARGUS_COMMIT}"');
});

test("installer never addresses an ambient container or erases other projects' images", () => {
  const script = readFileSync("install.sh", "utf8");
  expect(
    script.match(
      /docker (?:container inspect argus|exec argus|image prune|stop \$OLD_CONTAINERS)|--remove-orphans|argus:(?:local|previous|before-update)/g,
    ),
  ).toBeNull();
});

function shell(script: string) {
  return Bun.spawnSync(
    ["bash", "-euo", "pipefail", "-c", `source scripts/updater/instance.sh; ROOT=/fixture; ${script}`],
    { env: { PATH: "/usr/bin:/bin", DOCKER_HOST: "unix:///nonexistent/argus.sock" } },
  );
}
test("split services use explicit files and names; ambiguity never selects the first id", () => {
  const args = shell('docker(){ echo "$*"; }; configure_instance blue web; compose ps');
  expect(args.stdout.toString().trim()).toBe(
    "compose --project-name blue -f /fixture/docker-compose.yml --profile worker ps",
  );
  for (const ids of ["", "not-id", "a".repeat(64) + "\n" + "b".repeat(64)]) {
    const result = shell(`configure_instance blue all; docker(){ echo '${ids}'; }; service_id argus`);
    expect(result.exitCode).not.toBe(0);
    expect(result.stdout.toString()).toBe("");
  }
});
test("an existing database or old volume blocks fresh setup", () => {
  for (const flags of ["true false", "false true", "true true"])
    expect(shell(`require_fresh ${flags}`).exitCode).not.toBe(0);
  expect(shell("require_fresh false false").exitCode).toBe(0);
});

test("fresh preflight rejects leftover journals and previous bootstrap evidence", async () => {
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  for (const path of ["", "data/argus.db-journal", "backups/.argus-initialized"]) {
    const dir = mkdtempSync(tmpdir() + "/argus-fresh-");
    mkdirSync(dir + "/backups");
    mkdirSync(dir + "/data");
    if (path) writeFileSync(dir + "/" + path, "");
    const result = shell(`
      cd '${dir}'
      die() { exit 19; }
      docker() {
        case "$1" in
          compose) printf '%s' '{"name":"blue","services":{"argus":{"environment":{"ARGUS_PROCESS_ROLE":"all"}}}}' ;;
          ps|volume) : ;;
          *) exit 37 ;;
        esac
      }
      fresh_instance`);
    expect(result.exitCode, path).toBe(path ? 19 : 0);
  }
});

test("checkout mismatch and version mismatch never qualify as a published release", () => {
  const sha = "b".repeat(40);
  for (const [candidate, tag, expected] of [
    [sha, "v1.2.3", 0],
    ["a".repeat(40), "v1.2.3", 1],
    [sha, "v1.2.2", 1],
  ] as const) {
    const result = shell(`pinned_release '${JSON.stringify({ tag, sha: candidate })}' '${sha}' '1.2.3'`);
    expect(result.exitCode).toBe(expected);
  }
});

test("preflight refuses an unsafe or unavailable local inspection before mutating the checkout", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  // As the user who can update, so the inspection itself is what refuses.
  const bin = mkdtempSync(tmpdir() + "/argus-preflight-");
  writeFileSync(bin + "/id", "#!/bin/bash\necho 1000\n", { mode: 0o700 });
  const p = Bun.spawnSync(["bash", "install.sh", "update", "--yes"], {
    env: { PATH: `${bin}:/usr/bin:/bin`, DOCKER_HOST: "unix:///nonexistent/argus.sock" },
  });
  expect(p.exitCode).not.toBe(0);
  expect(p.stderr.toString()).toContain("Inspect installation");
});

test("host registration and service use strict requests instead of blanket consent", () => {
  const unit = readFileSync("scripts/updater/argus-updater.service.in", "utf8");
  expect(unit).toContain("ExecStart=@ROOT@/install.sh update --from-portal");
  expect(unit).not.toContain("--yes");
  const install = readFileSync("install.sh", "utf8");
  expect(install).toContain('"protocol":2');
  expect(install).not.toContain("FROM_PORTAL=1; YES=1");
});
test("two consumers cannot take the same request or replay it", async () => {
  expect(await Bun.file("scripts/updater/main.ts").exists()).toBe(true);
  const { takeRequest, checkApproval } = await import("../scripts/updater/main");
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const root = mkdtempSync(tmpdir() + "/argus-request-");
  const body = {
    protocol: 2 as const,
    id: crypto.randomUUID(),
    by: "fixture",
    requestedAt: new Date().toISOString(),
    from: "a".repeat(40),
    target: "b".repeat(40),
    notesHash: "c".repeat(64),
    version: "v1.2.3",
  };
  const publish = () => writeFileSync(root + "/update-request.json", JSON.stringify(body), { mode: 0o640 });
  publish();
  const req = takeRequest(root, root);
  expect(req).toEqual(body);
  expect(() => takeRequest(root, root)).toThrow();
  publish();
  expect(() => takeRequest(root, root)).toThrow();
  const release = { tag: body.version, sha: body.target, notesHash: body.notesHash };
  expect(() => checkApproval(req, body.from, release)).not.toThrow();
  for (const bad of [{ tag: "v1.2.4" }, { sha: "f".repeat(40) }, { notesHash: "0".repeat(64) }])
    expect(() => checkApproval(req, body.from, { ...release, ...bad })).toThrow();
});

test("fresh verification refuses foreign origin and unrelated main before setup", () => {
  const tag = "v" + JSON.parse(readFileSync("package.json", "utf8")).version;
  for (const scenario of ["untrusted", "unreachable", "moved-tag", "clean"]) {
    const result = shell(`
    die(){ exit 19; }; bun(){ printf '%s' '{"tag":"${tag}","sha":"${"f".repeat(40)}"}'; }
    git(){ case "$1" in
      rev-parse)
        if [[ "$3" == refs/tags/* && "${scenario}" == moved-tag ]]; then echo '${"a".repeat(40)}';
        else echo '${"f".repeat(40)}'; fi ;;
      status) : ;;
      remote) echo '${scenario === "untrusted" ? "https://example.invalid/argus.git" : "https://github.com/griffin31-public/argus.git"}' ;;
      merge-base) ${scenario === "unreachable" ? "return 1" : "return 0"} ;;
      *) return 1;; esac; }
    verify_fresh`);
    expect(result.exitCode, scenario).toBe(scenario === "clean" ? 0 : 19);
  }
});
