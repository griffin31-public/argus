# API

> **Location:** `src/app/api/` (one `route.ts` per path)
> **Pattern:** thin handlers → services/DAOs → `ok()` / `fail()`
> **External API:** `/api/v1/…` with an OpenAPI 3.1 description at `/api/v1/openapi.json`

The UI talks to `/api/*`. Scripts and integrations should use the versioned external API under
`/api/v1`, which is the stable, documented subset.

---

## Response format

Every handler answers in the same envelope (`src/lib/api.ts`).

```json
{ "success": true, "data": { "...": "..." }, "meta": { "total": 100 } }
```

```json
{ "success": false, "error": { "code": "ValidationError", "message": "Invalid job name", "fields": { "name": "Required" } } }
```

```typescript
import { ok, fail } from "@/lib/api";
return ok(data);            // 200
return ok(data, { total }); // with meta
return fail(err);           // maps an ArgusError to its HTTP status, anything else to 500
```

Stack traces, secrets and internal paths are never returned.

## Errors

Typed errors live in `src/lib/errors.ts`.

| Error | HTTP |
|---|---|
| `ValidationError` | 400 |
| `UnauthorizedError` | 401 |
| `ForbiddenError` | 403 |
| `NotFoundError` | 404 |
| `ConflictError` | 409 (for example, a run is already queued or running) |
| `VaultError` | 500 |
| `GraphAuthError`, `GraphApiError`, `DispatchError`, `AiProviderError` | 502 |
| `UnavailableError` | 503 (for example, no worker is running to pick up a queued run) |

The proxy also answers `403 PasswordChangeRequired` while a user still has a one-time password.

---

## Authentication and roles

`src/proxy.ts` checks every request before it reaches a handler.

- **Who can call:** a signed-in user (session cookie), an API token on
  `/api/v1`, or a script with `Authorization: Bearer <access key>` (print the derived machine key
  with `bun run --silent auth:access-key`, or `docker compose exec argus bun run --silent auth:access-key`;
  set `ARGUS_ACCESS_KEY_MODE=off` once scripts use API tokens). Public paths are sign-in and sign-out,
  the first-run check `GET /api/auth/setup` and the minimal `GET /api/health`.
- **Roles:** `viewer` < `admin` (`src/lib/auth/roles.ts`). Reads need viewer and writes need admin,
  unless a rule says otherwise (your own password and sessions, template preview). Some reads are
  admin only too: users, API tokens, vault, backups and integration setup.
- **API tokens** (`argus_pat_…`, created on Settings → API) carry their own role and expiry.
  A token stops while the account that created it is disabled, and for good once it is deleted.
  It never has more access than that account has now.
  They work **only** on `/api/v1/…`; the unversioned `/api/…` refuses them with 403.
