# Prepare and verify a source release

GitHub Releases are the distribution channel. CI builds, scans and tests an image without pushing it. A published Argus image is not a prerequisite. The installation resolver considers published stable versions, not the GitHub “latest” badge or local tags.

## During development

Keep changes under `[Unreleased]`. Do not advance the package version, stamp a heading, create a tag or publish a release as part of a feature change. Keep the [historical inputs](release-history.md) pinned. Never recreate missing releases.

## Qualify a route

`release/upgrade-paths.json` starts as `[]`. For an eligible target add an object with `from` and `to` set to exact stable tags and `layout` set to `stock-bind-v2`. Include only routes proven in a disposable Linux VM, not every version with compatible SQL. An older binary without this protocol needs the manual bridge. No automatic backport or implicit downgrade.

1. Use full Git history and synthetic data only. Rehearse a new checkout and two installations on one isolated daemon: distinct projects, loopback ports, keys and databases, with an integrated worker on one and a split worker on the other. Include a foreign legacy container name. Record peer IDs, mounts, image IDs and database markers before and after.
2. Verify `doctor`, local builds, nonempty persistent data and backups, sign-in, pending queue drain, scheduler resumption, a fresh heartbeat and a synthetic job. Restore the old database and verify decryption with its original key. Test both a direct skip and a single release step. Fail on any peer change.
3. Exercise incomplete history, moved tags, stopped watcher, stale and competing requests, missing key, storage exhaustion, stop failure, interrupted migration, bad health and post-open writes. Rehearse an interrupted restore on a disposable checkpoint. Require a fresh independent review of the exact candidate and rerun after any change. Do not qualify a route on mocks alone.

## Release day only

After authorization refresh the canonical remote with full history. Confirm branch and tag protections, a clean `origin/dev` and a new `release/vX.Y.Z` branch at that exact commit. Use the chosen bump or explicit numeric target. The preview must produce the intended version and a nonempty section.

```bash
bun run release prepare patch --dry-run
bun run release prepare patch
git diff -- package.json CHANGELOG.md
bun run typecheck && bun run lint && bun run build
bun test tests/ && CI=1 bun run e2e:app
```

Preparation writes only the two review files. Review and sign off the commit separately; promote through reviewed changes. Do not rerun prepare on main. Verify the actual approved main commit with `bun run release verify "$TAG"` and `bun run scripts/release-notes.ts "$TAG"`. Confirm the latest **push** run of `ci.yml` on that exact main tip succeeded, and that the tag and release do not exist. Only the authorized maintainer creates a single annotated tag at that SHA and pushes that exact tag after approval. Do not move tags to repair a release.

## Publication gate

The workflow validates the peeled tag, checkout, canonical repository, main tip, CI result, version and release history. Publication is deliberately **disabled**. Before enabling it in a separately approved change, configure and verify required reviewers on the protected `release` environment, assign that environment to `publish`, and change the hard-coded `validate.outputs.publication_enabled` from `"false"` to `"true"`. Never rely on an environment name alone. The single publisher rechecks evidence and uses `gh release create --verify-tag`; there is no image push. Prereleases and historical backfills are outside this workflow.

After publication independently compare the public Release, tag, full commit, notes and resolver output. Rehearse installation from that source in isolation. Release publication does not authorize deploying to an existing installation.
