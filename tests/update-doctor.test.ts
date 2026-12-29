import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const commit = "a".repeat(40);
const imageId = `sha256:${"b".repeat(64)}`;
const id = "1".repeat(64);
const image = "argus-blue:local";
const secret = "PRIVATE_FIXTURE_VALUE";

// Execute the actual CLI in a throwaway checkout. No Docker socket, system bus or network.
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "argus-doctor-"));
  const root = join(home, "blue");
  mkdirSync(join(root, "data/update"), { recursive: true });
  mkdirSync(join(root, "backups"));
  mkdirSync(join(root, "secrets"));
  for (const path of ["install.sh", "docker-compose.yml", "scripts/updater"]) {
    cpSync(path, join(root, path), { recursive: true });
  }
  const keyFile = join(root, "secrets/argus_master_key");
  writeFileSync(keyFile, secret);
  writeFileSync(join(root, "data/argus.db"), "nonempty-presence-check-only");
  const unit = "argus-updater-" + createHash("sha256").update(root).digest("hex").slice(0, 8);
  writeFileSync(
    join(root, "data/update/updater.json"),
    JSON.stringify({ unit, protocol: 2, installedAt: "2026-12-10T01:00:00Z" }),
  );
  const config = {
    name: "blue",
    secrets: { argus_master_key: { file: keyFile } },
    services: {
      argus: {
        image,
        pull_policy: "never",
        environment: { ARGUS_PROCESS_ROLE: "all", PRIVATE: secret },
        labels: {} as Record<string, string>,
      },
    },
  };
  const web = {
    Id: id,
    Image: imageId,
    State: { Running: true, Health: { Status: "healthy" } },
    Config: {
      Image: image,
      Labels: {
        "com.docker.compose.project": "blue",
        "com.docker.compose.service": "argus",
        "com.docker.compose.project.config_files": join(root, "docker-compose.yml"),
      } as Record<string, string>,
      Env: [
        `PRIVATE=${secret}`,
        `ARGUS_COMMIT=${commit}`,
        "ARGUS_BRANCH=HEAD",
        "ARGUS_VERSION=v0.7.1",
        "ARGUS_PROCESS_ROLE=all",
        "ARGUS_DB_PATH=/app/data/argus.db",
        "ARGUS_BACKUP_DIR=/app/backups",
        "ARGUS_MASTER_KEY_FILE=/run/secrets/argus_master_key",
      ],
    },
    Mounts: [
      { Type: "bind", RW: true, Source: join(root, "data"), Destination: "/app/data" },
      { Type: "bind", RW: true, Source: join(root, "backups"), Destination: "/app/backups" },
      { Type: "bind", RW: false, Source: keyFile, Destination: "/run/secrets/argus_master_key" },
    ],
  };
  const rows = [web];
  const replies: Record<string, string | null> = {
    "git rev-parse --verify HEAD": commit,
    "git --no-optional-locks status --porcelain --untracked-files=all --ignore-submodules=none": "",
    [`docker image inspect --format {{.Id}} ${image}`]: imageId,
    'docker ps -a --format {{.Names}} {{.Label "com.docker.compose.project"}}': "blue-argus-1 blue",
    [`systemctl is-enabled --quiet ${unit}.path`]: "",
    [`systemctl is-active --quiet ${unit}.path`]: "",
  };
  const calls = join(home, "calls");
  for (const cmd of ["git", "docker", "systemctl"]) {
    writeFileSync(
      join(home, cmd),
      `#!/bin/bash
key="${cmd} $*"
printf '%s\\n' "$key" >> "$HOME/calls"
jq -er --arg k "$key" 'if has($k) then .[$k] // empty else error("unexpected") end' "$HOME/replies"
`,
      { mode: 0o700 },
    );
  }
  // Only uid 1000 can update, and the tests run as anyone.
  const runAs = (uid: number) => writeFileSync(join(home, "id"), `#!/bin/bash\necho ${uid}\n`, { mode: 0o700 });
  runAs(1000);
  function snapshot() {
    return readdirSync(root, { recursive: true, encoding: "utf8" })
      .sort()
      .map((path) => {
        const full = join(root, path),
          st = statSync(full);
        return [
          path,
          st.mode,
          st.mtimeMs,
          st.isFile() ? createHash("sha256").update(readFileSync(full)).digest("hex") : null,
        ];
      });
  }
  function install(...args: string[]) {
    const map = {
      "docker compose config --format json": JSON.stringify(config),
      "docker ps -aq --no-trunc --filter label=com.docker.compose.project=blue": rows.map((r) => r.Id).join("\n"),
      ...Object.fromEntries(rows.map((r) => [`docker inspect ${r.Id}`, JSON.stringify([r])])),
      ...replies,
    };
    writeFileSync(join(home, "replies"), JSON.stringify(map));
    writeFileSync(calls, "");
    const before = snapshot();
    const p = Bun.spawnSync(["bash", "install.sh", ...args], {
      cwd: root,
      env: { PATH: `${home}:/usr/bin:/bin`, HOME: home, DOCKER_HOST: `unix://${home}/absent.sock` },
    });
    expect(snapshot()).toEqual(before);
    expect(
      readFileSync(calls, "utf8")
        .split("\n")
        .filter((c) => c && !Object.hasOwn(map, c)),
    ).toEqual([]);
    expect(p.stdout.toString() + p.stderr.toString()).not.toContain(secret);
    return { code: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
  }
  const doctor = (...args: string[]) => install("doctor", ...args);
  return { doctor, install, runAs, root, home, unit, replies, web, config, rows, calls };
}

