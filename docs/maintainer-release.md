# Prepare and verify a source release

GitHub Releases are the distribution channel. CI builds, scans and tests an image without pushing it. A published Argus image is not a prerequisite. The installation resolver considers published stable versions, not the GitHub “latest” badge or local tags.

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
4. Create the GitHub Release by hand while publication stays disabled (below). Installations only see published Releases, never bare tags:

   ```bash
   bun run scripts/release-notes.ts "$TAG" > notes.md
   gh release create "$TAG" --verify-tag --title "$TAG" --notes-file notes.md
   ```

   Generate the notes from a checkout of that tag, so the package version matches.

## Publication gate

The workflow validates the peeled tag, checkout, canonical repository, main tip, CI result, version and release history. Publication is deliberately **disabled**, so the workflow only validates and the Release is created by hand (step 4 above). Before enabling it in a separately approved change, configure and verify required reviewers on the protected `release` environment, assign that environment to `publish`, and change the hard-coded `validate.outputs.publication_enabled` from `"false"` to `"true"`. Never rely on an environment name alone. The single publisher rechecks evidence and uses `gh release create --verify-tag`; there is no image push. Prereleases and historical backfills are outside this workflow.

After publication independently compare the public Release, tag, full commit, notes and resolver output. Rehearse installation from that source in isolation. Release publication does not authorize deploying to an existing installation.
