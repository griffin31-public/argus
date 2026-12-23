# Prepare and verify a release

GitHub Releases are the distribution channel, and each one has a signed image at `ghcr.io/griffin31-public/argus:<tag>`. New installations and managed updates run that image only after checking its signature. CI builds, scans and tests an image without pushing it; only the release workflow publishes. The installation resolver considers published stable versions, not the GitHub “latest” badge or local tags.

## During development

Keep changes under `[Unreleased]`. Do not advance the package version, stamp a heading, create a tag or publish a release as part of a feature change. Keep the [historical inputs](release-history.md) pinned. Never recreate missing releases.

## Qualify a route

From a clean, reviewed checkout with full history and the published source tags, run the rehearsal on a Mac with Colima, Git and OpenSSL. Pass the target first, then the starting tags in descending order, including intervening releases:

```bash
bash tests/qualification/qualify.sh v0.9.1 v0.9.0 v0.8.1
```

The runner creates and deletes a separate Colima profile without host mounts, port forwarding or changes to your Docker context. The disposable owner (UID 1000) has Docker access but no sudo. The guest installs Bun, jq and the source release's systemd watcher templates. Only the rehearsal processes and guest watcher see the Git and API host overrides. For the portal test, a guest-only layer adds the temporary public CA to the source image. Its proxy answers only GitHub API connections locally. The mirror reads the manifest from the candidate commit. No production code selects a mirror or trusts that CA. Never run the guest scripts directly on an installation.

The first pass creates a provisional version, manifest and simulated squash commit **inside the VM only**. A successful run is evidence for review, not approval. After review, repeat with the actual stamped tree and exact routes. Record the input SHA, tree, simulated main SHA, source tags, each result and any missing coverage. The simulated commit is not the eventual public commit. Verify the public tag and release separately.

The runner tests a private (umask 077) build, then each source from main with an integrated worker and detached HEAD with a separate worker. It interrupts a build, upgrades, restores the previous version interactively and forces a health failure. It then calls the portal's authenticated Update now endpoint, checks stale approval rejection and verifies that the systemd watcher completes the approved update. This tests the API, not a browser click. Verify the remaining failure cases below separately. Do not list a route after a partial run, a failed recovery or a CLI-only rehearsal.

The rehearsal's simulated commit is never signed. It covers starting versions whose updater builds locally. A starting version that checks signatures refuses the simulated target, which is correct; rehearse that route against a published, signed release in a disposable VM.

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
4. Approve the release workflow's `publish` job. It signs the image, checks it, and creates the GitHub Release. Never create the Release by hand: without the signed image, no version that checks signatures can install it. For reference, the workflow creates it with:

   ```bash
   bun run scripts/release-notes.ts "$TAG" > notes.md
   gh release create "$TAG" --verify-tag --title "$TAG" --notes-file notes.md
   ```

   Generate the notes from a checkout of that tag, so the package version matches.
5. Merge `main` back into `dev`, in its own pull request. The squash in step 2 makes a commit that `dev` doesn't have, so without this step the next release pull request conflicts. On a branch from `dev`:

   ```bash
   git fetch origin dev main
   git log --format='%T %h %s' origin/dev | grep "$(git log -1 --format=%T origin/main)"
   git merge -s ours --signoff -m "chore: merge main back into dev" origin/main
   ```

   Go on to the merge only if the `grep` finds a commit: it means `dev` already has everything on `main`, so keeping `dev`'s side is safe. If it finds nothing, `main` got a change of its own; merge without `-s ours` and resolve it. Merge this pull request with **Create a merge commit**. A squash drops the link to `main` and the conflicts stay.

## Publication gate

The workflow validates the peeled tag, checkout, canonical repository, main tip, CI result, version and release history. Publication is **on**. It depends on these GitHub settings, so check them before each release:

1. The `release` environment has required reviewers and allows only tags that match `v*.*.*`. The `publish` job already names it; never rely on the name alone.
2. The repository rules allow only admins to create tags.
3. The `argus` package is public, linked to this repository, and writable by its Actions.
4. The Actions policy allows `actions/attest` and the `docker/*` actions.

To stop publishing, set the hard-coded `validate.outputs.publication_enabled` in `release.yml` to `"false"`. The workflow then only validates.

`build` builds both architectures without a shared cache and without signing rights. After the approval, `publish` rechecks the evidence, signs the image, checks it with the installer's own code, runs `gh release create --verify-tag`, and moves `latest` last. If a step fails before the Release is created, nobody is offered the version, and the failed job can be run again. After the Release exists the job refuses to run again. If only the last step failed, point `latest` at the release by hand: `docker buildx imagetools create -t ghcr.io/griffin31-public/argus:latest ghcr.io/griffin31-public/argus:$TAG`.

**Never rename the repository, the organization or `release.yml`.** Every installed version accepts only images signed under those exact names, so a rename strands all of them on their current version.

The signature checker (cosign) is pinned by digest in `scripts/updater/image.ts`. Dependabot can't see it: bump it by hand and try it against a published release.

Prereleases and historical backfills are outside this workflow.

After publication independently compare the public Release, tag, full commit, notes and resolver output. Rehearse installation from that source in isolation. Release publication does not authorize deploying to an existing installation.
