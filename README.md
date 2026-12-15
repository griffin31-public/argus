<p align="center">
  <img src="docs/assets/argus-hero-wide.jpg" alt="Argus — the all-seeing eye for Microsoft 365" width="100%" />
</p>

<h1 align="center">Argus</h1>

<p align="center">
  <strong>Self-hosted Microsoft 365 reporting and automation for IT and security teams.</strong><br/>
  Schedule Microsoft Graph reports, get an email when something needs a look, and fix it safely in Audit mode first.
</p>

<p align="center">
  <a href="https://github.com/griffin31-public/argus/actions/workflows/ci.yml?query=branch%3Amain"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/griffin31-public/argus/ci.yml?branch=main&label=CI" /></a>
  <a href="CHANGELOG.md"><img alt="Version" src="https://img.shields.io/github/package-json/v/griffin31-public/argus/main?label=version" /></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-3b82f6" /></a>
  <img alt="Self-hosted with Docker" src="https://img.shields.io/badge/self--hosted-Docker-2496ed?logo=docker&logoColor=white" />
  <img alt="Microsoft Graph API" src="https://img.shields.io/badge/Microsoft%20Graph-API-0078d4" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white" />
  <img alt="Bun" src="https://img.shields.io/badge/Bun-runtime-000000?logo=bun&logoColor=white" />
</p>

<p align="center">
  <a href="#quick-start">Install Argus</a> · <a href="docs/04-Guides/report-catalog.md">Browse the report catalog</a> · <a href="https://github.com/griffin31-public/argus/releases">View releases</a>
</p>

<p align="center">
  <img src="docs/assets/argus-tour.gif" alt="A tour of Argus: the dashboard, jobs and the edit panel, the catalog, a report run, activity and settings" width="100%" />
</p>

## What Argus does

- **Reports:** 20 built-in Microsoft Graph reports on a schedule. Argus emails only when something matters: a threshold, a change, an anomaly or new items.
- **Automations:** 18 automations that fix what the reports find. Each starts in Audit mode, moves to Enforce when you're ready, and can roll back.
- **AI investigations (optional):** read-only agents that look through your tenant and propose fixes for an admin to approve.

Argus runs in Docker on your own server, over HTTPS, behind its own sign-in.

## Quick start

Start from the [verified release bootstrap](INSTALL.md#install). Use a published GitHub Release and its full source commit, not the default branch. The standard installer needs Linux, Bash, Docker Compose v2, Git, curl, jq, OpenSSL and Bun. Argus builds its own image locally. A registry-hosted Argus image is not needed.

1. Open `https://localhost:8100` and accept the self-signed certificate warning once.
2. Sign in as `admin` with the initial password from the private local server logs, then choose your own.
3. Follow the four-step checklist on the Dashboard to connect Microsoft 365 and turn on your first reports.

> **Keep a copy of `secrets/argus_master_key` off this server**, for example in a password manager. It decrypts your stored credentials and backups, and nothing can recover them without it.

Argus listens on this machine only. To reach it from other machines, pick the first admin password yourself, or install without the script, see [INSTALL.md](INSTALL.md). Setting it up with an AI coding agent? Point it at [argus.griffin31.com/llms.txt](https://argus.griffin31.com/llms.txt).

## Updating

The current release is [v0.8.1](https://github.com/griffin31-public/argus/releases/latest). An installation on 0.7.x sees it in the portal, but **Update now** stays off: update through the [manual bridge](INSTALL.md#manual-bridge). Version 0.8.0 removes eight reports and one automation; on first start, migration 0040 moves saved jobs to the report that replaces them, or pauses them when nothing does, and lists each change on the Activity page. See the [changelog](CHANGELOG.md) for the details.

Check an existing installation with `./install.sh doctor` where supported. Release discovery works independently of the optional systemd watcher. Only an explicitly qualified source/target pair can use `./install.sh update` or **Update now**. There are no qualified historical pairs in this revision.

- [Upgrade and recovery](INSTALL.md#updating) — approval, backups and rollback limits.
- [Manual bridge](INSTALL.md#manual-bridge) — older versions, named volumes and custom layouts. Before crossing 0.7.0, ensure a local admin works: Microsoft accounts are disabled and Operators become Viewers.
- [Release history](docs/release-history.md) and [maintainer procedure](docs/maintainer-release.md).

## Features

**Reports**
- 27 built-in reports across identity, security, infrastructure and usage, plus a custom Graph query. [Catalog](docs/04-Guides/report-catalog.md)
- Email on: always, threshold, change, anomaly, new items or metric delta, with maintenance windows.
- Alerts decide who gets which email, in one place. Emails use Argus's built-in layout, and an `email-theme.css` file changes how they look.

**Automations and AI**
- 18 automations with Audit, Enforce and Roll back, per-run safety limits and protected accounts. [Guide](docs/04-Guides/automations.md)
- AI investigations (optional): read-only agents that email findings and propose fixes for admin approval. [Guide](docs/04-Guides/ai-investigations.md)

**Running it**
- Guided Microsoft 365 setup: one Global Administrator sign-in, and Argus registers its own Entra app and certificate.
- Backups: daily database snapshots and optional encrypted copies to S3 or Azure Blob. [Guide](docs/04-Guides/BACKUPS.md)
- Updates from the terminal or the portal, with automatic roll back.
- API tokens and an OpenAPI 3.1 spec on `/api/v1`. [API](docs/01-Architecture/API.md)

## Security

- Every page and API route needs a username and password; HTTPS by default.
- Three separate Entra ID apps: Reporting (read and send mail), Automation (write, only if you connect it) and AI Agents (read-only).
- Credentials are encrypted with AES-256-GCM using the master key.

Details: [SECURITY.md](docs/01-Architecture/SECURITY.md)

## Documentation

| Doc | What's in it |
|-----|--------------|
| [INSTALL.md](INSTALL.md) | Install, first sign-in, updates, remote access, settings |
| [SETUP.md](docs/04-Guides/SETUP.md) | Connect Microsoft 365 and turn on your first reports |
| [Report catalog](docs/04-Guides/report-catalog.md) | Every built-in report and the permissions it needs |
| [ADVANCED.md](docs/04-Guides/ADVANCED.md) | Manual install, your own HTTPS certificate, separate worker, troubleshooting |
| [docs/INDEX.md](docs/INDEX.md) | All docs, including architecture and API |
| [CHANGELOG.md](CHANGELOG.md) | Release history and upgrade notes |

## Contributing and community

- Questions and ideas: [Discussions](https://github.com/griffin31-public/argus/discussions). Bugs and requests: [Issues](https://github.com/griffin31-public/argus/issues). Website: [argus.griffin31.com](https://argus.griffin31.com)
- New reports are the easiest way in: two small files, no TypeScript. See [CONTRIBUTING.md](CONTRIBUTING.md); pull requests go to `dev`.
- Built with Bun, Next.js, SQLite and Microsoft Graph. MIT license ([LICENSE](LICENSE)).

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