- **Cross-site writes** (another site's page sending POST/PUT/PATCH/DELETE) are refused with 403.
- **Sign-in throttling:** repeated failures slow sign-in down per address instead of locking the
  account. There is no general API rate limit.

See [SECURITY.md](./SECURITY.md) for the first admin, sessions and the access key.

## External API (`/api/v1`)

`/api/v1/<path>` is forwarded to `/api/<path>`, but only for the operations listed in
`src/lib/openapi/operations.ts`; anything else is 404 or 405. Fetch the current list, with
request and response shapes, from `GET /api/v1/openapi.json`.

Long work is asynchronous. `POST /api/v1/agents/{id}/run` returns the run as soon as the worker
has started it (status `running`); poll `GET /api/v1/agents/runs/{runId}` until the status is
`success`, `failed` or `interrupted`.

---

## Endpoints

Generated from the route files on `dev`. Roles follow the rules above.

### Health & capabilities

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/health` | DB connection, WAL mode, vault status. |

### Sign-in, accounts and sessions

| Method | Path | What it does |
|---|---|---|
| `POST` | `/api/auth/login` | Username + password → 12-hour session cookie. |
| `POST` | `/api/auth/logout` | Clear the session cookie. |
| `GET` | `/api/auth/me` | The signed-in identity and role (set by the proxy), plus display details. |
| `POST` | `/api/auth/password` | Change the signed-in user's password. |
| `POST` | `/api/auth/sessions/revoke` | Sign the current user out of every other browser and device. |
| `GET` | `/api/auth/setup` | Public. Creates the first admin from `ARGUS_ADMIN_*` if there is no account; says whether anyone has signed in yet. |
| `GET` | `/api/users` | Every account (no password hashes), by username. Add `?limit=` (1-500) for one page; pass `meta.nextCursor` back as `?cursor=` for the next. |
| `POST` | `/api/users` | Add a user; returns their one-time password once. |
| `PATCH` | `/api/users/{id}` | Role, disable/enable, name, email. |
| `DELETE` | `/api/users/{id}` | Remove an account. |
| `POST` | `/api/users/{id}/password` | New one-time password (returned once); signs the user out everywhere. |
| `POST` | `/api/users/{id}/sessions/revoke` | Sign this user out of every browser and device. |

### API tokens

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/api-tokens` | Every API token (never the secret or its hash). |
| `POST` | `/api/api-tokens` | Create a token. |
| `DELETE` | `/api/api-tokens/{id}` | Revoke a token; it stops working on the next request. |

### Report catalog & jobs

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/baselines/{jobId}` | Baseline metrics + current stats for a job. |
| `GET` | `/api/catalog` | Available report plugins with metadata. |
| `POST` | `/api/catalog/quick-enable` | Create a scheduled job using plugin defaults. |
| `GET` | `/api/catalog/drafts` | Report drafts in `data/community-drafts/`, with what to fix in each. |
| `DELETE` | `/api/catalog/drafts/{id}` | Delete a draft's files. |
| `POST` | `/api/catalog/drafts/{id}/check` | Run a draft once on live data and explain every row. Saves no run and sends no email. |
| `POST` | `/api/catalog/drafts/{id}/send` | Run the check again and email its preview to one address, marked [TEST]. |
| `POST` | `/api/catalog/drafts/{id}/move` | Once the report is in the catalog: move the draft's jobs to it and delete the draft. |
| `GET` | `/api/jobs` | List jobs (newest first) with their latest execution summary. Every job by default; `?limit=` (1-500) returns one page, and `meta.nextCursor` goes back as `?cursor=` for the next. |
| `POST` | `/api/jobs` | Create a job. |
| `GET` | `/api/jobs/{id}` | One job. |
| `PUT` | `/api/jobs/{id}` | Update a job. |
| `DELETE` | `/api/jobs/{id}` | Delete a job and unschedule it. |
| `GET` | `/api/jobs/{id}/executions` | Execution history for a job. |
| `POST` | `/api/jobs/{id}/run` | Trigger an immediate execution. |
| `GET` | `/api/jobs/{id}/schedule-preview` | Next 5 run times. |
| `POST` | `/api/jobs/{id}/snooze` | Pause scheduled fires for N hours/days (auto-resumes). |
| `DELETE` | `/api/jobs/{id}/snooze` | Clear the snooze and resume immediately. |
| `POST` | `/api/jobs/{id}/test-send` | Email a rendered sample of this job to `to`, or without it to the people of the alerts that cover the job. An invalid address is refused. |
| `GET` | `/api/onboarding/state` | First-run setup progress. Admin only. |
| `POST` | `/api/onboarding/starter-pack` | Idempotently create 4 recommended baseline jobs. |

### Run history & logs

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/alerts/incidents` | Recent failure-alert incidents and their notification attempts. |
| `GET` | `/api/executions/{id}` | Execution details plus its logs. |
| `GET` | `/api/executions/{id}/download` | Download the stored report as a rendered HTML file or every row the run found as CSV (Content-Disposition attachment), named after the job and the day of the run in the timezone from Settings, such as `argus-Risky-users-2026-12-27.csv`. Text cells that start with `=`, `+`, `-` or `@` get a leading `'` so a spreadsheet doesn't run them; a run with no stored rows (nothing found, or past the retention window) downloads its `key,value` summary instead. Each job's 10 latest runs keep every row; older runs, and runs from before v0.9.2, keep their first 50 (from before v0.9.2, a custom plugin's `rowLimit` if lower), and the file name then ends in `-first-50-rows-only.csv`. |
| `GET` | `/api/executions/{id}/preview` | The generated HTML report (raw). |
| `GET` | `/api/logs` | Report and automation logs merged newest first, keyset-paginated. |
| `GET` | `/api/activity` | Report runs, automation runs and audit events in one timeline, newest first, keyset-paginated. Filters: `area`, `outcome`, `q`, `from`, `to`. |
| `GET` | `/api/runs` | Report executions and automation runs merged newest first, keyset-paginated. |

### Automations

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/automations` | List all configured automation policies + latest run summary + recent runs. |
| `POST` | `/api/automations` | Create an automation policy (or deploy a curated solution pack in Audit mode). |
| `POST` | `/api/automations/actions/{actionId}/rollback` | Undo a previously applied Graph mutation using its snapshot rollbackPayload. |
| `GET` | `/api/automations/catalog` | List all built-in M365 automations, packs, and integration readiness. |
| `POST` | `/api/automations/provision` | Create (or reuse) the tenant object a catalog param needs. |
| `GET` | `/api/automations/runs/{runId}` | Inspect full run details, per-target pre/post JSON snapshots, and logs. |
| `GET` | `/api/automations/{id}` | Policy detail + catalog metadata + recent runs. |
| `GET` | `/api/automations/{id}/editor` | What the automation side panel needs. |
| `PUT` | `/api/automations/{id}` | Update policy settings (mode, params, schedule, status, maxActionsPerRun). |
| `DELETE` | `/api/automations/{id}` | Delete policy and unschedule cron task. |
| `POST` | `/api/automations/{id}/run` | Trigger an immediate Audit (Dry-Run) or Enforce execution. |

### AI investigations

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/agents` | Investigations with their latest run, plus what the editor needs. |
| `POST` | `/api/agents` | Create an investigation, or `{ templateId }` to add a built-in one. |
| `GET` | `/api/agents/proposals` | Automations suggested by investigations. |
| `POST` | `/api/agents/proposals/{id}` | Approve (creates an Audit-mode automation) or reject. |
| `GET` | `/api/agents/runs/{runId}` | One run with its tool steps and suggested automations. |
| `GET` | `/api/agents/{id}` | The investigation and its recent runs. |
| `PUT` | `/api/agents/{id}` | Edit. |
| `DELETE` | `/api/agents/{id}` | Delete with its runs. |
| `POST` | `/api/agents/{id}/run` | Start an investigation now. |
| `GET` | `/api/ai` | AI investigations settings (never returns keys) and the provider catalog. |
| `PUT` | `/api/ai` | Save provider, model and (optionally) a new API key. |
| `GET` | `/api/ai/connections` | Saved AI model connections (never the keys). |
| `POST` | `/api/ai/connections` | Add, change or remove a model connection. |
| `POST` | `/api/ai/enable` | Turn AI investigations on (accepting the notice) or off. |
| `DELETE` | `/api/ai/key` | Forget the stored API key of one provider. |
| `POST` | `/api/ai/models` | Live model list from the provider. |
| `POST` | `/api/ai/notice` | Accept the experimental-feature notice, which unlocks provider setup. |
| `POST` | `/api/ai/test` | Send one tiny prompt to the saved model. |

### Alerts

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/alerts` | List all alerts. |
| `POST` | `/api/alerts` | Create an alert. |
| `GET` | `/api/alerts/{id}` | Fetch one alert. |
| `PUT` | `/api/alerts/{id}` | Update an alert. |
| `DELETE` | `/api/alerts/{id}` | Delete an alert. |

### Integrations (Microsoft 365 apps, webhooks)

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/integrations` | All integrations with their webhook counts and whether each is set up. |
| `GET` | `/api/integrations/{provider}/audit` | Recent privileged-action audit entries. |
| `GET` | `/api/integrations/{provider}/app` | Which Entra app Drift runs on, and the extra roles Argus gave for it. Drift only. |
| `PUT` | `/api/integrations/{provider}/app` | Switch Drift between the Reporting app and its own app. |
| `POST` | `/api/integrations/{provider}/authorize` | Start the delegated admin sign-in (authorization code + PKCE). Returns the Entra URL for the popup and the redirect URI to register. Reporting app only. |
| `GET` | `/api/integrations/{provider}/authorize/callback` | The OAuth redirect target. |
| `GET` | `/api/integrations/{provider}/capabilities` | Last verified readiness per capability. |
| `GET` | `/api/integrations/{provider}/cert` | Read certificate metadata or download public .cer file. |
| `POST` | `/api/integrations/{provider}/cert` | Generate a new X.509 certificate locally & save private key to vault. |
| `GET` | `/api/integrations/{provider}/consent-url` | Admin-consent URL for Entra app permissions. |
| `POST` | `/api/integrations/{provider}/deploy/start` | Begin one-click Azure deployment. |
| `GET` | `/api/integrations/{provider}/deploy/{sessionId}` | Poll device-code login + provisioning steps. |
| `POST` | `/api/integrations/{provider}/disconnect` | Mark disconnected. |
| `POST` | `/api/integrations/{provider}/grant` | Programmatically grant missing Graph scopes. |
| `GET` | `/api/integrations/{provider}/mail-scope` | Whether Argus can send only from its sender mailbox, and the latest sends with their bounces. Reporting app only. |
| `GET` | `/api/integrations/{provider}/mailboxes` | List candidate M365 mailboxes + setup script. |
| `POST` | `/api/integrations/{provider}/mailboxes` | Select existing, verify dedicated, or send test email. |
| `GET` | `/api/integrations/{provider}/required-permissions` | The Graph application permissions Argus requests, plus a copy-paste PowerShell snippet to grant them. |
| `POST` | `/api/integrations/{provider}/test` | Live Entra auth + permission check for either M365 integration. |
| `GET` | `/api/integrations/{provider}/webhooks` | List webhooks for an integration (creating the integration if absent). |
| `POST` | `/api/integrations/{provider}/webhooks` | Add a webhook URL to an integration. |
| `PUT` | `/api/integrations/{provider}/webhooks/{id}` | Change a webhook. |
| `DELETE` | `/api/integrations/{provider}/webhooks/{id}` | Remove a webhook. |
| `POST` | `/api/integrations/{provider}/webhooks/{id}/test` | Send a synthetic test payload to a single webhook. |

### Drift monitoring

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/drift` | Packs, their saved settings in short, the changes found, and counts. |
| `POST` | `/api/drift/check` | Check now: Argus's own checks and the changes Microsoft found. |
| `PATCH` | `/api/drift/items/{id}` | Mark a change `accepted` (it becomes normal), `ignored` or `reverted`. |
| `POST` | `/api/drift/packs/{id}/enable` | Turn a pack on. The first time, today's settings are saved as normal in the background. |
| `POST` | `/api/drift/packs/{id}/toggle` | Pause or resume a pack. |
| `GET` | `/api/drift/packs/{id}/snapshot` | Progress of reading the current settings, then the settings by area. |
| `POST` | `/api/drift/packs/{id}/snapshot` | Start reading the current settings, to replace the saved ones. |
| `POST` | `/api/drift/packs/{id}/baseline` | Approve the settings that were read as the new normal. |

### Settings, maintenance windows & vault

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/maintenance-windows` | List all configured maintenance windows. |
| `POST` | `/api/maintenance-windows` | Create a recurring or one-off maintenance window. |
| `GET` | `/api/maintenance-windows/{id}` | Fetch a single maintenance window. |
| `PUT` | `/api/maintenance-windows/{id}` | Update or toggle a maintenance window. |
| `DELETE` | `/api/maintenance-windows/{id}` | Remove a maintenance window. |
| `GET` | `/api/settings` | General settings and the app version. Only an admin also gets the protected accounts. |
| `PUT` | `/api/settings` | Save general settings. `400` if no known setting was sent. |
| `GET` | `/api/settings/permissions` | Current mailbox permission status. |
| `POST` | `/api/settings/protected-accounts/check` | Look up a protected accounts list in the tenant. Reads only, saves nothing. |
| `GET` | `/api/vault` | Which credentials are stored (values are never returned). |
| `PUT` | `/api/vault` | Upsert one or more credentials (encrypted server-side). |
| `POST` | `/api/vault/test` | Validate stored credentials. |

### Updates

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/system/update` | What this install runs. An admin also gets the last check and the last update's progress; `?log=1` downloads its log. |
| `POST` | `/api/system/update` | Check GitHub now, turn the update check on or off, or start Update now. |

### Backups

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/backup` | Download jobs + alerts + automations + non-secret settings (no vault). |
| `POST` | `/api/backup` | Restore from a backup payload (validated before any write). |
| `GET` | `/api/db-backups` | Local snapshots and remote storage settings (no secrets). |
| `POST` | `/api/db-backups` | Take a snapshot now, and copy it off-server when remote storage is on. |
| `PUT` | `/api/db-backups/remote` | Save remote storage settings; new credentials go to the vault. |
| `DELETE` | `/api/db-backups/remote` | Stop uploading and delete the stored credentials. |
| `POST` | `/api/db-backups/remote/test` | Write a small test object with the saved settings. |

### External API

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/v1/openapi.json` | OpenAPI 3.1 description of the external API (any signed-in role). |

## Behaviour worth knowing

- **Runs go through the queue.** `POST /api/jobs/:id/run`, `POST /api/automations/:id/run` and
  `POST /api/agents/:id/run` add a row to `run_queue`; the worker runs it. A second run of the same
  target while one is queued or running gets `409`. With no worker running, the call returns `503`.
- **Delivery preflight.** Creating or activating a job returns `blockers` (`code`, `message`,
  `repairHref`). A job asked to be active that would email no one is saved as `disabled`.
  `deliveryMode: "none"` marks a job compute-only. `POST /api/jobs/:id/run` on a paused job runs as a
  diagnostic and sends no email.
- **Automations start in Audit.** `POST /api/automations` refuses `mode: "enforce"`. Switching to
  Enforce needs an admin, `confirmEnforce: true` and a finished Audit run of the current settings.
  Each applied action stores its rollback; actions without one are flagged `irreversible`.
- **Paging.** `/api/runs` and `/api/logs` are keyset-paginated: pass the returned `cursor`.

---

**See also:** [Services](./SERVICES.md) · [Database](./DATABASE.md) · [Security](./SECURITY.md) · [Architecture](./ARCHITECTURE.md)
