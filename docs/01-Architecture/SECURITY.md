# Security

> **Where:** `src/proxy.ts` (gate), `src/lib/auth/` (roles, sessions), `src/services/auth/` (accounts,
> first admin, users, API tokens), `src/services/vault/` (encryption),
> `src/lib/outbound-url.ts` (SSRF guard)

---

## Summary

1. **One secret outside the database:** `ARGUS_MASTER_KEY` (or a file via `ARGUS_MASTER_KEY_FILE`).
   Every other credential is encrypted in the vault.
2. **Everyone signs in.** Password accounts with a role (admin or viewer). The first admin comes
   from the host; scripts use an API token on `/api/v1`. Argus is meant to stay on the host or a
   private network, not the open internet.
3. **Three Entra apps with separate permissions:** reporting (read + `Mail.Send`), automation
   (read-write, used only by automations), AI agents (read-only).
4. **Tenant changes are guarded.** Automations start in Audit, Enforce is admin-only, every change
   is journalled with its rollback, and changes without a rollback are labelled irreversible.
5. **Audit log:** sign-ins, user changes, grants, deploys, enforce runs and rollbacks.

---

## Master key

- 64 hex characters (32 bytes): `openssl rand -hex 32`. `install.sh` writes it to `.env`.
- `ARGUS_MASTER_KEY_FILE` reads it from a file instead (Docker or Compose secrets), so it does not
  show in `docker inspect`. Setting both variables is an error. The file is not passed on to
  `next start`'s environment; that process reads the file itself.
- It is never written to the database, logged or returned by the API.
- It encrypts the vault and derives the session-signing key, the machine key, the
  TLS key encryption and the default backup encryption key. **If it is lost, stored credentials
  and encrypted backups cannot be recovered.** Rotating it ends every session.

## Vault

- AES-256-GCM, a fresh 12-byte IV and a 16-byte auth tag per value.
- Each value is bound to its key name, so a value copied to another row doesn't open. Values saved
  by v0.9.2 or older have no binding: Argus still reads them, never shows any part of them, and
  rewrites them all at once right after the next successful daily backup.
- Holds Entra app secrets and private keys (per app), AI provider API keys, remote-backup
  credentials and the TLS key.
- The API never returns a value; settings pages show only whether a credential is set.
  Changing an app's credentials clears its cached token.

---

## Microsoft 365 access

| App | Permissions | Notes |
|---|---|---|
| Reporting | the read scopes of the 20 reports, plus `Mail.Send` | read-only except `Mail.Send` (Argus never writes Entra groups for email); also holds the Drift Monitoring scopes when drift runs on it |
| Automation | the read and write scopes of the 18 automations | used only by automation runs; a new app gets every catalog scope, an upgrade adds the active policies' scopes |
| AI Agents | read scopes only | a scope that writes (`ReadWrite`, `Send`, `Manage`) is never requested |
| Drift Monitoring | `ConfigurationMonitoring.ReadWrite.All`, the read scopes of the drift packs, `AuditLog.Read.All` | runs on the Reporting app when it is turned on during the first setup, or on its own app (Settings → Integrations → Drift Monitoring); the one write scope manages Microsoft's configuration monitors and snapshots, never a tenant setting. Microsoft's UTCM service principal (`03b07b79-…`) gets read-only scopes to take the snapshots. The Purview retention pack also needs Compliance Administrator on that principal: an admin gives it from the pack in the Catalog, after a warning, and it never comes with setup or an app update. The grant is in the audit log, and that entry is kept for good |

All of them authenticate app-only (client credentials) with a certificate (`RS256` client assertion)
or a client secret; tokens are cached in memory per app. The exact list for each app is on its
settings page and at `GET /api/integrations/{provider}/required-permissions`.

`Mail.Send` as an application permission can send as any mailbox in the tenant unless you restrict
it in Exchange Online (an application access policy or RBAC for Applications). Argus does not apply
that restriction for you.

One-click setup uses a device-code sign-in by a Global Administrator to create the app, upload the
certificate and grant the permissions. Argus does not keep that sign-in.

---

