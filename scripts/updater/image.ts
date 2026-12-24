/**
 * The published image of a release: find it, check who signed it, and only then pull it.
 * Used by install.sh, the host updater and the release workflow. Bun built-ins only:
 * a customer host has no node_modules.
 *
 *   bun --no-env-file scripts/updater/image.ts pull <tag> <commit> <local name>
 *   bun --no-env-file scripts/updater/image.ts check <tag> <commit> <digest>
 */
import { Refused, type Release } from "./host";

/**
 * Installed versions look for exactly this signer. Renaming the repository, the organization or
 * release.yml makes every installed version refuse all later releases (docs/maintainer-release.md).
 */
const SIGNER_REPO = "griffin31-public/argus";
const SIGNER_WORKFLOW = `https://github.com/${SIGNER_REPO}/.github/workflows/release.yml`;
const SIGNER_ISSUER = "https://token.actions.githubusercontent.com";
const REGISTRY = "ghcr.io";
export const IMAGE = `${REGISTRY}/${SIGNER_REPO}`;
/** cosign v3.1.7. Pinned by digest because it decides what we trust: bump it by hand, after a review. */
export const COSIGN =
  "ghcr.io/sigstore/cosign/cosign@sha256:14c59b6bf8c81a92558aef3628978860e0ca4997797cff8d1bb363d61266134d";

/** A multi-architecture image, in either of the two formats registries use. */
const INDEX_TYPES =
  "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json";
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const PROXY_VARS = ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy"];
const MINUTE = 60_000;

/** Carries a message that is safe to show: never command output, which may hold local details. */
export class ImageRefused extends Refused {}

type Result = { ok: boolean; out: string; err: string };
export type ImageDeps = {
  docker: (args: string[], timeoutMs: number) => Result;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  env: Record<string, string | undefined>;
};

const hostDeps: ImageDeps = {
  docker(args, timeout) {
    const p = Bun.spawnSync(["docker", ...args], { stdout: "pipe", stderr: "pipe", timeout });
    return { ok: p.exitCode === 0, out: p.stdout.toString().trim(), err: p.stderr.toString() };
  },
  fetch: (url, init) => fetch(url, init),
  env: process.env,
};

function checkTarget({ tag, sha }: Release) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag) || !/^[a-f0-9]{40}$/.test(sha)) throw new ImageRefused("Not a release version.");
}

/** The digest the registry serves for a release tag. Not trusted until checkSignature accepts it. */
export async function findDigest(tag: string, deps: ImageDeps = hostDeps) {
  const init = () => ({ redirect: "error" as const, signal: AbortSignal.timeout(15_000) });
  let res: Response;
  try {
    const auth = await deps.fetch(`https://${REGISTRY}/token?scope=repository:${SIGNER_REPO}:pull`, init());
    const { token } = (await auth.json()) as { token?: string };
    if (!auth.ok || !token) throw Error("No registry token");
    res = await deps.fetch(`https://${REGISTRY}/v2/${SIGNER_REPO}/manifests/${tag}`, {
      ...init(),
      method: "HEAD",
      headers: { Authorization: `Bearer ${token}`, Accept: INDEX_TYPES },
    });
  } catch {
    throw new ImageRefused(`Couldn't reach ${REGISTRY} to find the image of ${tag}. Check the network and try again.`);
  }
  if (res.status === 404) throw new ImageRefused(`No published image for ${tag}.`);
  const digest = res.headers.get("docker-content-digest") ?? "";
  if (!res.ok || !DIGEST.test(digest)) throw new ImageRefused(`${REGISTRY} gave no usable answer for ${tag}.`);
  return digest;
}

/** cosign's arguments. Every one narrows what is accepted; the digest is what gets signed and pulled. */
export function signatureArgs(target: Release, digest: string) {
  return [
    "verify-attestation",
    "--type",
    "slsaprovenance1",
    "--certificate-oidc-issuer",
    SIGNER_ISSUER,
    "--certificate-identity",
    `${SIGNER_WORKFLOW}@refs/tags/${target.tag}`,
    "--certificate-github-workflow-repository",
    SIGNER_REPO,
    "--certificate-github-workflow-sha",
    target.sha,
    `${IMAGE}@${digest}`,
  ];
}

/** Refuse unless release.yml signed this digest, from this tag and this commit. */
export function checkSignature(target: Release, digest: string, deps: ImageDeps = hostDeps) {
  checkTarget(target);
  if (!DIGEST.test(digest)) throw new ImageRefused("Not an image digest.");
  if (!deps.docker(["image", "inspect", COSIGN], MINUTE).ok && !deps.docker(["pull", "-q", COSIGN], 10 * MINUTE).ok)
    throw new ImageRefused("Couldn't download the tool that checks signatures. Check the network and try again.");
  const proxies = PROXY_VARS.filter((name) => deps.env[name]).flatMap((name) => ["-e", name]);
  // No Docker socket, no mounts, nothing writable but its own cache.
  const sandbox = [
    ..."run --rm --pull never --read-only --cap-drop ALL --security-opt no-new-privileges --user 65532:65532".split(
      " ",
    ),
    ..."--tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m -e HOME=/tmp -e TUF_ROOT=/tmp/tuf".split(" "),
  ];
  const { ok, err } = deps.docker([...sandbox, ...proxies, COSIGN, ...signatureArgs(target, digest)], 3 * MINUTE);
  if (ok) return;
  // Only the wording depends on cosign's text. Any failure refuses the image.
  if (/no matching attestations|no signatures found/i.test(err))
    throw new ImageRefused(`The image of ${target.tag} isn't signed by the Argus release, so it wasn't installed.`);
  throw new ImageRefused(`Couldn't check the signature of ${target.tag}, so it wasn't installed. Try again later.`);
}

/** Pull the checked digest, give it a local name and return its image id. */
export async function pullSigned(target: Release, name: string, deps: ImageDeps = hostDeps) {
  checkTarget(target);
  const digest = await findDigest(target.tag, deps);
  checkSignature(target, digest, deps);
  const ref = `${IMAGE}@${digest}`;
  if (!deps.docker(["pull", "-q", ref], 30 * MINUTE).ok)
    throw new ImageRefused(`Couldn't download the image of ${target.tag}. Check the network and disk space.`);
  const seen = deps.docker(["image", "inspect", ref], MINUTE);
  const image = seen.ok ? JSON.parse(seen.out)[0] : undefined;
  const labels = image?.Config?.Labels ?? {};
  if (
    !DIGEST.test(image?.Id ?? "") ||
    labels["org.opencontainers.image.revision"] !== target.sha ||
    labels["org.opencontainers.image.version"] !== target.tag
  )
    throw new ImageRefused(`The image of ${target.tag} was built from something else, so it wasn't installed.`);
  if (!deps.docker(["tag", image.Id, name], MINUTE).ok) throw new ImageRefused("Couldn't name the downloaded image.");
  return image.Id as string;
}

if (import.meta.main) {
  const [cmd, tag = "", sha = "", last = ""] = process.argv.slice(2);
  try {
    if (cmd === "pull" && last) console.log(await pullSigned({ tag, sha }, last));
    else if (cmd === "check") checkSignature({ tag, sha }, last);
    else throw new ImageRefused("Use: image.ts pull <tag> <commit> <name> | check <tag> <commit> <digest>");
  } catch (e) {
    console.error(e instanceof ImageRefused ? e.message : "Couldn't check the image, so it wasn't installed.");
    process.exitCode = 1;
  }
}
