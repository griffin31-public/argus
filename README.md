<p align="center">
  <img src="docs/assets/argus-hero-wide.jpg" alt="Argus — the all-seeing eye for Microsoft 365" width="100%" />
</p>

<h1 align="center">Argus</h1>

<p align="center">
  <strong>Self-hosted Microsoft 365 reporting and automation for IT and security teams.</strong><br/>
  Schedule Microsoft Graph reports, get an email when something needs a look, and fix it safely in Audit mode first.
</p>

<p align="center">
  <a href="#quick-start">Install Argus</a> · <a href="docs/04-Guides/report-catalog.md">Browse the report catalog</a> · <a href="https://github.com/griffin31-public/argus/releases">View releases</a>
</p>

<p align="center">
  <img src="docs/assets/argus-tour.gif" alt="A tour of Argus: the dashboard, jobs and the edit panel, the catalog, a report run, activity and settings" width="100%" />
</p>

## What is Argus?

Argus runs scheduled Microsoft 365 reports and emails your team only when something matters: a threshold, a change, an anomaly, or new items. When a report finds an issue, an **automation** can fix it: preview in **Audit** mode, **Enforce** when you are ready, and roll back if needed. Optional **AI investigations** look through your tenant read-only and propose fixes for an admin to approve.

It runs in one Docker container on your own infrastructure, over HTTPS, behind its own sign-in.

