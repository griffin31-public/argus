import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UPDATE_REPO } from "../src/services/update/release-source";
import {
  checkSignature,
  COSIGN,
  findDigest,
  IMAGE,
  ImageRefused,
  pullSigned,
  type ImageDeps,
} from "../scripts/updater/image";

const target = { tag: "v1.2.3", sha: "a".repeat(40) };
const DIGEST = "sha256:" + "d".repeat(64);
const ID = "sha256:" + "e".repeat(64);
const labels = { "org.opencontainers.image.revision": target.sha, "org.opencontainers.image.version": target.tag };
/** What the signature says. A real cosign compares its flags with this. */
const signed = {
  identity: "https://github.com/griffin31-public/argus/.github/workflows/release.yml@refs/tags/v1.2.3",
  issuer: "https://token.actions.githubusercontent.com",
  sha: target.sha,
  digest: DIGEST,
};

type World = {
  signature?: typeof signed | null;
  labels?: Record<string, string>;
  served?: string;
  status?: number;
  offline?: boolean;
  cosignError?: string;
  failPull?: string;
  env?: Record<string, string>;
};
function world(w: World = {}) {
  const calls: string[][] = [];
  const signature = w.signature === undefined ? signed : w.signature;
  const deps: ImageDeps = {
    env: w.env ?? {},
    fetch: async (url) => {
      if (w.offline) throw new TypeError("network down: 10.1.2.3");
      if (url.includes("/token?")) return Response.json({ token: "anonymous" });
      return new Response(null, {
        status: w.status ?? 200,
        headers: { "docker-content-digest": w.served ?? DIGEST },
      });
    },
    docker: (args) => {
      calls.push(args);
      const no = (err: string) => ({ ok: false, out: "", err });
      const yes = (out = "") => ({ ok: true, out, err: "" });
      if (args[0] === "run") {
        if (w.cosignError) return no(w.cosignError);
        const flag = (name: string) => args[args.indexOf(name) + 1];
        const matches =
          signature &&
          flag("--certificate-identity") === signature.identity &&
          flag("--certificate-oidc-issuer") === signature.issuer &&
          flag("--certificate-github-workflow-sha") === signature.sha &&
          args.at(-1) === `${IMAGE}@${signature.digest}`;
        return matches ? yes() : no("Error: no matching attestations: secret-looking detail");
      }
      if (args[0] === "pull") return w.failPull === args.at(-1) ? no("denied") : yes();
      if (args[0] === "image" && args.at(-1) === COSIGN) return w.failPull === COSIGN ? no("missing") : yes("[]");
      if (args[0] === "image") return yes(JSON.stringify([{ Id: ID, Config: { Labels: w.labels ?? labels } }]));
      return yes();
    },
  };
  return { deps, calls, pulled: () => calls.some((c) => c[0] === "pull" && c.at(-1)!.startsWith(IMAGE + "@")) };
}
async function refusal(w: ReturnType<typeof world>) {
  const error = await pullSigned(target, "argus-blue:candidate", w.deps).then(
    () => undefined,
    (e) => e,
  );
  expect(error).toBeInstanceOf(ImageRefused);
  expect(w.calls.some((c) => c[0] === "tag")).toBe(false);
  return (error as Error).message;
}