for (const [branch, version, allowed] of [
  ["v0.8.1", "v0.8.1", true],
  ["v0.9.0", "v0.9.0", true],
  ["v0.9.0", "v0.8.1", false],
  ["dev", "v0.9.0", false],
  ["v0.9.0-rc.1", "v0.9.0", false],
] as const) {
  test(`doctor checks ${branch} running ${version} on both update paths`, () => {
    const { web, doctor } = fixture();
    web.Config.Env[2] = `ARGUS_BRANCH=${branch}`;
    web.Config.Env[3] = `ARGUS_VERSION=${version}`;
    const result = doctor();
    expect(result.code).toBe(allowed ? 0 : 2);
    if (!allowed) expect(JSON.parse(result.stdout).blockers).toContain("metadata");
    expect(JSON.parse(result.stdout)).toMatchObject({ cliEligible: allowed, eligible: allowed });
  });
}

test("doctor observes one healthy installation without editing it", () => {
  const { doctor, root } = fixture();
  const result = doctor();
  expect(result.code, result.stdout + result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    project: "blue",
    serviceId: id,
    imageId,
    runningCommit: commit,
    dataPath: join(root, "data"),
    backupPath: join(root, "backups"),
    keySource: "file",
    workerId: null,
    registered: true,
    active: true,
    upstreamCurrent: null,
    eligible: true,
    blockers: [],
  });
  expect(doctor()).toEqual(result);
});

test("doctor blocks a dirty checkout on both paths and never prints filenames", () => {
  const { replies, doctor } = fixture();
  const status = "git --no-optional-locks status --porcelain --untracked-files=all --ignore-submodules=none";
  for (const prefix of [" M", "M ", "??"]) {
    replies[status] = `${prefix} ${secret}`;
    const result = doctor();
    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({ eligible: false, cliEligible: false, blockers: ["dirty-tree"] });
  }
  replies[status] = null;
  const failed = doctor();
  expect(failed.code).toBe(65);
  expect(failed.stdout).toBe("");
  expect(failed.stderr).toContain("could not read the Git checkout");
});

test("doctor rejects duplicate and foreign identities and ignores other projects' workers", () => {
  const { rows, web, doctor } = fixture();
  rows.push({ ...web, Id: "2".repeat(64) });
  expect(JSON.parse(doctor().stdout).blockers).toContain("identity");
  rows.pop();
  web.Config.Labels["com.docker.compose.project"] = "other";
  expect(JSON.parse(doctor().stdout).blockers).toContain("identity");
});

test("doctor distinguishes a healthy process from a safe install on a shared host", () => {
  const { web, replies, doctor, config, unit } = fixture();
  web.Mounts.splice(1, 1);
  config.services.argus.pull_policy = "always";
  web.Config.Env[2] = "ARGUS_BRANCH=dev";
  replies['docker ps -a --format {{.Names}} {{.Label "com.docker.compose.project"}}'] =
    "argus other\nargus-worker other";
  replies[`systemctl is-active --quiet ${unit}.path`] = null;
  const out = doctor();
  expect(out.code).toBe(2);
  const report = JSON.parse(out.stdout);
  expect(report).toMatchObject({
    healthy: true,
    eligible: false,
    legacyNameCollision: true,
    workerId: null,
    backupPersistent: false,
  });
  for (const reason of ["backups", "metadata", "registration", "pull"]) expect(report.blockers).toContain(reason);
});

