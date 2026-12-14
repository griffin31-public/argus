# Installing Argus

Argus runs in Docker, built from this repository on your server, or directly from source with Bun. There is no prebuilt image to pull.

## Requirements

| Mode | Needs |
|------|-------|
| Docker (recommended) | Docker with Compose v2, `git`, `openssl`, about 2 GB of free memory for the build |
| Local (from source) | [Bun](https://bun.sh) 1.3+, `openssl` |

Server too small to build? Build on another machine with the same CPU architecture, then copy the image over:

```bash
docker compose build && docker save argus:local | gzip > argus.tar.gz
# on the server, from the same checkout:
gunzip -c argus.tar.gz | docker load && docker compose up -d
```

## Install

Clone, check out a release tag (or stay on `main`), and run the installer:

```bash
git clone https://github.com/griffin31-public/argus.git && cd argus
git checkout vX.Y.Z   # optional: the latest release tag
./install.sh
```

`./install.sh` copies `.env.example` to `.env`, writes a new master key to `secrets/argus_master_key` (never a second one) and the first admin password file `secrets/argus_admin_password` (empty unless you set one), creates the `data/` and `backups/` folders, builds the image and starts it (`docker compose up -d --build`), waits until Argus is healthy, and prints the admin password it generated and `https://localhost:8100`. Re-running it is safe. `./install.sh --no-start` only prepares the files; `./install.sh --help` lists the options.

Without the installer (e.g. on Windows):

```bash
cp .env.example .env
mkdir -p secrets data backups
openssl rand -hex 32 > secrets/argus_master_key && chmod 600 secrets/argus_master_key
touch secrets/argus_admin_password && chmod 600 secrets/argus_admin_password   # empty = generated
docker compose up -d --build
```

On Linux, the container user (uid 1000) must own the data folders and both secret files: `sudo chown 1000:1000 data backups secrets/argus_master_key secrets/argus_admin_password`. The installer does this for you. After that, read the key on the host with `sudo cat secrets/argus_master_key`.

To run from source with Bun instead, see [CONTRIBUTING.md](CONTRIBUTING.md).

Using an AI coding agent? Copy the prompt in [Install with an AI coding agent](#install-with-an-ai-coding-agent).

> **Keep the master key off the server:** `secrets/argus_master_key` encrypts every stored credential and every off-server backup. Copy it to a password manager. If it is lost along with the server, nothing can be decrypted.

## Install with an AI coding agent

Paste this into a coding agent (Claude Code or another) on the server:

```text
Install Argus, a self-hosted Microsoft 365 reporting app, on this machine with Docker.

1. Check the prerequisites: `docker info` must succeed (Docker installed AND running), and `git`, `openssl` and `curl` must exist. If one is missing, stop and tell me what to install.
2. Get the code: `git clone https://github.com/griffin31-public/argus.git && cd argus` and stay on the `main` branch. If an `argus` folder with install.sh already exists, cd into it, run `./install.sh update` instead of steps 3 and 4, and go on to step 5. Do not put it in a OneDrive, Dropbox or iCloud synced folder.
3. Check port 8100 is free. If it is taken, run `./install.sh --no-start` first, set `PORT=<free port>` in `.env`, and use that port from here on.
4. Run `./install.sh`. It is safe to re-run and never replaces an existing master key. It creates .env and secrets/argus_master_key, builds the image from the checkout (a few minutes; it is not pulled from a registry), starts the `argus` container, waits until Docker reports it healthy and prints the generated admin password. On Linux it may ask for sudo once, to give data/, backups/ and the key file to the container user (uid 1000); if you can't answer a sudo prompt, stop and tell me.
5. Verify: `curl -fsk https://localhost:8100/api/health` (use your port if you changed it) must return `"status":"healthy"`. If it does not, read `docker compose logs --tail 100 argus` and fix what it shows.
6. Report back to me: the address (https://localhost:8100, or your port), that the username is `admin` and the password is the one install.sh printed (if I missed it: `docker compose logs argus 2>&1 | grep "Admin password"`), and that my browser will warn about the self-signed certificate once.

Rules: do NOT sign in or change the admin password yourself; I choose my own at first sign-in. Never print, commit or upload .env or secrets/argus_master_key, and never create a second key; tell me to copy secrets/argus_master_key off this server, because losing it makes stored credentials and backups unrecoverable.
```

## First sign-in

1. Open **`https://localhost:8100`** (`http://localhost:8100` for local Bun installs). Your browser will warn about the self-signed certificate once; accept it to continue.
2. Sign in as **`admin`** with the password `./install.sh` printed. Argus asks you to choose your own right away.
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

From the Argus folder:

```bash
./install.sh update
```

It shows what's new on `main` and any upgrade notes, then:

1. checks `.env` against the new version's settings and stops if a new setting is required,
2. pulls `main` and builds the new version while Argus keeps running,
3. stops Argus and copies the database to `backups/pre-update-<time>/`,
4. starts the new version, which applies its database changes on the first start,
5. waits until the new version answers.

Argus is offline from step 3 to step 5, usually under a minute. Secrets, the master key and `.env` stay as they are. If the new version doesn't start, the update puts back the old version and the database copy. To go back later yourself:

```bash
./install.sh rollback
```

Rollback puts back the version from before the last update. When that update changed the database, it also puts back the copy from step 3, and asks first, because anything saved since then is lost.

**Update from the portal.** On a Linux server with systemd, `./install.sh updater on` lets admins press **Update now** in the update panel (the **Updated &lt;date&gt;** line in the sidebar). It adds a small systemd service that runs the same `./install.sh update` as the user who owns the Argus folder; the portal can only ask it to update to the newest `main`, and the web container gets no access to Docker. `./install.sh updater off` removes it. Without it, the panel shows the command to run.

Argus checks GitHub twice a day for changes on `main` and shows them in the panel. Turn the check off with the switch in the panel, or for good with `ARGUS_UPDATE_CHECK=off` in `.env`.

Installs from before `./install.sh update` existed update once by hand:

```bash
git checkout main && git pull --ff-only && ./install.sh
```

## Where the data lives

| Host folder | Holds |
|-------------|-------|
| `./data` | The database, the HTTPS certificate |
| `./backups` | Daily and pre-migration database snapshots (`ARGUS_BACKUP_KEEP`, default 7) |

Both are plain folders, so `docker compose down -v` does not delete them. They sit on the same disk as Argus, though: turn on an off-site copy in **Settings → Backups** (S3 or Azure Blob, write-only, encrypted), and keep the master key somewhere else too.

> **Don't put these folders in OneDrive, Dropbox, iCloud or any other synced folder.** Syncing a SQLite database while Argus writes to it corrupts it.

### Before you update: sign-in changes

Updating to this version disables accounts that signed in with Microsoft and turns Operators (users and API tokens) into Viewers. If your only admin signed in with Microsoft, run `docker compose exec argus bun run auth:reset-password <username>` after the update to get back in. See the upgrade notes at the top of the unreleased section in [CHANGELOG.md](CHANGELOG.md).

### Moving from an older install (Docker volume)

Older versions kept the data in a Docker volume named `argus_argus-data`. Run `./install.sh` to update: while `./data` has no database, it stops the old container, copies the volume into `./data` and gives the files to uid 1000. It never copies over an existing database. It also moves the old `ARGUS_MASTER_KEY` from `.env` to `secrets/argus_master_key`, so the data still decrypts. The old volume stays untouched; remove it (`docker volume rm argus_argus-data`) once everything works.

Argus prints a warning at start when it creates a new, empty database. Without the installer, copy the volume by hand before the first start:

```bash
docker compose down
mkdir -p data
docker run --rm -v argus_argus-data:/from -v "$PWD/data":/to alpine sh -c 'cp -a /from/. /to/ && chown -R 1000:1000 /to'
```

## Main settings

Put any overrides in `.env` and run `docker compose up -d` to apply them. `.env.example` lists the common ones; [.env.schema](.env.schema) lists all of them.

| Variable | Default | Purpose |
|----------|---------|---------|
| `ARGUS_MASTER_KEY_PATH` | `./secrets/argus_master_key` | Host file with the 64-hex-character vault key, created by `install.sh` and mounted as a Compose secret. Argus refuses to start without it |
| `PORT` | `8100` | Host port Argus is published on |
| `ARGUS_ADMIN_USERNAME` / `secrets/argus_admin_password` | `admin` / generated | The first admin, created once on an empty database (an empty password file means a generated password, printed to the log) |
| `ARGUS_BIND` | `127.0.0.1` | Host interface the port is published on (`0.0.0.0` = reachable from the network) |
| `ARGUS_UPDATE_CHECK` | `on` | Check GitHub twice a day for a newer Argus on `main` (`off` turns the check and its switch off) |
| `ARGUS_TLS_HOSTNAMES` | — | Extra hostnames or IPs for the self-signed HTTPS certificate, comma-separated (e.g. `argus.lan,192.168.1.20`) |
| `ARGUS_TLS_CERT_FILE` / `ARGUS_TLS_KEY_FILE` | — | Paths inside the container to your own PEM certificate and key (set both or neither) |

## Next steps and deeper guides

- **Connect Microsoft 365 & first reports:** [SETUP.md](docs/04-Guides/SETUP.md)
- **Backups, S3/Azure copies, restore & retention:** [BACKUPS.md](docs/04-Guides/BACKUPS.md)
- **Advanced settings, HTTPS, Docker secrets, separate worker container & troubleshooting:** [ADVANCED.md](docs/04-Guides/ADVANCED.md)
- **Security model, roles & sign-in protection:** [SECURITY.md](docs/01-Architecture/SECURITY.md)
