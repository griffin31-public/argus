/** Linux stock installer. This module is loaded by the old checkout before any switch. */
import { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { cutover, type Step } from "./cutover";
import { inspectDb, regular } from "./check-db";
import { checkSource, checkWriters, requireFact, reserveSpace, type Release } from "./host";
import { ImageRefused, pullSigned } from "./image";
import { snapshot, restore, verifyCopy, type Receipt } from "./storage";
import { GitHubError, UPDATE_REPO } from "../../src/services/update/release-source";

type Service = { Id: string; Config: { Labels: Record<string, string> }; State: { Running: boolean } };
export function validateServices(rows: Service[], project: string, root: string, services: string[]) {
  requireFact(rows.length === services.length);
  return services.map((name) => {
    const matches = rows.filter((row) => {
      const l = row.Config.Labels;
      return (
        l["com.docker.compose.project"] === project &&
        l["com.docker.compose.service"] === name &&
        l["com.docker.compose.project.config_files"] === join(root, "docker-compose.yml")
      );
    });
    requireFact(matches.length === 1 && /^[a-f0-9]{64}$/.test(matches[0].Id));
    return matches[0].Id;
  });
}
type Beat = { started_at: string; seen_at: string; role: string; hostname: string };
export function heartbeatMatches(row: Beat, role: string, hostname: string, start: number) {
  const seen = Date.parse(row.seen_at),
    started = Date.parse(row.started_at);
  return (
    row.role === role &&
    row.hostname === hostname &&
    started >= start &&
    seen >= started &&
    seen <= Date.now() + 1000 &&
    seen >= Date.now() - 30000
  );
}
export function takeHold(dir: string, id: string) {
  const path = join(dir, "maintenance");
  mkdirSync(path, { mode: 0o700 });
  writeFileSync(join(path, "owner"), id, { flag: "wx", mode: 0o600, flush: true });
}
function owned(dir: string, id: string) {
  const path = join(dir, "maintenance");
  requireFact(lstatSync(path).isDirectory() && readFileSync(join(path, "owner"), "utf8") === id);
  return path;
}
export function releaseHold(dir: string, id: string) {
  const target = join(dir, `completed-${id}`);
  requireFact(!existsSync(target));
  renameSync(owned(dir, id), target);
}
export function atomic(path: string, body: unknown) {
  const tmp = path + "." + randomBytes(12).toString("hex");
  writeFileSync(tmp, JSON.stringify(body), { flag: "wx", mode: 0o600, flush: true });
  renameSync(tmp, path);
}
export function run(...cmd: string[]) {
  const result = Bun.spawnSync(cmd, {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ARGUS_EXISTING_INSTALL: "1" },
  });
  requireFact(result.exitCode === 0);
  return result.stdout.toString().trim();
}
export function observe(portal: boolean) {
  const p = Bun.spawnSync(["bash", "scripts/updater/doctor.sh"]);
  requireFact(p.exitCode === 0 || p.exitCode === 2);
  const report = JSON.parse(p.stdout.toString());
  requireFact((portal ? report.eligible : report.cliEligible) === true);
  return report as {
    project: string;
    role: "web" | "all";
    version: string;
    serviceId: string;
    workerId: string | null;
    runningCommit: string;
    imageId: string;
  };
}
export type Installation = ReturnType<typeof observe>;
export type Pair = { from: Release; to: Release; image: string; project: string; backup: Receipt };
async function until(check: () => boolean, seconds = 60) {
  for (let i = 0; i < seconds; i++) {
    if (check()) return;
    await Bun.sleep(1000);
  }
  throw Error("Timeout");
}
function verifyLedger(facts: ReturnType<typeof inspectDb>) {
  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
  const expected = journal.entries.map((e: { when: number; tag: string }) => [
    e.when,
    createHash("sha256")
      .update(readFileSync(`drizzle/${e.tag}.sql`))
      .digest("hex"),
  ]);
  requireFact(JSON.stringify(expected) === JSON.stringify(facts.ledger));
}