## Access gate

`src/proxy.ts` runs before every request. Only the sign-in page and its APIs (`/api/auth/login`, `/logout`, `/setup`),
static assets and `/api/health` are public;
anonymous `/api/health` returns only `status` and `timestamp`. Everything else needs one of:

- **Session cookie** `argus_session` from a password sign-in: `HttpOnly`,
  `SameSite=Lax`, `Secure` behind HTTPS, 12-hour expiry, HMAC-signed and naming the user
  (`v2.<expiresAt>.<username>.<sig>`). The signature is checked with Web Crypto; the proxy
  then looks the user up on every request (role, disabled, revoked sessions).
- **Bearer machine key** — `Authorization: Bearer argus_…` for scripts and CI smoke checks
  (identity `api-key`). Not shown in the UI.

The proxy forwards the authenticated identity as `x-argus-user` (a client-sent value is
always dropped); sign-ins, failures, setup and password changes are written to the audit trail.

### Accounts and sign-in

- `users` table: username (lowercased, unique) and an **argon2id** hash (`Bun.password`).
- **First admin (pgAdmin style):** whoever controls the host controls Argus. While the
  database has no account, Argus creates one admin on start (first health probe, sign-in
  page or sign-in): `ARGUS_ADMIN_USERNAME` (default `admin`) with `ARGUS_ADMIN_PASSWORD` or
  `ARGUS_ADMIN_PASSWORD_FILE` (a Compose secret). With no password set it generates a
  one-time password (14 characters) and prints it to the log (`docker compose logs argus`). Either way it
  asks for a new password at first sign-in. Until someone signs in, each start replaces it with a new one and
  prints that (a recreated container starts with an empty log); a password from the variables
  is never replaced. The variables only seed an empty database; changing them later
  does nothing (`src/services/auth/first-admin.ts`).
- **More users:** an admin adds them on the Users page. Argus shows a one-time password
  (14 characters, ~80 bits) once, for the admin to pass on, and stores only its hash; the
  user must choose their own password before anything else works. That screen doesn't ask
  for the one-time password again: the sign-in just proved it, and the session can do
  nothing else. Changing a password later needs the current one. Nothing is emailed.
- **Throttling, not lockout:** failures are counted per address + username (3 free, then
  1 s doubling to 15 min), per address (20 free across usernames, same delays) and per
  username from any address (10 free, at most 30 s). The client address is the right-most
  `X-Forwarded-For` entry, which the container's HTTPS front sets to the real peer. A
  correct sign-in clears the address + username and username counts; counts expire after
  an hour without failures and live in memory. Unknown usernames cost the same as wrong
  passwords and return the same message.
- **Cross-site writes:** the proxy refuses (403) a POST/PUT/PATCH/DELETE whose
  `Sec-Fetch-Site` is not `same-origin`/`none` or whose `Origin` host differs from the
  request host (`X-Forwarded-Host` behind the HTTPS front). Requests without these headers
  (scripts with the bearer key) are unaffected. This adds to `SameSite=Lax`.
- **Content Security Policy:** every page is served with a policy that lets scripts run only
  with a nonce made for that request (`'strict-dynamic'`, no `'unsafe-inline'` or
  `'unsafe-eval'` for scripts), plus `object-src 'none'`, `base-uri 'self'`,
  `form-action 'self'` and `frame-ancestors 'self'` (`src/lib/csp.ts`, set in `src/proxy.ts`).
  Injected markup can't run script even if it slips past escaping. Styles allow inline
  (style attributes, email previews), and images may load from `https:` and `data:`. Pages
  are rendered per request for this, never prerendered. The OAuth pop-up page sends its own
  stricter policy for its one inline script.
