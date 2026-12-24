# Prepare and verify a release

GitHub Releases are the distribution channel, and each one has a signed image at `ghcr.io/griffin31-public/argus:<tag>`. New installations and managed updates run that image only after checking its signature. CI builds, scans and tests an image without pushing it; only the release workflow publishes. Each release carries `update.json`, built from the tagged commit by `scripts/release-file.ts`: installs read it instead of GitHub's API. The portal, `./install.sh` and `./install.sh update` follow the release marked **latest** on GitHub, so a new release is published without that mark, tested, and only then offered.

## During development

Keep changes under `[Unreleased]`. Do not advance the package version, stamp a heading, create a tag or publish a release as part of a feature change. Keep the [historical inputs](release-history.md) pinned. Never recreate missing releases.

## Qualify a route

From a clean, reviewed checkout with full history and the published source tags, run the rehearsal on a Mac with Colima, Git and OpenSSL. Pass the target first, then the starting tags in descending order, including intervening releases:

```bash
bash tests/qualification/qualify.sh v0.9.1 v0.9.0 v0.8.1
```

The runner creates and deletes a separate Colima profile without host mounts, port forwarding or changes to your Docker context. The disposable owner (UID 1000) has Docker access but no sudo. The guest installs Bun, jq and the source release's systemd watcher templates. Only the rehearsal processes and guest watcher see the Git and API host overrides. For the portal test, a guest-only layer adds the temporary public CA to the source image. Its proxy answers only GitHub API connections locally. The mirror reads the manifest from the candidate commit, and serves `update.json` the way a release does. No production code selects a mirror or trusts that CA. Never run the guest scripts directly on an installation.

The first pass creates a provisional version, manifest and simulated squash commit **inside the VM only**. A successful run is evidence for review, not approval. After review, repeat with the actual stamped tree and exact routes. Record the input SHA, tree, simulated main SHA, source tags, each result and any missing coverage. The simulated commit is not the eventual public commit. Verify the public tag and release separately.

The runner tests a private (umask 077) build, then each source from main with an integrated worker and detached HEAD with a separate worker. It interrupts a build or an image download, upgrades, restores the previous version interactively and forces a health failure. It then calls the portal's authenticated Update now endpoint, checks stale approval rejection, stops the new version halfway through an approved update and expects a rollback, and verifies that the systemd watcher completes the next approved update. From v0.9.3 it also checks that the portal gives the reason an update stopped, that the log downloads, and that neither holds a secret. This tests the API, not a browser click. Verify the remaining failure cases below separately. Do not list a route after a partial run, a failed recovery or a CLI-only rehearsal.

A starting version from v0.9.2 on installs and updates only to signed images. For those the guest also stands in for `ghcr.io`, for its own Docker only:

- A published starting version is installed from its real image, copied byte for byte, and cosign checks its real signature. The runner also asks cosign about that image with another commit and expects a refusal.
- Only `release.yml` can sign, so nobody signs the simulated target. The guest builds it as `release.yml` does, and `tests/qualification/docker.sh` answers cosign's question for that one image. It accepts only the exact question the updater asks. Before it says yes, the runner tries the update with an unsigned image and with one signed for another commit: both must be refused with nothing changed.
- A starting version that isn't published yet is built in the guest too, and the runner says so. This rehearses a new updater before its first release: tag it in a scratch clone, never in the real repository.

