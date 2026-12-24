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
  <img src="docs/assets/argus-tour.gif" alt="A tour of Argus: the dashboard, a job's settings, a security setting that drifted and who changed it, the catalog, the Microsoft 365 connections, and the result of a report run" width="100%" />
</p>

## What Argus does

- **Reports:** 20 built-in Microsoft Graph reports, plus 11 community reports, on a schedule. Argus emails only when something matters: a threshold, a change, an anomaly or new items.
- **Automations:** 18 automations that fix what the reports find. Each starts in Audit mode, moves to Enforce when you're ready, and can roll back.
- **Drift:** compares tenant settings with a baseline you approve, and shows what changed and, when Microsoft records it, who changed it.

Argus runs in Docker on your own server, over HTTPS, behind its own sign-in.

## Quick start

Start from the [verified release bootstrap](INSTALL.md#install). Use a published GitHub Release and its full source commit, not the default branch. The standard installer needs Linux, Bash, Docker Compose v2, Git, curl, jq, OpenSSL and Bun. The installer runs a signed release image and checks the signature first.

1. Open `https://localhost:8100` and accept the self-signed certificate warning once.
2. Sign in as `admin` with the initial password from the private local server logs, then choose your own.
3. Follow the three setup steps on the Dashboard: connect Microsoft 365, send a test email and turn on your first reports.

> **Keep a copy of `secrets/argus_master_key` off this server**, for example in a password manager. It decrypts your stored credentials and backups, and nothing can recover them without it.

Argus listens on this machine only. To reach it from other machines, pick the first admin password yourself, or install without the script, see [INSTALL.md](INSTALL.md). Setting it up with an AI coding agent? Point it at [argus.griffin31.com/llms.txt](https://argus.griffin31.com/llms.txt).

## Updating

Update from the portal with **Update now**, or run `./install.sh update` on the server. Both work only between the versions listed in [release/upgrade-paths.json](release/upgrade-paths.json). From any other version, or a custom layout, use the [manual bridge](INSTALL.md#manual-bridge). To check an installation first, run `./install.sh doctor`.

**Updating from v0.9.1 or v0.9.0:** since v0.9.2, the Reporting app asks for one more read-only permission, `Policy.Read.All`. After the update, open **Settings → Integrations → Microsoft 365** and approve it once. Until then, only the report "Conditional Access policies that aren't enforced" fails.

See the [latest release](https://github.com/griffin31-public/argus/releases/latest) and the [changelog](CHANGELOG.md) for what changed.

- [Upgrade and recovery](INSTALL.md#updating) — approval, backups and rollback limits.
- [Manual bridge](INSTALL.md#manual-bridge) — older versions, named volumes and custom layouts. Before crossing 0.7.0, ensure a local admin works: Microsoft accounts are disabled and Operators become Viewers.
- [Release history](docs/release-history.md) and [maintainer procedure](docs/maintainer-release.md).

## Features

**Reports**
- 20 built-in reports across identity, security, infrastructure and usage, plus 11 community reports. [Catalog](docs/04-Guides/report-catalog.md)
- Email on: always, threshold, change, anomaly, new items or metric delta, with maintenance windows.
- Alerts decide who gets which email, in one place. Emails use Argus's built-in layout, and an `email-theme.css` file changes how they look.

**Automations and Drift**
- 18 automations with Audit, Enforce and Roll back, per-run safety limits and protected accounts. [Guide](docs/04-Guides/automations.md)
- Drift packs for identity, Exchange, Intune, Teams and Purview: approve today's settings as the baseline, then review each change.

**Running it**
- Guided Microsoft 365 setup: one Global Administrator sign-in, and Argus registers its own Entra app and certificate.
- Backups: daily database snapshots and optional encrypted copies to S3 or Azure Blob. [Guide](docs/04-Guides/BACKUPS.md)
- Updates from the terminal or the portal, with automatic roll back.
- API tokens and an OpenAPI 3.1 spec on `/api/v1`. [API](docs/01-Architecture/API.md)

## Security

- Every page and API route needs a username and password; HTTPS by default.
- Separate Entra ID apps: Reporting (read and send mail) and Automation (write, only if you connect it).
- Release images are signed. The installer checks the signature before it downloads one.
- Credentials are encrypted with AES-256-GCM using the master key.

Details: [SECURITY.md](docs/01-Architecture/SECURITY.md)

## Documentation

| Doc | What's in it |
|-----|--------------|
| [INSTALL.md](INSTALL.md) | Install, first sign-in, updates, remote access, settings |
| [SETUP.md](docs/04-Guides/SETUP.md) | Connect Microsoft 365 and turn on your first reports |
| [Report catalog](docs/04-Guides/report-catalog.md) | Every built-in and community report and the permissions it needs |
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
  <a href="https://www.griffin31.com/"><picture><source media="(prefers-color-scheme: dark)" srcset="public/brand/griffin31-wordmark-light.png"><img align="left" hspace="6" src="public/brand/griffin31-wordmark-dark.png" alt="Griffin31" height="32"></picture></a>
  <sub>Powered by caffeine and questionable life choices.</sub>
</p>