- **Outbound URLs (SSRF):** webhook URLs are checked on save and again before each
  delivery: loopback, RFC 1918, CGNAT, link-local, multicast, reserved and IPv6
  ULA/link-local addresses are refused (also when a name resolves to one, or for IPv4-mapped
  IPv6), unless the host is in `ARGUS_ALLOWED_PRIVATE_HOSTS`; redirects are not followed.
  AI base URLs may be on the LAN (Ollama) but not link-local (cloud metadata).
  Webhook deliveries, AI calls to a typed base URL and Azure backup uploads look the name up
  once and connect to the address that passed the check (`src/lib/outbound-fetch.ts`), with
  the original name kept for the Host header and the TLS certificate check, so a DNS answer
  that changes between check and connect (DNS rebinding) can't reach the inside. Not pinned:
  IP addresses (checked as typed), hosts in `ARGUS_ALLOWED_PRIVATE_HOSTS`, requests through
  an `HTTPS_PROXY`/`HTTP_PROXY` from the environment (the proxy resolves the name), and S3
  uploads (the S3 client resolves the endpoint itself; it is checked before each upload).
- **Recovery:** an admin resets a user's password on the Users page (a new one-time
  password, shown once; the user's sessions end). An admin who forgot their own runs
  `bun run auth:reset-password <username>` on the host, which sets a random password
  (creating the account if needed) and makes it an enabled admin. There is no
  self-service "forgot password".
- **Session revocation:** each user has a `sessions_revoked_at` time. A session issued
  before it (issue time = signed expiry − 12 h), or before the account was created, is
  rejected and its cookie cleared, so it ends on its next request. It is set when the user
  changes their password (their current browser gets a fresh session), when an admin
  resets the password, disables the user or clicks **Sign out everywhere**, when the host
  CLI resets the password, and by **Sign out other sessions** on My account. The
  creation-time check means a removed user's cookie never works for a new account with the
  same username. The machine key has no session and is not affected.

Anonymous API calls get `401 UnauthorizedError`; pages redirect to `/login?next=…`
(same-site paths only). An API route that checks the role itself (`requestRole()` in
`src/services/auth/identity.ts`) also answers `401` when a request has no known role.
Only with `ARGUS_AUTH_MODE=off` does a request without a role act as admin.

Both keys are derived from `ARGUS_MASTER_KEY` with HMAC-SHA256 under separate labels
(`src/lib/auth/access.ts`), so the gate adds no secret to `.env`:

| Derived value | Label | Purpose |
|---------------|-------|---------|
| Machine key | `argus:access-key:v1` | Bearer key for scripts/CI; print with `bun run auth:access-key` |
| Session key | `argus:session:v1` | Signs session cookies |

Rotating the master key rotates the machine key and ends every session.
`ARGUS_AUTH_MODE=password` is the default (`access-key` is still accepted as an old alias); `ARGUS_AUTH_MODE=off` disables the gate for a host nobody else can reach.
The HTTPS front overwrites client-sent `X-Forwarded-*` headers, so session cookies are
always `Secure` in the container. HSTS is sent only with a provided (CA-signed) certificate.

**Not yet:** a list of a user's active sessions (revocation ends all of them at once).

### API tokens and the external API (`/api/v1`)

Outside callers use **API tokens** created by an admin in **Settings → API**, not the
machine key. A token looks like `argus_pat_<43 chars>` (256 random bits) and is sent as
`Authorization: Bearer argus_pat_…`.

- **Stored hashed:** only the SHA-256 of the token is kept (`api_tokens.token_hash`), plus a
  visible prefix (`argus_pat_Ab12Cd34`) to recognise it. The token is shown once, at creation.
- **Own role:** Viewer or Admin, checked by the same role table as users
  (`src/lib/auth/roles.ts`). Body-dependent rules (Enforce) still apply.
- **Expiry and revocation:** 30/90/180/365 days or no expiry; revoking takes effect on the
  next request. Creating and revoking are recorded in the audit log (`api_token_create`,
  `api_token_revoke`). Requests are attributed to `token:<prefix>`.
- **Tied to its creator:** a token stops on the next request when the account that created it is
  disabled or deleted, and shows as **Stopped** in Settings → API. Enabling the account starts it
  again, so revoke the token too if it should never come back. A new account with the same name
  doesn't. Tokens created with the machine key, or with `ARGUS_AUTH_MODE=off`, have no such account.
