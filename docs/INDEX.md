# Argus Documentation

> **Version:** 0.6.3
> **Last updated:** 2026-12-06

---

## Getting Started (Admins)

Start here to install Argus, connect Microsoft 365, and run your first reports.

| Document | Purpose |
|----------|---------|
| [Install Guide](../INSTALL.md) | Requirements, `./install.sh`, first sign-in, updating, main settings |
| [Setup Guide](./04-Guides/SETUP.md) | Connect Microsoft 365, sender mailbox, recipients, and starter reports |
| [Backups & Retention](./04-Guides/BACKUPS.md) | Daily snapshots, S3/Azure off-server copy, restore, and history retention |
| [Report Catalog](./04-Guides/report-catalog.md) | All built-in reports, what they answer, and required permissions |
| [Automations](./04-Guides/automations.md) | Automation catalog, Audit vs Enforce, safety guards, and rollback |
| [AI Investigations](./04-Guides/ai-investigations.md) | Optional read-only AI agents, model providers, and proposals |
| [Advanced Operations](./04-Guides/ADVANCED.md) | Manual install, custom HTTPS certs, separate worker container, all settings, troubleshooting |

---

## Architecture & Developer Docs

Technical reference for contributors and operators extending Argus.

| Document | Covers |
|----------|--------|
| [Architecture](./01-Architecture/ARCHITECTURE.md) | System overview, processes, pipelines, diagrams |
| [UI rules](./DESIGN.md) | Sidebar, list and settings pages, side panel, controls, words |
| [Security](./01-Architecture/SECURITY.md) | Master key, vault, sign-in, roles, API tokens, container hardening, audit log |
| [API](./01-Architecture/API.md) | REST endpoints, `/api/v1`, OpenAPI spec, authentication |
| [Services](./01-Architecture/SERVICES.md) | Reports, executor, scheduler, vault, Graph, dispatch, automations, AI agents |
| [Database](./01-Architecture/DATABASE.md) | SQLite schema, client, DAOs, migrations |
| [UI](./01-Architecture/UI.md) | Pages, components, navigation |
| [Testing](./01-Architecture/TESTING.md) | Test strategy, patterns, green gate |
| [Write a Report](./04-Guides/write-a-report.md) | Build a community report (YAML + Markdown) |
| [Email templates](./04-Guides/email-templates.md) | Markdown templates, Insert field, HTML and organization fields |

---

## Project Root

| Document | Purpose |
|----------|---------|
| [README.md](../README.md) | Project overview and quick start |
| [INSTALL.md](../INSTALL.md) | Installation and updates |
| [CHANGELOG.md](../CHANGELOG.md) | Release history |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | Local development setup and pull request workflow |
| [CLAUDE.md](../CLAUDE.md) | Maintainer and coding-agent reference |
| [AGENTS.md](../AGENTS.md) | Pointer to `CLAUDE.md` |

---

## Reading Order

### New admin?

1. [Install Guide](../INSTALL.md) — Get Argus running and create the first admin account
2. [Setup Guide](./04-Guides/SETUP.md) — Connect Microsoft 365 and turn on starter reports
3. [Report Catalog](./04-Guides/report-catalog.md) — See all built-in reports
4. [Backups & Retention](./04-Guides/BACKUPS.md) — Protect your database and master key

### Contributing or debugging?

1. [Architecture](./01-Architecture/ARCHITECTURE.md) — How the pieces fit together
2. [Services](./01-Architecture/SERVICES.md) — Business logic and pipelines
3. [Database](./01-Architecture/DATABASE.md) — Schema and DAOs
4. [API](./01-Architecture/API.md) — Route handlers and `/api/v1`
5. [Security](./01-Architecture/SECURITY.md) — Auth, vault, and permissions
6. [Testing](./01-Architecture/TESTING.md) — Unit, integration, and E2E checks