Upgrading from 0.6.x? Read the [0.7.0 upgrade notes](CHANGELOG.md#070--2026-12-13) before starting the new version, especially if you use Microsoft sign-in or a Docker volume.

## Quick start

```bash
git clone https://github.com/griffin31-public/argus.git && cd argus
git checkout vX.Y.Z   # optional: the latest release tag
./install.sh          # → https://localhost:8100
```

You need Docker with Compose v2, `git` and `openssl`, and about 2 GB of free memory for the build. There is no image to pull: `install.sh` builds it from this checkout.

`install.sh` creates `.env`, writes the master key to `secrets/argus_master_key`, builds the image, starts Argus with its data in `./data` and `./backups`, and prints the admin password it generated (or set your own with `ARGUS_ADMIN_PASSWORD` in `.env` before the first start, which `install.sh` moves into `secrets/argus_admin_password`; `./install.sh --no-start` creates `.env` without starting). Open `https://localhost:8100` (accept the self-signed certificate warning once), sign in as `admin`, choose your own password, and follow the four-step checklist on the Dashboard.

Keep a copy of `secrets/argus_master_key` in a password manager: it decrypts your stored credentials and backups. Argus listens on this machine only until you set `ARGUS_BIND=0.0.0.0` in `.env` (or use an SSH tunnel). Update with `git fetch --tags && git checkout vX.Y.Z && ./install.sh`.

Install options, updates, remote access, backups and moving from an older install: [INSTALL.md](INSTALL.md). First-time walkthrough: [SETUP.md](docs/04-Guides/SETUP.md).

<details>
<summary>Let an AI coding agent do it</summary>

```text
Install Argus, a self-hosted Microsoft 365 reporting app, on this machine with Docker.

1. Check the prerequisites: `docker info` must succeed (Docker installed AND running), and `git`, `openssl` and `curl` must exist. If one is missing, stop and tell me what to install.
2. Get the code: `git clone https://github.com/griffin31-public/argus.git && cd argus`, then check out the newest `v*` tag (`git tag --sort=-v:refname | head -1`). If an `argus` folder with install.sh already exists, cd into it, `git fetch --tags` and check out that tag instead. Do not put it in a OneDrive, Dropbox or iCloud synced folder.
3. Check port 8100 is free. If it is taken, run `./install.sh --no-start` first, set `PORT=<free port>` in `.env`, and use that port from here on.
4. Run `./install.sh`. It is safe to re-run and never replaces an existing master key. It creates .env and secrets/argus_master_key, builds the image from the checkout (a few minutes; it is not pulled from a registry), starts the `argus` container, waits until Docker reports it healthy and prints the generated admin password. On Linux it may ask for sudo once, to give data/, backups/ and the key file to the container user (uid 1000); if you can't answer a sudo prompt, stop and tell me.
5. Verify: `curl -fsk https://localhost:8100/api/health` (use your port if you changed it) must return `"status":"healthy"`. If it does not, read `docker compose logs --tail 100 argus` and fix what it shows.
6. Report back to me: the address (https://localhost:8100, or your port), that the username is `admin` and the password is the one install.sh printed (if I missed it: `docker compose logs argus 2>&1 | grep "Admin password"`), and that my browser will warn about the self-signed certificate once.

Rules: do NOT sign in or change the admin password yourself; I choose my own at first sign-in. Never print, commit or upload .env or secrets/argus_master_key, and never create a second key; tell me to copy secrets/argus_master_key off this server, because losing it makes stored credentials and backups unrecoverable.
```
</details>

## Features

**Reports**
- **27 built-in reports** across identity, security, infrastructure, and usage, plus a custom Graph query. [Catalog](docs/04-Guides/report-catalog.md)
- **Email only when it matters:** always, threshold, change, anomaly, new items, or metric delta, with maintenance windows.
- **One shared email template** with a visual editor, live preview, and version history.

**Automations and AI**
- **19 automations** with Audit → Enforce → Roll back, per-run safety limits, and protected accounts. [Guide](docs/04-Guides/automations.md)
- **AI investigations** (optional): read-only agents that email findings and propose fixes for admin approval. [Guide](docs/04-Guides/ai-investigations.md)

**Running it**
- **Guided Microsoft 365 setup** with Device Login and an automatically generated certificate.
- **Backups:** daily database snapshots and optional encrypted copies to S3 or Azure Blob. [Guide](docs/04-Guides/BACKUPS.md)
- **API tokens** and an OpenAPI 3.1 spec on `/api/v1`. [API](docs/01-Architecture/API.md)

## Security

- Sign-in required on every page and API route (username/password or Microsoft); HTTPS by default in Docker.
- Three separate Entra ID apps: Reporting (read + mail), Automation (write, only if connected), and AI Agents (read-only).
- Credentials are encrypted with AES-256-GCM using the master key (`secrets/argus_master_key` in Docker). Back up that file: without the key, stored credentials cannot be recovered.

Details: [SECURITY.md](docs/01-Architecture/SECURITY.md).

## Documentation

| Doc | Contents |
|-----|----------|
| [INSTALL.md](INSTALL.md) | Install, first sign-in, updates, main settings |
| [SETUP.md](docs/04-Guides/SETUP.md) | Connect Microsoft 365 and turn on your first reports |
| [BACKUPS.md](docs/04-Guides/BACKUPS.md) | Daily snapshots, S3/Azure off-server copy, restore, retention |
| [ADVANCED.md](docs/04-Guides/ADVANCED.md) | Manual install, custom HTTPS certs, separate worker, troubleshooting |
| [Report catalog](docs/04-Guides/report-catalog.md) | Every built-in report and what permissions it needs |
| [docs/INDEX.md](docs/INDEX.md) | Full documentation index (including architecture and API) |
| [CHANGELOG.md](CHANGELOG.md) | Release history |

## Built with

<p align="center">
  <img alt="Bun" src="https://img.shields.io/badge/Bun-1.3-000000?logo=bun&logoColor=white" />
  <img alt="Next.js" src="https://img.shields.io/badge/Next.js-16.5-000000?logo=nextdotjs&logoColor=white" />
  <img alt="React" src="https://img.shields.io/badge/React-19.3-087ea4?logo=react&logoColor=white" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-6.0%20strict-3178c6?logo=typescript&logoColor=white" />
  <img alt="Tailwind CSS" src="https://img.shields.io/badge/Tailwind%20CSS-4.3-06b6d4?logo=tailwindcss&logoColor=white" />
  <br/>
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-WAL-003b57?logo=sqlite&logoColor=white" />
  <img alt="Drizzle ORM" src="https://img.shields.io/badge/Drizzle%20ORM-0.45-c5f74f?logo=drizzle&logoColor=black" />
  <img alt="Zod" src="https://img.shields.io/badge/Zod-4-3e67b1?logo=zod&logoColor=white" />
  <img alt="Microsoft Graph" src="https://img.shields.io/badge/Microsoft%20Graph-API-0078d4" />
  <img alt="Vercel AI SDK" src="https://img.shields.io/badge/AI%20SDK-7-000000?logo=vercel&logoColor=white" />
  <img alt="Docker" src="https://img.shields.io/badge/Docker-ready-2496ed?logo=docker&logoColor=white" />
  <img alt="License" src="https://img.shields.io/badge/license-MIT-3b82f6" />
</p>

## Community & Contributing

- **Questions and ideas:** [GitHub Discussions](https://github.com/griffin31-public/argus/discussions) · **Bugs & requests:** [Issues](https://github.com/griffin31-public/argus/issues) · **Website:** [argus.griffin31.com](https://argus.griffin31.com)
- See [CONTRIBUTING.md](CONTRIBUTING.md) to set up a local dev environment and open a pull request against `dev`.
- License: MIT ([LICENSE](LICENSE)).

<p align="center">
  <a href="https://github.com/griffin31-public/argus/graphs/contributors">
    <img src="https://contrib.rocks/image?repo=griffin31-public/argus" alt="Argus contributors" />
  </a>
</p>

---

<p align="right">
  <a href="https://www.griffin31.com/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/partners/griffin31-wordmark-light.png"><img align="left" hspace="6" src="docs/assets/partners/griffin31-wordmark-dark.png" alt="Griffin31" height="32"></picture></a>
  <sub>Powered by caffeine and questionable life choices.</sub>
</p>