- **Never more than its creator:** an Admin token acts as Viewer while the account that created it is
  a Viewer, from the next request. It is an Admin token again if the account is an Admin again.
- **v1 only:** tokens work only on `/api/v1/…`. The proxy forwards `/api/v1/<path>` to the
  existing handler at `/api/<path>` only for operations listed in
  `src/lib/openapi/operations.ts`; anything else under `/api/v1` is `404`/`405`. Tokens can't
  reach users, tokens, vault or other UI-only endpoints, and can't create more tokens.
- **Spec:** `GET /api/v1/openapi.json` (any signed-in role) or `bun run openapi` prints the
  OpenAPI 3.1 document, generated from the same Zod schemas the routes validate with.

The machine key stays on for CI and smoke checks. Set `ARGUS_ACCESS_KEY_MODE=off` to turn it
off once every script uses a token.

### Roles

| Role | Can |
|---|---|
| Viewer | read dashboards, activity, catalog and reports |
| Admin | everything: reports, automations, investigations, users, API tokens, integrations, secrets, backups, AI settings, switching automations to Enforce, rollbacks, approving AI proposals |

One table in `src/lib/auth/roles.ts` decides the minimum role per request. The role is read from the
database on every request, so a role change, a disabled account or a revoked session applies at once.
The last active admin can never be removed, disabled or demoted.

### Network

Docker Compose publishes the port on `127.0.0.1` by default (`ARGUS_BIND`), so only the host
reaches Argus. To reach it from other machines, set `ARGUS_BIND=0.0.0.0` (HTTPS and sign-in
still apply), or keep it local behind a reverse proxy, VPN or SSH tunnel.

---

## Tenant-change safeguards

- Automations are created in **Audit** (dry-run). Enforce needs an admin, an explicit confirmation
  and a finished Audit run of the current settings.
- `plan()` runs behind a guard that refuses any Graph write. `maxActionsPerRun` halts a run that
  would change too much.
- Every Enforce action is journalled before the Graph call, with its before-state and rollback. A run
  interrupted mid-write is never replayed; its policy is disabled for review.
- A planned change without a rollback is marked **irreversible** (the automation contract requires
  it) and shown with a red badge before Enforce.
- Dates Graph reports as "never" (`0001-01-01`) count as unknown, so nothing acts on them.

## AI investigations

- Experimental and off until an admin accepts the notice
  ([disclaimer](https://argus.griffin31.com/disclaimer#ai)). Before that, the server refuses saving a
  provider, listing models and testing.
- Tools are read-only: reports, Graph `GET` through the read-only AI Agents app, and suggesting an
  automation. A suggestion is stored as a proposal; only an admin can approve it, and it becomes an
  Audit-mode policy.
- Tenant data is sent to the model provider you choose. Use a local model (Ollama) if it must not
  leave your network.

---

## Network and container

- HTTPS by default: a self-signed certificate made on first start (its key encrypted with the
  master key in `/app/data/tls/`) or your own with `ARGUS_TLS_CERT_FILE` / `ARGUS_TLS_KEY_FILE`.
  Next.js listens only on `127.0.0.1:8180` inside the container. HSTS is sent only with your own
  certificate.
- The container runs as a non-root user with a read-only root filesystem, all Linux capabilities
  dropped, `no-new-privileges`, and memory and PID limits (`docker-compose.yml`).
- Webhook URLs and AI base URLs pass the outbound-URL guard (see above).
- Backups: snapshots on disk are mode 0600; off-server copies are encrypted before upload by default,
  and Argus only writes to remote storage, never reads, lists or deletes.

## Audit log

The `audit` table is append-only and kept at least 365 days. It records sign-ins and failures,
first-run setup, password and email changes, user and role changes, API token creation and
revocation, permission grants, app deploys, capability opt-ins, Enforce runs, rollbacks and
interrupted runs. It shows in Activity → Logs & events.

## Not protected against

- Someone with access to the host or the data volume and the master key.
- A malicious admin.
- Your AI provider's handling of the data you send it.

---

**See also:** [Architecture](./ARCHITECTURE.md) · [API](./API.md) · [Services](./SERVICES.md)