A signed image always reports the branch `HEAD`, also when the server follows `main`. The mirror never refuses a request and the target's signature is a stand-in, so a passing rehearsal doesn't replace [the test of the published release](#test-the-published-release).

`release/upgrade-paths.json` starts as `[]`. For an eligible target add an object with `from` and `to` set to exact stable tags and `layout` set to `stock-bind-v2`. Include only routes proven in a disposable Linux VM, not every version with compatible SQL. An older binary without this protocol needs the manual bridge. No automatic backport or implicit downgrade.

1. Use full Git history and synthetic data only. Rehearse a new checkout and two installations on one isolated daemon: distinct projects, loopback ports, keys and databases, with an integrated worker on one and a split worker on the other. Include a foreign legacy container name. Record peer IDs, mounts, image IDs and database markers before and after.
2. Verify `doctor`, local builds, nonempty persistent data and backups, sign-in, pending queue drain, scheduler resumption, a fresh heartbeat and a synthetic job. Restore the old database and verify decryption with its original key. Test both a direct skip and a single release step. Fail on any peer change.
3. Exercise incomplete history, moved tags, stopped watcher, stale and competing requests, missing key, storage exhaustion, stop failure, interrupted migration, bad health and post-open writes. Rehearse an interrupted restore on a disposable checkpoint. Require a fresh independent review of the exact candidate and rerun after any change. Do not qualify a route on mocks alone.

## Release day only

After authorization refresh the canonical remote with full history and confirm `origin/dev` is correct, up to date and green. Releases go from `dev` itself; there are no release branches.

1. On a branch from `dev`, stamp the version. Use the chosen bump or explicit numeric target; the preview must produce the intended version and a nonempty section. Also update the version in `docs/INDEX.md`.

   ```bash
   bun run release prepare patch --dry-run
   bun run release prepare patch
   git diff -- package.json CHANGELOG.md
   bun run typecheck && bun run lint && bun run build
   bun test tests/ && CI=1 bun run e2e:app
   ```

   Preparation writes only the two review files. Sign off the commit and merge it into `dev` through a reviewed pull request. Do not rerun prepare on `main`.
2. Open one pull request with `dev` as its head and `main` as its base, and squash it once its checks pass.
3. Verify the merged main commit with `bun run release verify "$TAG"`. Confirm the latest **push** run of `ci.yml` on that exact main tip succeeded, and that the tag and release do not exist. Only the authorized maintainer creates a single annotated tag at that SHA and pushes that exact tag. Do not move tags to repair a release.
4. Approve the release workflow's `publish` job. It signs the image, checks it, and creates the GitHub Release with `update.json`, not marked latest. Never create the Release by hand: without the signed image, no version that checks signatures can install it. For reference, the workflow creates it with:

   ```bash
   bun run scripts/release-notes.ts "$TAG" > notes.md
   bun run --silent scripts/release-file.ts "$TAG" > update.json
   gh release create "$TAG" update.json --verify-tag --latest=false --title "$TAG" --notes-file notes.md
   ```

   Generate the notes from a checkout of that tag, so the package version matches.
5. [Test the published release](#test-the-published-release). If everything passes, approve the workflow's `offer` job: it marks the release as latest, checks that the public link now returns it, and points the image's `latest` at it. If anything fails, reject the job. The version stays published but isn't offered; fix it in the next version. No other release can start while the job waits.
6. Merge `main` back into `dev`, in its own pull request. The squash in step 2 makes a commit that `dev` doesn't have, so without this step the next release pull request conflicts. On a branch from `dev`:

   ```bash
   git fetch origin dev main
   git log --format='%T %h %s' origin/dev | grep "$(git log -1 --format=%T origin/main)"
   git merge -s ours --signoff -m "chore: merge main back into dev" origin/main
   ```

   Go on to the merge only if the `grep` finds a commit: it means `dev` already has everything on `main`, so keeping `dev`'s side is safe. If it finds nothing, `main` got a change of its own; merge without `-s ours` and resolve it. Merge this pull request with **Create a merge commit**. A squash drops the link to `main` and the conflicts stay.

## Test the published release

The rehearsal runs against a local mirror. This test uses GitHub, the image registry and the signatures as a customer does. Use a disposable Linux VM with Docker, never an existing installation, and set `TAG` to the new release and `FROM` to each version listed for it in `release/upgrade-paths.json`.

1. Block GitHub's API, so the test fails if anything still needs it: `echo "0.0.0.0 api.github.com" | sudo tee -a /etc/hosts`. Only v0.9.2 still uses the API; leave it open there.
2. Install `FROM` with the steps in [INSTALL.md](../INSTALL.md#install), but check out its commit without the resolver line and end with `./install.sh --version "$FROM"`. v0.9.2 doesn't know `--version` and installs only while it is the newest published release, so prepare that server before approving `publish`. Sign in and create a job.
3. Run `./install.sh update --version "$TAG"` (v0.9.2: `./install.sh update`). Check the version in the portal, the job and its history. Then run `./install.sh rollback` and check them again.
4. In another empty VM, with the API blocked, install the new release with `./install.sh --version "$TAG"` and sign in.
5. After approving `offer`, press **Check now** and **Update now** once in the portal of the rolled-back install. This is the one part that needs the latest mark.

Installs on v0.9.2 and older look for the highest published version themselves, so they see a new release as soon as it is published, before the `offer` job.

## Publication gate

The workflow validates the peeled tag, checkout, canonical repository, main tip, CI result, version and release history. Publication is **on**. It depends on these GitHub settings, so check them before each release:

1. The `release` environment has required reviewers and allows only tags that match `v*.*.*`. The `publish` and `offer` jobs already name it; never rely on the name alone.
2. The repository rules allow only admins to create tags.
3. The `argus` package is public, linked to this repository, and writable by its Actions.
4. The Actions policy allows `actions/attest` and the `docker/*` actions.

To stop publishing, set the hard-coded `validate.outputs.publication_enabled` in `release.yml` to `"false"`. The workflow then only validates.

`build` builds both architectures without a shared cache and without signing rights. After the approval, `publish` rechecks the evidence, signs the image, checks it with the installer's own code and runs `gh release create --verify-tag`. If a step fails before the Release is created, nobody is offered the version, and the failed job can be run again. After the Release exists the job refuses to run again. `offer` waits for its own approval in the same environment and can be run again if it fails.

**Never rename the repository, the organization or `release.yml`.** Every installed version accepts only images signed under those exact names, so a rename strands all of them on their current version.

The signature checker (cosign) is pinned by digest in `scripts/updater/image.ts`. Dependabot can't read that file, so it watches the same version in `.github/cosign/Dockerfile` and opens a pull request when a new one is out. The tests in that pull request fail on purpose: read what changed in cosign, put the new digest and version in `image.ts` too, and try it against a published release before merging.

Every action in `.github/workflows/` is pinned to a commit, with its version in a comment. Dependabot updates both.

Prereleases and historical backfills are outside this workflow.

After publication independently compare the public Release, tag, full commit, notes and resolver output. Rehearse installation from that source in isolation. Release publication does not authorize deploying to an existing installation.
