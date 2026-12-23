import { expect, test } from "bun:test";
import { existsSync } from "node:fs";

async function exercise(faults: string[]) {
  expect(existsSync("scripts/updater/cutover.ts")).toBe(true);
  const { cutover } = await import("../scripts/updater/cutover");
  const events: string[] = [];
  const result = await cutover(async (step) => {
    events.push(step);
    if (faults.includes(step)) throw Error(step);
  });
  return { result, events };
}

test("verify before traffic, never restore on a post-open failure", async () => {
  expect((await exercise([])).events).toEqual([
    "preflight",
    "prepare",
    "approve",
    "image",
    "revalidate",
    "hold",
    "drain",
    "stop",
    "snapshot",
    "switch",
    "start",
    "verify",
    "release",
    "heartbeat",
    "finish",
  ]);
  for (const step of ["release", "heartbeat", "finish"]) {
    const { result, events } = await exercise([step]);
    expect(result).toBe("manual");
    expect(events).not.toContain("restore");
  }
});
test("unverified targets, drain and stop failures cannot reach database replacement", async () => {
  for (const step of ["preflight", "prepare", "approve", "image", "revalidate", "hold", "drain", "stop"]) {
    const { events, result } = await exercise([step]);
    expect(events).not.toContain("snapshot");
    expect(events).not.toContain("restore");
    if (step === "stop") expect(result).toBe("manual");
  }
});
test("recovery requires an uninterrupted hold and proof of stop; no restore before startup", async () => {
  for (const step of ["snapshot", "switch"]) {
    const { events, result } = await exercise([step]);
    expect(events).not.toContain("restore");
    expect(result).toBe("rolled-back");
  }
  for (const step of ["start", "verify"]) {
    const { events, result } = await exercise([step]);
    expect(result).toBe("rolled-back");
    expect(events.slice(-7)).toEqual([
      "stopCandidate",
      "restore",
      "revert",
      "verifyOld",
      "release",
      "heartbeat",
      "finish",
    ]);
    const broken = await exercise([step, "stopCandidate"]);
    expect(broken.result).toBe("manual");
    expect(broken.events).not.toContain("restore");
  }
});

test("the step that failed is reported first, then the one that failed while going back", async () => {
  const { cutover } = await import("../scripts/updater/cutover");
  const seen = async (...faults: string[]) => {
    const steps: string[] = [];
    await cutover(
      async (step) => {
        if (faults.includes(step)) throw Error(step);
      },
      (step) => steps.push(step),
    );
    return steps;
  };
  expect(await seen()).toEqual([]);
  expect(await seen("image")).toEqual(["image"]);
  expect(await seen("verify")).toEqual(["verify"]);
  expect(await seen("verify", "restore")).toEqual(["verify", "restore"]);
  expect(await seen("snapshot", "verifyOld")).toEqual(["snapshot", "verifyOld"]);
});

test("a step's reason is fixed words, never an error's own text", async () => {
  const { stepReason } = await import("../scripts/updater/apply");
  const { Refused } = await import("../scripts/updater/host");
  expect(stepReason("verify", Error("/srv/argus token=secret"))).toBe(
    "The version started but didn't pass its health and database checks.",
  );
  expect(stepReason("image", new Refused("No published image for v1.2.3."))).toBe("No published image for v1.2.3.");
});

test("a foreign writer, missing service, duplicate service or mismatched release cannot mutate anything", async () => {
  expect(existsSync("scripts/updater/host.ts")).toBe(true);
  const { checkWriters, checkSource, checkCapacity } = await import("../scripts/updater/host");
  const row = { Id: "a".repeat(64), Mounts: [{ Source: "/example/data", RW: true }] };
  expect(() => checkWriters([row], [row.Id], "/example/data")).not.toThrow();
  for (const rows of [
    [],
    [row, row],
    [row, { ...row, Id: "f".repeat(64) }],
    [row, { ...row, Id: "f".repeat(64), Mounts: [{ Source: "/example", RW: true }] }],
  ])
    expect(() => checkWriters(rows, [row.Id], "/example/data")).toThrow();
  const old = "b".repeat(40),
    next = "c".repeat(40);
  const release = { sha: next, tag: "v1.2.0" };
  expect(() => checkSource(release, old, "1.2.0", true)).toThrow();
  expect(() => checkSource(release, next, "1.2.1", true)).toThrow();
  expect(() => checkSource(release, next, "1.2.0", false)).toThrow();
  expect(() => checkSource(release, next, "1.2.0", true)).not.toThrow();
  expect(() =>
    checkCapacity([
      { dev: 1, free: 100, need: 60 },
      { dev: 1, free: 100, need: 60 },
    ]),
  ).toThrow();
  expect(() =>
    checkCapacity([
      { dev: 1, free: 100, need: 60 },
      { dev: 2, free: 100, need: 60 },
    ]),
  ).not.toThrow();
});

test("only exact project services and a fresh role-specific heartbeat can attest to the new build", async () => {
  expect(existsSync("scripts/updater/apply.ts")).toBe(true);
  const { validateServices, heartbeatMatches } = await import("../scripts/updater/apply");
  const row = {
    Id: "a".repeat(64),
    Config: {
      Labels: {
        "com.docker.compose.project": "blue",
        "com.docker.compose.service": "argus",
        "com.docker.compose.project.config_files": "/blue/docker-compose.yml",
      },
    },
    State: { Running: true },
  };
  expect(validateServices([row], "blue", "/blue", ["argus"])).toEqual([row.Id]);
  expect(() => validateServices([row], "green", "/blue", ["argus"])).toThrow();
  expect(() => validateServices([row, row], "blue", "/blue", ["argus"])).toThrow();
  const start = Date.now() - 3000;
  const beat = {
    started_at: new Date(start + 100).toISOString(),
    seen_at: new Date().toISOString(),
    role: "worker",
    hostname: "split",
  };
  expect(heartbeatMatches(beat, "worker", "split", start)).toBe(true);
  expect(heartbeatMatches(beat, "all", "split", start)).toBe(false);
  expect(heartbeatMatches(beat, "worker", "other", start)).toBe(false);
  expect(heartbeatMatches(beat, "worker", "split", start + 500)).toBe(false);
});

test("hold is exclusive and owned; a mismatched owner cannot release it", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(tmpdir() + "/argus-owner-");
  expect(existsSync("scripts/updater/apply.ts")).toBe(true);
  const { takeHold, releaseHold } = await import("../scripts/updater/apply");
  const id = "3".repeat(32);
  takeHold(dir, id);
  expect(() => takeHold(dir, id)).toThrow();
  expect(() => releaseHold(dir, "4".repeat(32))).toThrow();
  expect(existsSync(`${dir}/maintenance`)).toBe(true);
  releaseHold(dir, id);
  expect(existsSync(`${dir}/maintenance`)).toBe(false);
});