for (const [reason, change] of Object.entries({
  topology: ({ config }) => {
    config.services.argus.environment.ARGUS_PROCESS_ROLE = "web";
  },
  image: ({ web }) => {
    web.Image = `sha256:${"c".repeat(64)}`;
  },
  database: ({ root }) => {
    writeFileSync(join(root, "data/argus.db"), "");
  },
  key: ({ web }) => {
    web.Config.Env.push(`ARGUS_MASTER_KEY=${secret}`);
  },
  paths: ({ web }) => {
    web.Mounts[0].Source += "-other";
  },
  health: ({ web }) => {
    web.State.Running = false;
  },
  metadata: ({ web }) => {
    web.Config.Env[1] = "ARGUS_COMMIT=bad";
  },
  backups: ({ web }) => {
    web.Config.Env[6] = "ARGUS_BACKUP_DIR=/tmp";
  },
} satisfies Record<string, (f: ReturnType<typeof fixture>) => void>)) {
  test(`doctor refuses mismatched ${reason}`, () => {
    const f = fixture();
    change(f);
    const result = f.doctor();
    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).blockers).toContain(reason);
  });
}
test("doctor supports split workers only when all their storage and image facts agree", () => {
  const { config, web, rows, doctor } = fixture();
  config.services.argus.environment.ARGUS_PROCESS_ROLE = "web";
  web.Config.Env[4] = "ARGUS_PROCESS_ROLE=web";
  const worker = structuredClone(web);
  worker.Id = "3".repeat(64);
  worker.Config.Env[4] = "ARGUS_PROCESS_ROLE=worker";
  worker.Config.Labels["com.docker.compose.service"] = "argus-worker";
  rows.push(worker);
  expect(doctor().code).toBe(0);
  worker.Mounts[0].Source += "-other";
  expect(doctor().code).toBe(2);
});

test("external layouts are diagnostic only, with an explicit owner-only JSON profile", () => {
  const { root, replies, config, doctor } = fixture();
  const profile = join(root, "manual.json");
  const compose = join(root, "docker-compose.yml");
  const spec = { mode: "manual", project: "blue", compose, data: join(root, "data"), backups: join(root, "backups") };
  writeFileSync(profile, JSON.stringify(spec), { mode: 0o600 });
  replies[`docker compose --project-name blue -f ${compose} config --format json`] = JSON.stringify(config);
  const result = doctor("--profile", profile);
  expect(result.code).toBe(2);
  expect(JSON.parse(result.stdout).blockers).toContain("manual");
  writeFileSync(profile, JSON.stringify({ ...spec, extra: "invalid" }));
  const invalid = doctor("--profile", profile);
  expect(invalid.code).toBe(64);
  expect(invalid.stderr).toContain("must be JSON with exactly");
  const unknown = doctor("--unknown");
  expect(unknown.code).toBe(64);
  expect(unknown.stderr).toContain("Usage: ./install.sh doctor");
});
test("inspection failures never expose tool output or allow a false positive", () => {
  const { replies, doctor } = fixture();
  replies["docker compose config --format json"] = secret;
  const result = doctor();
  expect(result.code).toBe(65);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("could not read the Docker Compose configuration");
});

test("doctor says it supports Linux only instead of failing later on another OS", () => {
  const { home, doctor } = fixture();
  writeFileSync(join(home, "uname"), "#!/bin/bash\necho Darwin\n", { mode: 0o700 });
  const result = doctor();
  expect(result.code).toBe(69);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("supports Linux hosts only (this host: Darwin)");
});

for (const uid of [0, 1001]) {
  test(`doctor, update and rollback tell the user with id ${uid} who can run them`, () => {
    const { install, runAs, calls } = fixture();
    runAs(uid);
    for (const [args, code] of [
      [["doctor"], 69],
      [["update", "--yes"], 1],
      [["rollback"], 1],
      [["update", "--from-portal"], 1],
    ] as const) {
      const result = install(...args);
      expect(result.code, args.join(" ")).toBe(code);
      expect(result.stdout).toBe("");
      expect(result.stderr.trim().split("\n")).toHaveLength(1);
      expect(result.stderr).toContain("Only the user with id 1000 can check or update Argus");
      expect(result.stderr).toContain(`Your id is ${uid},`);
      expect(readFileSync(calls, "utf8")).toBe("");
    }
  });
}