/** Git's own words decide the message only; any failure refuses the update. */
export function fetchFailure(exitCode: number | null, stderr: string) {
  if (/returned error: (403|429)\b/.test(stderr))
    return new GitHubError("limited", "GitHub is limiting requests from this network");
  // 128 is a failed connection. A tag that differs from the local one ends with 1.
  if (exitCode === 128) return new GitHubError("unreachable", "Couldn't reach github.com from this server");
  return Error("Unverified installation fact");
}

// Compare the published commit with the peeled tag, main ancestry and package version.
export function fetchSource(target: Release, from: Release) {
  requireFact(/^v\d+\.\d+\.\d+$/.test(target.tag) && /^[a-f0-9]{40}$/.test(target.sha));
  const upstream = `https://github.com/${UPDATE_REPO}.git`;
  const ref = `refs/tags/${target.tag}`;
  const fetched = Bun.spawnSync(
    ["git", "fetch", "--no-tags", upstream, `${ref}:${ref}`, "refs/heads/main:refs/argus/upstream-main"],
    { stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" } },
  );
  if (fetched.exitCode !== 0) throw fetchFailure(fetched.exitCode, fetched.stderr.toString());
  run("git", "merge-base", "--is-ancestor", target.sha, "refs/argus/upstream-main");
  run("git", "merge-base", "--is-ancestor", from.sha, target.sha);
  checkSource(
    target,
    run("git", "rev-parse", `${ref}^{commit}`),
    JSON.parse(run("git", "show", `${target.sha}:package.json`)).version,
    true,
  );
  // An automatic pair cannot change mounts, launch settings or introduce new required values.
  run("git", "diff", "--quiet", from.sha, target.sha, "--", "docker-compose.yml", ".env.schema");
}

export async function apply(
  current: Installation,
  target: Release,
  approve: () => Promise<void>,
  portal: boolean,
  rollback?: Pair,
) {
  const root = realpathSync("."),
    project = current.project,
    split = current.role === "web";
  const data = join(root, "data"),
    file = join(data, "argus.db"),
    dir = join(data, "update"),
    state = join(root, ".argus-state");
  const key = join(root, "secrets/argus_master_key"),
    backups = join(root, "backups");
  const id = randomBytes(16).toString("hex"),
    folder = join(state, id),
    alias = `argus-${project}:local`;
  const previous = { sha: current.runningCommit, tag: current.version };
  const expected = [current.serviceId, ...(current.workerId ? [current.workerId] : [])];
  const services = split ? ["argus", "argus-worker"] : ["argus"];
  const compose = [
    "docker",
    "compose",
    "--project-name",
    project,
    "-f",
    join(root, "docker-compose.yml"),
    ...(split ? ["--profile", "worker"] : []),
  ];
  const docker = (...args: string[]) => run("docker", ...args);
  const git = (...args: string[]) => run("git", ...args);
  const startedAt = new Date().toISOString();
  let receipt: Receipt | undefined,
    image = "",
    refusal = "",
    startTime = 0,
    returning = false,
    step = 1;
  const announce = (phase: string, status = "running") => {
    const info = {
      state: status,
      source: portal ? "portal" : "terminal",
      step,
      steps: 5,
      startedAt,
      from: previous.sha,
      to: target.sha,
      message: phase,
    };
    atomic(join(folder, "phase.json"), {
      ...info,
      id,
      project,
      image,
      previous,
      oldImage: current.imageId,
      target,
      receipt,
    });
    atomic(join(dir, "update-status.json"), info);
  };
  const list = (...filters: string[]) => {
    const ids = docker("ps", "--no-trunc", "-q", ...filters)
      .split(/\s+/)
      .filter(Boolean);
    requireFact(ids.every((s) => /^[a-f0-9]{64}$/.test(s)));
    return ids.length ? JSON.parse(docker("inspect", ...ids)) : [];
  };
  const writers = (ids: string[]) => checkWriters(list(), ids, data);
  const selected = () =>
    validateServices(list("-a", "--filter", `label=com.docker.compose.project=${project}`), project, root, services);
  const stop = (ids: string[]) => {
    owned(dir, id);
    requireFact(JSON.stringify(selected()) === JSON.stringify(ids));
    docker("stop", "--time", "35", ...ids);
    for (const item of ids) requireFact(docker("inspect", "-f", "{{.State.Running}}", item) === "false");
    writers([]);
  };
  const switchTo = (sha: string, built: string) => {
    requireFact(/^sha256:[a-f0-9]{64}$/.test(built));
    requireFact(docker("image", "inspect", "--format", "{{.Id}}", built) === built);
    git("checkout", "--detach", "--no-overwrite-ignore", sha);
    docker("tag", built, alias);
  };
  const start = () => {
    owned(dir, id);
    writers([]);
    startTime = Date.now();
    run(...compose, "up", "-d", "--force-recreate", "--no-build", "--pull", "never", ...services);
  };
  const verify = async (want: Release, built: string) => {
    owned(dir, id);
    const ids = selected();
    writers(ids);
    await until(() => ids.every((cid) => docker("inspect", "-f", "{{.State.Health.Status}}", cid) === "healthy"), 120);
    const r = observe(false);
    requireFact(
      r.project === project &&
        r.role === current.role &&
        r.version === want.tag &&
        r.runningCommit === want.sha &&
        r.imageId === built,
    );
    const after = inspectDb(file, key, receipt?.fingerprint);
    verifyLedger(after);
    requireFact(
      !receipt || after.vaultRows >= (rollback && !returning ? rollback.backup.vaultRows : receipt.vaultRows),
    );
    owned(dir, id);
  };
  mkdirSync(folder, { mode: 0o700 });
  const advance = async (phase: Step) => {
    if (phase === "image") step = 2;
    if (phase === "hold") step = 3;
    if (phase === "switch") step = 4;
    if (phase === "verify") step = 5;
    announce(phase);
    switch (phase) {
      case "preflight": {
        requireFact(process.getuid?.() === 1000 && !existsSync(join(dir, "maintenance")));
        for (const path of [data, dir, backups, state, join(root, "secrets")])
          requireFact(realpathSync(path) === path && lstatSync(path).isDirectory());
        requireFact(
          !git("status", "--porcelain", "--untracked-files=all") && git("rev-parse", "HEAD") === previous.sha,
        );
        requireFact(git("rev-parse", `refs/tags/${previous.tag}^{commit}`) === previous.sha);
        const config = JSON.parse(run(...compose, "config", "--format", "json"));
        requireFact(config.secrets.argus_master_key.file === key && config.services.argus.image === alias);
        for (const name of services) {
          const volumes = config.services[name].volumes;
          requireFact(
            volumes.length === 2 &&
              volumes.every(
                (v: { type: string; source: string; target: string; read_only?: boolean }) =>
                  v.type === "bind" &&
                  !v.read_only &&
                  ((v.source === data && v.target === "/app/data") ||
                    (v.source === backups && v.target === "/app/backups")),
              ),
          );
        }
        requireFact(
          docker("context", "show") === "default" &&
            !process.env.DOCKER_HOST &&
            !process.env.COMPOSE_FILE &&
            !process.env.COMPOSE_PROFILES,
        );
        requireFact((statSync(backups).mode & 0o077) === 0 && statSync(backups).uid === 1000);
        const size =
          statSync(file).size + (existsSync(file + "-wal") ? statSync(file + "-wal").size : 0) + 16 * 1024 * 1024;
        const storage = docker("info", "--format", "{{.DockerRootDir}}");
        requireFact(storage.startsWith("/"));
        reserveSpace([
          [storage, 2 * 1024 ** 3],
          [root, 512 * 1024 ** 2],
          [data, 3 * size],
          [state, size],
          [backups, size],
        ]);
        writers(expected);
        verifyLedger(inspectDb(file, key));
        break;
      }
      case "prepare":
        if (rollback) {
          requireFact(
            rollback.project === project && rollback.to.sha === previous.sha && rollback.from.sha === target.sha,
          );
          verifyCopy(rollback.backup, key);
          image = rollback.image;
          requireFact(docker("image", "inspect", "--format", "{{.Id}}", image) === image);
          checkSource(
            target,
            git("rev-parse", `refs/tags/${target.tag}^{commit}`),
            JSON.parse(git("show", `${target.sha}:package.json`)).version,
            true,
          );
        } else
          try {
            fetchSource(target, previous);
          } catch (e) {
            if (e instanceof GitHubError) refusal = `${e.message}. Nothing was changed. Try again later.`;
            throw e;
          }
        break;
      case "approve":
        await approve();
        break;
      case "image": {
        if (rollback) break;
        try {
          image = await pullSigned(target, `argus-${project}:candidate-${id}`);
        } catch (e) {
          if (e instanceof ImageRefused) refusal = e.message;
          throw e;
        }
        break;
      }
      case "revalidate":
        requireFact(
          JSON.stringify(observe(portal)) === JSON.stringify(current) &&
            !git("status", "--porcelain", "--untracked-files=all"),
        );
        writers(expected);
        docker("tag", current.imageId, `argus-${project}:before-${id}`);
        break;
      case "hold":
        takeHold(dir, id);
        break;
      case "drain":
        await until(() => {
          const marker = owned(dir, id);
          if (!existsSync(join(marker, "drained")) || readFileSync(join(marker, "drained"), "utf8") !== id)
            return false;
          try {
            inspectDb(file, key);
            return true;
          } catch {
            return false;
          }
        });
        writers(expected);
        break;
      case "stop":
        stop(expected);
        break;
      case "snapshot":
        owned(dir, id);
        writers([]);
        receipt = snapshot(file, key, join(state, "backups", id));
        verifyCopy(receipt, key);
        break;
      case "switch":
        owned(dir, id);
        writers([]);
        switchTo(target.sha, image);
        break;
      case "start":
        if (rollback) {
          owned(dir, id);
          writers([]);
          restore(file, key, rollback.backup);
        }
        start();
        break;
      case "verify":
        await verify(target, image);
        break;
      case "stopCandidate":
        stop(selected());
        break;
      case "restore":
        owned(dir, id);
        writers([]);
        requireFact(receipt);
        restore(file, key, receipt);
        break;
      case "revert":
        owned(dir, id);
        writers([]);
        returning = true;
        switchTo(previous.sha, current.imageId);
        start();
        break;
      case "verifyOld":
        await verify(previous, current.imageId);
        break;
      case "release":
        releaseHold(dir, id);
        break;
      case "heartbeat": {
        const cid = selected().at(-1)!;
        const hostname = docker("inspect", "-f", "{{.Config.Hostname}}", cid);
        await until(() => {
          const db = new Database(file, { readonly: true, create: false });
          try {
            return (db.query("SELECT * FROM worker_heartbeats").all() as Beat[]).some((row) =>
              heartbeatMatches(row, split ? "worker" : "all", hostname, startTime),
            );
          } finally {
            db.close();
          }
        });
        break;
      }
      case "finish":
        if (!returning) {
          requireFact(receipt);
          atomic(join(state, "previous.json"), {
            from: previous,
            to: target,
            image: current.imageId,
            project,
            backup: receipt,
          });
        }
    }
  };
  const result = await cutover(advance);
  if (refusal) console.error(refusal);
  announce(
    result === "manual"
      ? "Manual recovery required. Do not retry or remove the maintenance hold."
      : refusal || result,
    result === "manual" ? "rollback-failed" : result,
  );
  return result;
}
