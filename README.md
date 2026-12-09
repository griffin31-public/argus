<p align="center">
  <img src="docs/assets/argus-hero-wide.jpg" alt="Argus — the all-seeing eye for Microsoft 365" width="100%" />
</p>

<h1 align="center">Argus</h1>

<p align="center">
  <strong>Self-hosted Microsoft 365 reporting and automation for IT and security teams.</strong><br/>
  Schedule Microsoft Graph reports, get an email when a rule matches, and preview remediation in Audit mode.
</p>

<p align="center">
  <a href="#quick-start">Install Argus</a> · <a href="docs/04-Guides/report-catalog.md">Browse the report catalog</a> · <a href="https://github.com/griffin31-public/argus/releases">View releases</a>
</p>

---

## What is Argus?

Argus runs scheduled Microsoft 365 reports and emails your team only when something matters: a threshold, a change, an anomaly, or new items. When a report finds an issue, an **automation** can fix it safely — preview in **Audit** mode first, **Enforce** when you are ready, and roll back if needed. Optional **AI investigations** inspect your tenant read-only and propose fixes for an admin to approve.

Argus runs in a single Docker container on your own infrastructure, over HTTPS, behind its own sign-in.

<p align="center">
  <img src="docs/assets/argus-tour.gif" alt="A tour of Argus: dashboard, jobs, catalog, a report run and protected accounts" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/argus-pipeline.png" alt="Argus execution pipeline: fetch, analyze, decide, render, deliver" width="100%" />
</p>

## Quick start

```bash
git clone https://github.com/griffin31-public/argus.git && cd argus
./install.sh        # → https://localhost:8100
```

`install.sh` pulls the prebuilt Docker image (`ghcr.io/griffin31-public/argus:latest`, `amd64`/`arm64`), generates `ARGUS_MASTER_KEY` into `.env`, starts Argus, and prints a sign-in link with the one-time setup code filled in. Open it (accept the self-signed certificate warning once), create the first admin account, and follow the four-step checklist on the Dashboard.

Install options, updates, and settings: [INSTALL.md](INSTALL.md). First-time walkthrough: [SETUP.md](docs/04-Guides/SETUP.md).

<details>
<summary>Let an AI coding agent do it</summary>

```text
Install Argus, a self-hosted Microsoft 365 reporting app, on this machine with Docker.

1. Check the prerequisites: `docker info` must succeed (Docker installed AND running), and `git`, `openssl` and `curl` must exist. If one is missing, stop and tell me what to install.
2. Get the code: `git clone https://github.com/griffin31-public/argus.git && cd argus` (if an `argus` folder with install.sh already exists, cd into it and `git pull` instead).
3. Run `./install.sh` (no argument = Docker). It is safe to re-run. It writes ARGUS_MASTER_KEY into .env, pulls ghcr.io/griffin31-public/argus:latest, starts the `argus` container, waits until it is healthy and prints a one-time setup code. If port 8100 is taken, run `PORT=<free port> ./install.sh`.
4. Verify: `curl -fsk https://localhost:8100/api/health` (use your port if you changed it) must return `"status":"healthy"`. If it does not, read `docker compose logs --tail 100 argus` and fix what it shows.
5. Report back to me: the sign-in link install.sh printed (https://localhost:8100/login#setup=<code>, or your port; if you missed it, get the code with `docker exec argus bun run --silent auth:setup-code`), and that my browser will warn about the self-signed certificate once.

Rules: do NOT create the admin account yourself, I choose my own password. Never print, commit or upload .env or ARGUS_MASTER_KEY; tell me to back up .env, because losing that key makes stored credentials unrecoverable. Do not use `./install.sh local` or `./install.sh dev`: they run in the foreground and never return.
```
</details>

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

## Features

- **27 built-in reports** across identity, security, infrastructure, and usage (including a custom Graph query). [Catalog](docs/04-Guides/report-catalog.md)
- **Email only when it matters:** always, threshold, change, anomaly, new items, or metric delta, plus maintenance windows.
- **19 automations** with Audit → Enforce → Roll back, per-run safety limits, and exclusion lists. [Guide](docs/04-Guides/automations.md)
- **AI investigations** (optional): read-only agents that email findings and propose fixes for admin approval. [Guide](docs/04-Guides/ai-investigations.md)
- **One fixed email template** for every report. Add your organization's logo and a contact address, and check the result in a live preview.
- **Guided Microsoft 365 setup** with Device Login and an automatically generated certificate.
- **Backups:** daily database snapshots and optional encrypted copies to S3 or Azure Blob. [Guide](docs/04-Guides/BACKUPS.md)
- **API tokens** and an OpenAPI 3.1 spec on `/api/v1`. [API](docs/01-Architecture/API.md)

## Security

- Sign-in required on every page and API route (username/password or Microsoft); HTTPS by default in Docker.
- Three separate Entra ID apps: Reporting (read + mail), Automation (write, only if connected), and AI Agents (read-only).
- Credentials are encrypted with AES-256-GCM using `ARGUS_MASTER_KEY`. Back up `.env`: without that key, stored credentials cannot be recovered.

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