test("the user message points to a section that INSTALL.md has", () => {
  const { doctor, runAs } = fixture();
  runAs(1001);
  const section = doctor().stderr.match(/INSTALL\.md shows how to fix it, under "(.+)"/)?.[1];
  expect(readFileSync("INSTALL.md", "utf8").split("\n")).toContain(`### ${section}`);
});

test("a custom layout is still inspected for any user", () => {
  const { root, replies, config, doctor, runAs } = fixture();
  runAs(1001);
  const profile = join(root, "manual.json");
  const compose = join(root, "docker-compose.yml");
  const spec = { mode: "manual", project: "blue", compose, data: join(root, "data"), backups: join(root, "backups") };
  writeFileSync(profile, JSON.stringify(spec), { mode: 0o600 });
  replies[`docker compose --project-name blue -f ${compose} config --format json`] = JSON.stringify(config);
  expect(JSON.parse(doctor("--profile", profile).stdout).blockers).toContain("manual");
});

// The whole installer, with stand-ins for what it starts. Nothing is built, started or given away.
for (const [uid, warns] of [
  [1001, true],
  [1000, false],
] as const) {
  test(`an install by the user with id ${uid} ${warns ? "ends with who can update it" : "has no warning"}`, () => {
    const { root, home, runAs } = fixture();
    runAs(uid);
    rmSync(join(root, "data"), { recursive: true });
    cpSync(".env.example", join(root, ".env.example"));
    const config = JSON.stringify({ name: "blue", services: { argus: { environment: { ARGUS_PROCESS_ROLE: "all" } } } });
    const stub = (cmd: string, body: string) => writeFileSync(join(home, cmd), `#!/bin/bash\n${body}\n`, { mode: 0o700 });
    for (const cmd of ["sudo", "chown", "systemctl"]) stub(cmd, "exit 0");
    stub("git", "exit 1");
    stub(
      "docker",
      `case "$*" in
  *"config --format json") echo '${config}' ;;
  *"ps -aq --no-trunc argus") echo ${id} ;;
  inspect*) echo healthy ;;
esac`,
    );
    const p = Bun.spawnSync(["bash", "install.sh", "--edge"], {
      cwd: root,
      env: { PATH: `${home}:/usr/bin:/bin`, HOME: home, DOCKER_HOST: `unix://${home}/absent.sock` },
    });
    const stderr = p.stderr.toString();
    expect(p.exitCode, stderr).toBe(0);
    expect(p.stdout.toString()).toContain("Argus is running");
    if (warns) expect(stderr.trim().split("\n").at(-1)).toContain("Only the user with id 1000 can check or update Argus");
    else expect(stderr).not.toContain("id 1000");
  });
}

test("readiness modes: systemd is optional, unrelated literal names cannot select a worker", () => {
  const { replies, unit, doctor } = fixture();
  replies[`systemctl is-active --quiet ${unit}.path`] = null;
  replies['docker ps -a --format {{.Names}} {{.Label "com.docker.compose.project"}}'] = "argus-worker other";
  expect(JSON.parse(doctor().stdout)).toMatchObject({
    eligible: false,
    cliEligible: true,
    blockers: ["registration"],
    legacyNameCollision: true,
  });
});

test("missing build metadata and nested storage cannot be trusted", () => {
  const { web, doctor } = fixture();
  web.Config.Env[3] = "ARGUS_VERSION=";
  web.Mounts.push({ ...web.Mounts[0], Destination: "/app/data/update" });
  const { blockers } = JSON.parse(doctor().stdout);
  expect(blockers).toContain("metadata");
  expect(blockers).toContain("paths");
});

test("unsafe update or backups directory and expired registration metadata cannot pass", () => {
  const { root, doctor } = fixture();
  const { renameSync, symlinkSync } = require("node:fs");
  writeFileSync(
    join(root, "data/update/updater.json"),
    JSON.stringify({
      unit: "argus-updater-" + createHash("sha256").update(root).digest("hex").slice(0, 8),
      protocol: 2,
      installedAt: "bad",
    }),
  );
  for (const path of ["backups", "data/update"]) {
    renameSync(join(root, path), join(root, path + ".other"));
    symlinkSync(join(root, path + ".other"), join(root, path));
  }
  const report = JSON.parse(doctor().stdout);
  expect(report.cliEligible).toBe(false);
  expect(report.registered).toBe(false);
  expect(report.blockers).toContain("paths");
});
