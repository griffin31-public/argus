# Installing Argus

Argus runs in Docker from a signed release image, or directly from source with Bun. The installer checks the signature before it downloads or starts the image.

## Requirements

For the standard installer use Linux, Bash, Git, curl, jq 1.6+, OpenSSL, Docker with Compose v2, and [Bun](https://bun.sh) (tested with 1.4.0). Intel/AMD and ARM 64-bit servers are supported. The host resolver uses only Bun built-ins and repository code. Building from source instead needs at least 2 GB free RAM.

Install as the user with id 1000 (`id -u` shows yours). Argus runs for any user, but only that one can update it later. See [The user with id 1000](#the-user-with-id-1000).

The server needs outbound HTTPS to `github.com`, `release-assets.githubusercontent.com`, `ghcr.io`, `pkg-containers.githubusercontent.com` (image downloads) and `tuf-repo-cdn.sigstore.dev` (the public keys behind the signatures). Behind a proxy, set `HTTPS_PROXY` for the installer and configure Docker's own proxy for the download. The signature is checked inside a container, so a proxy on `127.0.0.1` doesn't work: use an address containers can reach.

## Install

**New installations only.** Existing database, volume or key? Start with the [manual bridge](#manual-bridge), not a fresh bootstrap. Give each installation its own checkout, Compose project, port, key and data. Avoid overrides and synced folders. The default network binding is loopback.

Review a stable [GitHub Release](https://github.com/griffin31-public/argus/releases) and its full source commit independently. Set `TAG` and `SHA` in Bash to those exact values. Use this procedure only for releases containing the new installer. Older releases have different instructions and do not gain these checks retroactively.

```bash
( set -euo pipefail
: "${TAG:?review the exact stable release tag first}" "${SHA:?review its full source commit first}"
[[ $TAG =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && $SHA =~ ^[a-f0-9]{40}$ ]]
repo=griffin31-public/argus
curl -fsSL --max-time 30 "https://github.com/$repo/releases/download/$TAG/update.json" |
 jq -e --arg t "$TAG" --arg s "$SHA" '.tag==$t and .sha==$s' >/dev/null
test ! -e argus
git clone --no-checkout "https://github.com/$repo.git" argus
cd argus
test "$(git rev-parse --verify "refs/tags/$TAG^{commit}")" = "$SHA"
git merge-base --is-ancestor "$SHA" origin/main
git checkout --detach "$SHA"
jq -e --arg v "${TAG#v}" '.version==$v' package.json >/dev/null
bun --no-env-file scripts/updater/resolve.ts | jq -e --arg t "$TAG" --arg s "$SHA" '.tag==$t and .sha==$s' >/dev/null
./install.sh
)
```

This verifies the published record, peeled tag, ancestry and package before running release code. The resolver confirms the highest published stable version and commit. If it changed or GitHub is unavailable, stop and review again. These steps don't use GitHub's API, so its hourly limit for requests without an account doesn't affect them. A hash check does not authenticate a compromised upstream.

`./install.sh` prepares `.env`, private key and password files, `data` and `backups`, checks the signature of the release image, downloads it, starts the selected services and waits for health. For two installs, set distinct `COMPOSE_PROJECT_NAME` and `PORT` in each checkout's `.env` **before** starting. Set `ARGUS_PROCESS_ROLE=web` for the separate worker. `./install.sh --no-start` prepares files only. `./install.sh --edge` is development-only: it builds the checked-out source without release or signature verification. Never use it to upgrade data.

If the signature can't be checked, for any reason, nothing is installed. There is no automatic fallback to a local build.

### Check an image yourself

Every release image is signed by this repository's release workflow through [Sigstore](https://www.sigstore.dev/). The signature names the release tag and the source commit. With `TAG` and `SHA` set as above and [cosign](https://docs.sigstore.dev/cosign/system_config/installation/) 3:

```bash
cosign verify-attestation --type slsaprovenance1 \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity "https://github.com/griffin31-public/argus/.github/workflows/release.yml@refs/tags/$TAG" \
  --certificate-github-workflow-sha "$SHA" \
  "ghcr.io/griffin31-public/argus:$TAG" >/dev/null
```

With the GitHub CLI, signed in to GitHub:

```bash
gh attestation verify "oci://ghcr.io/griffin31-public/argus:$TAG" --repo griffin31-public/argus \
  --signer-workflow griffin31-public/argus/.github/workflows/release.yml --source-ref "refs/tags/$TAG" --source-digest "$SHA"
```

A signature proves which source and workflow an image came from. It does not prove the code is free of bugs, and it does not watch files already on your disk. Images published before signing started (`0.6.3` and other old tags) are unsigned, and the installer refuses them.

### Manual Compose

On a **new** empty checkout only, after verifying source as above. This builds from source and is not a managed install:

```bash
cp .env.example .env
mkdir -p secrets data backups
openssl rand -hex 32 > secrets/argus_master_key && chmod 600 secrets/argus_master_key
touch secrets/argus_admin_password && chmod 600 secrets/argus_admin_password   # empty = generated
docker compose up -d --build
```

On Linux, the container user (uid 1000) must own the data folders and both secret files: `sudo chown 1000:1000 data backups secrets/argus_master_key secrets/argus_admin_password`. The installer does this for you. Keep the key private; do not copy it to a log or support ticket.

To run from source with Bun instead, see [CONTRIBUTING.md](CONTRIBUTING.md).

Using an AI coding agent? Point it at [argus.griffin31.com/llms.txt](https://argus.griffin31.com/llms.txt), which has install steps written for agents.

> **Keep the master key off the server:** `secrets/argus_master_key` encrypts every stored credential and every off-server backup. Copy it to a password manager. If it is lost along with the server, nothing can be decrypted.

## First sign-in

1. Open **`https://localhost:8100`** (`http://localhost:8100` for local Bun installs). Your browser will warn about the self-signed certificate once; accept it to continue.
2. Sign in as **`admin`** with the first password shown privately in the selected project’s local server logs. Argus asks you to choose your own right away.
   - Prefer to pick the first password? Before the first start, set `ARGUS_ADMIN_USERNAME` in `.env` and put the password in `secrets/argus_admin_password` (only used while the database has no account; you still choose your own at first sign-in). `ARGUS_ADMIN_PASSWORD` in `.env` works too: `./install.sh` moves it into that file, so it never shows in `docker inspect`.
   - Missed the password? `docker compose logs argus 2>&1 | grep "Admin password"` (local: the server output), or set a new one with `docker compose exec argus bun run auth:reset-password admin`.
   - Add your email under **Users** so your first reports reach you.
3. Follow [SETUP.md](docs/04-Guides/SETUP.md) to connect Microsoft 365 and turn on your first reports.

Every page and API route requires signing in with a username and password. Add more people under **Users**: Argus shows each a one-time password to pass on (nothing is emailed). Forgot a password? An admin resets it there; an admin who forgot their own runs `docker compose exec argus bun run auth:reset-password <username>`.

## Reaching Argus from other machines

Argus listens on `127.0.0.1` only by default. Either:

- set `ARGUS_BIND=0.0.0.0` in `.env` (and the server's name or IP in `ARGUS_TLS_HOSTNAMES`), then `docker compose up -d`, or
- keep it local and use an SSH tunnel: `ssh -L 8100:127.0.0.1:8100 you@server`, then open `https://localhost:8100`.

## Updating

Inspect an existing installation first with `./install.sh doctor` (Linux, Bash, jq 1.6+, Git and Docker Compose v2).
It reports the local checkout, selected Compose services, persistent mounts and host updater registration as JSON.
It never downloads a release, opens the database, prints credentials or changes the installation.
Exit 0 means local checks passed, 2 lists blockers, 64 means invalid arguments and 65 means inspection failed.
Exit 69 means it can't run here: the host isn't Linux, a tool is missing, or your user isn't [the one with id 1000](#the-user-with-id-1000).
`dirty-tree` means staged, unstaged or untracked changes prevent both CLI and portal updates. Preserve them separately and use a clean release checkout.
Neither a healthy container nor a successful local check proves a backup is restorable or the build is current upstream.

For a custom Compose layout, use `./install.sh doctor --profile /absolute/path/profile.json` with an owner-only
regular file (mode 0600). Supply absolute canonical paths, for example:

```json
{"mode":"manual","project":"example","compose":"/srv/example/compose.yaml","data":"/srv/example/data","backups":"/srv/example/backups"}
```

Custom profiles are diagnostic only, never a way to authorize an automatic update. Resolve reported issues
before changing any service. The `registration` blocker alone means the optional portal updater is unavailable.

### The user with id 1000

Argus runs in its container as the user with id 1000, and only that user can read its `data` folder on the server. So `doctor`, `update`, `rollback` and the portal updater work only for that user, who must also own the Argus folder. If they refuse to run, or the installer ends with this warning:

1. See if the server has that user: `id 1000`. If not, create one: `sudo useradd --create-home --uid 1000 --shell /bin/bash argus`.
2. Give that user Docker and the Argus folder. Members of the `docker` group have full control of the server.

   ```bash
   sudo usermod -aG docker "$(id -nu 1000)"
   sudo chown -R 1000:"$(id -g 1000)" /opt/argus   # your Argus folder
   ```

3. Switch to that user with `sudo -iu "$(id -nu 1000)"`, install [Bun](https://bun.sh) for them, and run the command again from the Argus folder. From now on, run `docker compose` there as that user too: only they can read `.env`.

That user can't open a folder inside `/root` or another user's home. If Argus is there, stop it with `docker compose down`, move the whole folder, for example to `/opt/argus`, and start it with `docker compose up -d` before step 2. Keep the folder's name, because Docker names the project after it.

### Managed updates

`./install.sh update` offers the same release and upgrade notes as the portal. Both read the small `update.json` file attached to the newest [GitHub Release](https://github.com/griffin31-public/argus/releases); the updater then takes the notes and the tested paths from the release's own commit in Git. To choose an exact published release instead, add `--version vX.Y.Z`. It requires the exact starting version and target in the **target commit's** `release/upgrade-paths.json` for `stock-bind-v2`. From any version that isn't listed there, use the manual bridge below. Seeing an update is not approval to install it. A missing manifest, unsupported layout, incomplete comparison or unverified key is a stop, not permission to use a floating branch.

The built-in host path is intentionally narrow: local Docker on Linux, checkout owner and container uid 1000, readable Docker storage capacity, Git, Bun, jq, tar, coreutils and `flock`. Use a clean dedicated release checkout, unmodified stock mounts, non-symlink paths, a private `backups` directory, and `secrets/argus_master_key`. The updater checks the vault against that key. While the vault is empty, such as before Microsoft 365 is connected, it checks the key with the HTTPS certificate Argus made and any webhook secrets instead. If there is nothing to check the key with, it stops and asks you to connect Microsoft 365 first. A server on v0.9.4 or older makes its next update with the old code, which always stops on an empty vault: connect Microsoft 365 before that update, or use the manual bridge below. A separate operator backup is still required.

For a qualified route the host resolves source, checks out no code before approval, checks the signature of the release image and downloads it, drains work, stops the selected services and takes a verified SQLite snapshot. It checks the replacement's identity, migration ledger, vault and health under a maintenance hold. A failure after reopening is **not** an invitation to restore stale data. Investigate it before allowing another change.

**GitHub's limits:** from this version on, checking and updating don't use GitHub's API. If GitHub still refuses a request or can't be reached, Argus says so, and when to try again if GitHub said, and changes nothing. A server on v0.9.1 or v0.9.2 makes its next update with the old code. That code shares GitHub's 60 API requests an hour with everyone behind the same public IP address: **Check now** followed by **Update now** needs 12 of them, `./install.sh update` needs 4. If that update is refused without a clear reason, wait an hour and try once more.

**Portal, optional:** on a systemd host `./install.sh updater on` installs a project-specific watcher. `./install.sh updater status` reports its state and `./install.sh updater off` disables it. The portal records a single approval for the source and target commits, tag and reviewed notes. Requests expire after ten minutes. Run `doctor` to check actual registration and activity; the portal cannot see the host's service manager. Never edit a pending request to change its target.

An image that is unsigned, changed, or signed for another version or commit stops the update before Argus is touched. So does a registry or Sigstore that can't be reached. The updater that is already installed does this check, so it applies to updates that start from a version with signed images.

**When an update stops:** the terminal and the update panel name the check that failed, and say whether anything changed. The steps of the last run, with their times, are in `data/update/update.log`; the panel links to it as **Download the log**. The log holds step names and fixed messages only, so it is safe to share. After a recovery that needs help, a new attempt leaves that log as it is.

**Rollback:** `./install.sh rollback` is interactive. It uses the previous image already on the server and downloads nothing. Confirm the previous image and database pair in `.argus-state/previous.json`, retain an independent copy of current writes and verify compatibility first. Restoring that snapshot discards later changes; `--yes` cannot consent to this. If a stop, restore or health check fails, inspect the private `.argus-state/<id>/phase.json`, matching backup receipt and any `data/.recovery-*/swap.json`. Keep writers stopped and retain every file set. Never clear a maintenance directory to force startup or mix one database with another's WAL.

During a restore the updater first copies the original database and its sidecars into a private recovery directory. It asks SQLite to checkpoint any committed WAL frames before replacing the live file with a single rename. An interruption leaves the hold in place. Keep the recovery copy, compare the live file with the recorded snapshot checksum and verify its integrity and key before deciding which code to start. Do not infer success from the presence of `swap.json` alone.

After bootstrapping, the stock container records `backups/.argus-initialized`. Keep it with the backup mount: it prevents reseeding if the data mount disappears. The worker never creates the database. If both mounts are lost, the marker cannot protect you; keep an independent offline backup and set `ARGUS_EXISTING_INSTALL=1` when recreating an existing installation.

## Manual bridge

Applies to [historical releases](docs/release-history.md), custom Compose layouts and any source/target pair not listed for automatic replacement. Do this first in a disposable copy. Keep the original checkout, image ID, data, key and configuration intact. Do **not** run an old updater that follows `main` or a globally named container.

1. Record the source version, commit, Docker project, actual service IDs and mounts. Check for a second worker or writer using the same storage. Verify a local administrator can sign in; read every intervening upgrade notice, especially the sign-in changes below. Save the exact master key separately and verify a restore with it.
2. Build the reviewed target in a separate clean checkout with a unique project name. Use the source checks above **without the final `./install.sh`**. Run `./install.sh --no-start` only against fresh staging paths. Do not start the app or seed a new database. Restore the original key securely into the staged secret file; a newly generated key cannot open the old vault.
3. Block ingress and scheduling and drain jobs. Stop only the positively identified source services. Verify no writers remain. Make an independent, owner-only offline backup including the complete data directory, TLS material and matching SQLite sidecars. For a named volume, use its inspected exact name as a read-only source; never infer a name, create an empty source volume or overwrite existing data. Restore a **copy** to the staged bind directory. Verify size, checksums, ownership and `PRAGMA integrity_check` on an isolated copy before proceeding.
4. Preserve relevant settings, not obsolete image or volume overrides. Build with the reviewed version and commit, use persistent `data` and `backups`, and set `ARGUS_EXISTING_INSTALL=1` so a missing database stops startup. Keep ingress and external work isolated. Verify the migration ledger, integrity and foreign keys, local sign-in, vault decryption, jobs, execution history and fresh worker heartbeat. Check a harmless synthetic job before cutting over. Never run two active schedulers against one database.
5. If rehearsal fails, stop the copy and keep the original intact. For an actual cutover repeat the offline copy from the quiescent source. Reopen only after verification; after real writes are admitted, reconcile them before any restore. Keep the original backup and the matching source image until recovery has been demonstrated.

## Where the data lives

| Host folder | Holds |
|-------------|-------|
| `./data` | The database, the HTTPS certificate |
| `./backups` | Daily and pre-migration database snapshots (`ARGUS_BACKUP_KEEP`, default 7) |

Both are plain folders, so `docker compose down -v` does not delete them. They sit on the same disk as Argus, though: turn on an off-site copy in **Settings → Backups** (S3 or Azure Blob, write-only, encrypted), and keep the master key somewhere else too.

> **Don't put these folders in OneDrive, Dropbox, iCloud or any other synced folder.** Syncing a SQLite database while Argus writes to it corrupts it.

### Before you update: sign-in changes

Updating to this version disables accounts that signed in with Microsoft and turns Operators (users and API tokens) into Viewers. If your only admin signed in with Microsoft, run `docker compose exec argus bun run auth:reset-password <username>` after the update to get back in. See the upgrade notes in [CHANGELOG.md](CHANGELOG.md#070--2026-12-13).

## Main settings

Put any overrides in `.env` and run `docker compose up -d` to apply them. `.env.example` lists the common ones; [.env.schema](.env.schema) lists all of them.

| Variable | Default | Purpose |
|----------|---------|---------|
| `ARGUS_MASTER_KEY_PATH` | `./secrets/argus_master_key` | Host file with the 64-hex-character vault key, created by `install.sh` and mounted as a Compose secret. Argus refuses to start without it |
| `PORT` | `8100` | Host port Argus is published on |
| `ARGUS_ADMIN_USERNAME` / `secrets/argus_admin_password` | `admin` / generated | The first admin, created once on an empty database (an empty password file means a generated password, printed to the log) |
| `ARGUS_BIND` | `127.0.0.1` | Host interface the port is published on (`0.0.0.0` = reachable from the network) |
| `ARGUS_UPDATE_CHECK` | `on` | Check GitHub twice a day for a newer stable Argus release (`off` turns the check and its switch off) |
| `ARGUS_TLS_HOSTNAMES` | — | Extra hostnames or IPs for the self-signed HTTPS certificate, comma-separated (e.g. `argus.lan,192.168.1.20`) |
| `ARGUS_TLS_CERT_FILE` / `ARGUS_TLS_KEY_FILE` | — | Paths inside the container to your own PEM certificate and key (set both or neither) |

## Next steps and deeper guides

- **Connect Microsoft 365 & first reports:** [SETUP.md](docs/04-Guides/SETUP.md)
- **Backups, S3/Azure copies, restore & retention:** [BACKUPS.md](docs/04-Guides/BACKUPS.md)
- **Advanced settings, HTTPS, Docker secrets, separate worker container & troubleshooting:** [ADVANCED.md](docs/04-Guides/ADVANCED.md)
- **Security model, roles & sign-in protection:** [SECURITY.md](docs/01-Architecture/SECURITY.md)