describe("signed release image", () => {
  test("a correctly signed image is checked before it is pulled, by digest", async () => {
    const w = world();
    expect(await pullSigned(target, "argus-blue:candidate", w.deps)).toBe(ID);
    const at = (cmd: string, last: string) => w.calls.findIndex((c) => c[0] === cmd && c.at(-1) === last);
    const ref = `${IMAGE}@${DIGEST}`;
    expect(at("run", ref)).toBeGreaterThanOrEqual(0);
    expect(at("pull", ref)).toBeGreaterThan(at("run", ref));
    expect(w.calls.at(-1)).toEqual(["tag", ID, "argus-blue:candidate"]);
  });

  test("unsigned, changed or foreign images are refused before any download", async () => {
    const cases: Record<string, World> = {
      unsigned: { signature: null },
      "changed after signing": { served: "sha256:" + "f".repeat(64) },
      "another repository": { signature: { ...signed, identity: signed.identity.replace("griffin31-public", "evil") } },
      "another workflow": { signature: { ...signed, identity: signed.identity.replace("release.yml", "ci.yml") } },
      "a branch, not a tag": {
        signature: { ...signed, identity: signed.identity.replace("tags/v1.2.3", "heads/main") },
      },
      "another version": { signature: { ...signed, identity: signed.identity.replace("v1.2.3", "v1.2.2") } },
      "another commit": { signature: { ...signed, sha: "b".repeat(40) } },
      "another issuer": { signature: { ...signed, issuer: "https://accounts.example.com" } },
    };
    for (const [name, state] of Object.entries(cases)) {
      const w = world(state);
      expect(await refusal(w), name).toBe(
        "The image of v1.2.3 isn't signed by the Argus release, so it wasn't installed.",
      );
      expect(w.pulled(), name).toBe(false);
    }
  });

  test("an unreachable registry or Sigstore refuses with a clear message and no internal details", async () => {
    expect(await refusal(world({ offline: true }))).toMatch(/^Couldn't reach ghcr\.io/);
    expect(await refusal(world({ status: 404 }))).toBe("No published image for v1.2.3.");
    expect(await refusal(world({ status: 500 }))).toMatch(/no usable answer/);
    expect(await refusal(world({ served: "latest" }))).toMatch(/no usable answer/);
    expect(await refusal(world({ failPull: COSIGN }))).toMatch(/tool that checks signatures/);
    expect(await refusal(world({ cosignError: "updating to TUF remote mirror: 10.1.2.3" }))).toBe(
      "Couldn't check the signature of v1.2.3, so it wasn't installed. Try again later.",
    );
    expect(await refusal(world({ failPull: `${IMAGE}@${DIGEST}` }))).toMatch(/Couldn't download/);
  });

  test("a signed image with the wrong labels never gets a local name", async () => {
    for (const wrong of [{}, { ...labels, "org.opencontainers.image.revision": "b".repeat(40) }])
      expect(await refusal(world({ labels: wrong }))).toMatch(/built from something else/);
  });

  test("malformed versions, commits and digests never reach Docker", async () => {
    const w = world();
    for (const bad of [
      { ...target, tag: "latest" },
      { ...target, tag: "v1.2.3 --insecure" },
      { ...target, sha: "main" },
    ])
      await expect(pullSigned(bad, "x", w.deps)).rejects.toBeInstanceOf(ImageRefused);
    expect(() => checkSignature(target, "latest", w.deps)).toThrow(ImageRefused);
    expect(w.calls).toEqual([]);
  });

  test("the checker is pinned, sandboxed and only given proxy settings that exist", async () => {
    const w = world({ env: { HTTPS_PROXY: "http://proxy", ARGUS_MASTER_KEY: "secret" } });
    checkSignature(target, DIGEST, w.deps);
    const cmd = w.calls.find((c) => c[0] === "run")!;
    // Dropping any of these would accept more than the release workflow's own signature.
    expect(cmd.slice(cmd.indexOf(COSIGN) + 1)).toEqual([
      "verify-attestation",
      "--type",
      "slsaprovenance1",
      "--certificate-oidc-issuer",
      signed.issuer,
      "--certificate-identity",
      signed.identity,
      "--certificate-github-workflow-repository",
      "griffin31-public/argus",
      "--certificate-github-workflow-sha",
      target.sha,
      `${IMAGE}@${DIGEST}`,
    ]);
    expect(COSIGN).toMatch(/^ghcr\.io\/sigstore\/cosign\/cosign@sha256:[a-f0-9]{64}$/);
    for (const flag of ["--read-only", "no-new-privileges", "65532:65532"]) expect(cmd).toContain(flag);
    expect(cmd).toContain("HTTPS_PROXY");
    expect(cmd.join(" ")).not.toMatch(
      /docker\.sock|--volume| -v |--mount|--privileged|MASTER_KEY|regexp|insecure|NO_PROXY/,
    );
  });

  test("asks the registry only for this release", async () => {
    const seen: string[] = [];
    const { deps } = world();
    await findDigest("v1.2.3", { ...deps, fetch: (url, init) => (seen.push(url), deps.fetch(url, init)) });
    expect(seen.at(-1)).toBe("https://ghcr.io/v2/griffin31-public/argus/manifests/v1.2.3");
  });
});

test("the signer installed versions look for is the workflow that signs", () => {
  // Installed versions carry this name. If this fails, a rename would strand every one of them.
  expect(UPDATE_REPO).toBe("griffin31-public/argus");
  expect(IMAGE).toBe("ghcr.io/griffin31-public/argus");
  expect(readFileSync(".github/workflows/release.yml", "utf8")).toContain("uses: actions/attest@");
});

test("the cosign version Dependabot watches is the one that checks signatures", () => {
  // Fails on Dependabot's cosign pull request: review the new version, then update COSIGN by hand.
  const watched = /^FROM (\S+):(v[\d.]+)(@sha256:[a-f0-9]{64})$/m.exec(readFileSync(".github/cosign/Dockerfile", "utf8"));
  expect(`${watched?.[1]}${watched?.[3]}`).toBe(COSIGN);
  expect(readFileSync("scripts/updater/image.ts", "utf8")).toContain(`cosign ${watched?.[2]}.`);
});

test("every workflow action is pinned to a commit, with its version in a comment", () => {
  // A version tag can be moved to other code by whoever owns the action.
  const uses = [...new Bun.Glob("*.{yml,yaml}").scanSync(".github/workflows")].flatMap((file) =>
    readFileSync(join(".github/workflows", file), "utf8")
      .split("\n")
      .filter((line) => /^\s*(- )?uses:/.test(line)),
  );
  expect(uses.length).toBeGreaterThan(0);
  expect(uses.filter((line) => !/uses: [\w./-]+@[a-f0-9]{40} # v\d+\.\d+\.\d+$/.test(line))).toEqual([]);
});

describe("installer", () => {
  function pull(bunExit: number) {
    const bin = mkdtempSync(join(tmpdir(), "argus-bin-"));
    try {
      for (const [name, body] of [
        ["bun", `echo "bun $*" >> "$LOG"; exit ${bunExit}`],
        ["docker", 'echo "docker $*" >> "$LOG"'],
        ["git", `echo ${target.sha}`],
      ]) {
        writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
        chmodSync(join(bin, name), 0o755);
      }
      const script = readFileSync("install.sh", "utf8");
      const body = script.slice(script.indexOf("pull_image() {"), script.indexOf("build_image() {"));
      writeFileSync(join(bin, "log"), "");
      const p = Bun.spawnSync(
        [
          "bash",
          "-euo",
          "pipefail",
          "-c",
          `say(){ :; }; die(){ exit 19; }; VERIFIED_TAG=v1.2.3 IMAGE=argus-blue:local; ${body} pull_image; echo started`,
        ],
        { env: { PATH: `${bin}:/usr/bin:/bin`, LOG: join(bin, "log") } },
      );
      return { code: p.exitCode, out: p.stdout.toString(), log: readFileSync(join(bin, "log"), "utf8") };
    } finally {
      rmSync(bin, { recursive: true });
    }
  }
  test("installs the checked image under the project's own name", () => {
    const { code, log } = pull(0);
    expect(code).toBe(0);
    expect(log).toBe(`bun --no-env-file scripts/updater/image.ts pull v1.2.3 ${target.sha} argus-blue:local\n`);
  });
  test("a refused image stops the install and never falls back to a build", () => {
    const { code, out, log } = pull(1);
    expect(code).toBe(19);
    expect(out).toBe("");
    expect(log).not.toContain("docker");
    const body = readFileSync("install.sh", "utf8");
    expect(body.match(/^\s+build_image$/gm)).toHaveLength(1);
    expect(body.indexOf("    build_image\n  else\n    pull_image")).toBeGreaterThan(0);
  });
});
