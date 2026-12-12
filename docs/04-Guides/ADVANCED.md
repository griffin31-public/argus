# Advanced Setup and Operations

This guide covers manual installs, HTTPS certificates, Docker hardening, scaling with a separate worker, manual Microsoft 365 registration, password recovery, all advanced environment variables, and troubleshooting.

For the standard install, see [INSTALL.md](../../INSTALL.md).

---

## Manual installation

### Local (from source with Bun)

Requires [Bun](https://bun.sh) 1.3+ and `openssl`. Local runs serve plain HTTP on `localhost`.

```bash
bun install
export ARGUS_MASTER_KEY=$(openssl rand -hex 32)
bun run db:migrate      # apply schema and indexes to ./data/argus.db
bun run db:seed         # seed the one shared default report template + M365 integration records
bun run build && bun run start   # prod → http://localhost:8100
# or development:
bun run dev             # dev on port 8100
bun run dev:isolated    # isolated dev → http://localhost:8101 (./data/argus-dev.db)
```

### Docker (manual Compose)

Prebuilt multi-arch images (`linux/amd64`, `linux/arm64`) are published to GHCR as `ghcr.io/griffin31-public/argus:latest` (`main`), `ghcr.io/griffin31-public/argus:dev` (`dev`), and version tags `v*`.

```bash
export ARGUS_MASTER_KEY=$(openssl rand -hex 32)
docker compose pull && docker compose up -d         # prod (port 8100, argus-data)
docker compose up --build -d                        # build image locally instead of pulling
docker compose -f docker-compose.dev.yml up -d      # isolated dev (port 8101, argus-dev-data)
```

---

## HTTPS and certificates

The container serves **HTTPS only** without needing an external reverse proxy: Next.js listens on loopback inside the container behind a Bun HTTPS front on `PORT` (`8100`).

- **Self-signed certificate (default):** on first boot Argus generates an RSA-2048 certificate (valid 397 days) for `localhost`, `127.0.0.1`, `::1`, and any names/IPs in `ARGUS_TLS_HOSTNAMES`. It lives in `/app/data/tls/` with the private key encrypted using `ARGUS_MASTER_KEY` (AES-256-GCM). The SHA-256 fingerprint is printed in `docker logs argus`.
- **Automatic renewal:** regenerated at boot when within 30 days of expiry, when `ARGUS_TLS_HOSTNAMES` changes, or when `ARGUS_MASTER_KEY` changes.
- **Browser warning:** expected with the self-signed certificate. Verify the fingerprint against `docker logs argus` once, or import `/app/data/tls/cert.pem` into your trust store.
- **Reach Argus by hostname or IP:** set `ARGUS_TLS_HOSTNAMES=argus.lan,192.168.1.20` and run `docker compose up -d` to regenerate the certificate.
- **Your own certificate:** mount your PEM files and set `ARGUS_TLS_CERT_FILE` and `ARGUS_TLS_KEY_FILE` (see the commented example in `docker-compose.yml`). Argus then also sends HSTS.
- **Plain HTTP (local experiments only):** set `ARGUS_TLS=off`.

Check health using the container's certificate:

```bash
docker cp argus:/app/data/tls/cert.pem ./argus-cert.pem
curl -s --cacert ./argus-cert.pem https://localhost:8100/api/health
# Anonymous response: {"success":true,"data":{"status":"healthy","timestamp":"..."}}
```

For scripts calling the API, use an API token from **Settings → API** on `/api/v1` (see [API.md](../01-Architecture/API.md)).

---

## Container hardening and Docker secrets

`docker-compose.yml` runs Argus with a **read-only root filesystem** (only the data volume, `/tmp`, and Next's cache are writable), **no Linux capabilities** (`cap_drop: [ALL]`), `no-new-privileges`, a memory limit (`ARGUS_MEM_LIMIT`, default `2g`), and `pids_limit: 512`. The image includes production dependencies only, with Bun pinned to `.bun-version`.

### Master key as a Docker secret

When `ARGUS_MASTER_KEY` is in the environment, anyone who can run `docker inspect` can read it. To store it in a file instead:

```bash
mkdir -p secrets && (umask 077; openssl rand -hex 32 > secrets/argus_master_key)
sudo chown 1000:1000 secrets/argus_master_key   # container's bun user
```

In `docker-compose.yml`, remove the `ARGUS_MASTER_KEY:` line and uncomment `ARGUS_MASTER_KEY_FILE` plus the two `secrets:` blocks. When moving an existing install, put the **same** key in the file or the vault cannot be decrypted. Setting both variables is an error.

### Ollama on the Docker host

Inside a container, `localhost` refers to the container itself. The default Ollama URL in **Settings → AI** inside Docker is `http://host.docker.internal:11434/v1` (mapped by Compose). Ensure Ollama listens on an address the container can reach (for example `OLLAMA_HOST=0.0.0.0`).

---

## Scaling with a separate worker container

By default, `docker-compose.yml` runs a **single container** (`argus`, `ARGUS_PROCESS_ROLE=all`) that handles the web UI, scheduler, and all runs. This is enough for most installs.

To split scheduling and runs into a dedicated container — so UI restarts never interrupt long runs, or to isolate workload — add the optional worker overlay:

```bash
docker compose -f docker-compose.yml -f docker-compose.worker.yml up -d
```

Both services use the same image and `argus-data` volume:

- **`argus`** (`ARGUS_PROCESS_ROLE=web`): HTTPS, UI, API, and database migrations at start.
- **`argus-worker`** (`ARGUS_PROCESS_ROLE=worker`, `bun run worker`): cron scheduler, daily backup/retention, and every report, automation, and AI investigation run.

How the queue works across processes:

- Scheduled runs and **Run now** add rows to `run_queue`. The worker claims each row with a 30-second renewable lease.
- If a worker stops mid-run, the lease expires and the run is retried (up to 3 attempts for reports and automations, 2 for AI investigations).
- **Enforce safety:** once an Enforce automation enters its Microsoft Graph write phase, it is **never** retried automatically. Argus marks it *interrupted* and disables the policy. Review the run in **Automations**, verify any *unconfirmed* actions in Microsoft 365, and decide whether to keep or roll back confirmed changes before re-enabling (Audit can still be run manually while disabled).
- **Priority and catch-up:** **Run now** runs ahead of a scheduled backlog. Each cron fire is queued once; if the worker was down at fire time (for example during an upgrade), missed fires within the last hour are queued on restart if nothing ran since.
- Schedule edits made in the UI reach the worker within 15 seconds. Signed-in `GET /api/health` reports queue depth and live workers.

---

## Manual Microsoft 365 setup

Use **Advanced settings** on **Settings → Integrations → Microsoft 365 Reporting** (or **Automation** / **AI Agents**) when Conditional Access blocks Microsoft Device Login or you prefer to register the Entra app yourself:

1. Enter your **Tenant ID** and **Client ID** (plus **Client Secret** if not using a certificate) and save. Credentials are encrypted in the vault.
2. **Certificate (recommended):** generate a local X.509 certificate in Argus and download `.cer`, or upload your own. Register it on the Entra app using the Azure CLI or PowerShell snippet shown in the card.
3. **Grant permissions:** click **Authorize** (declares and grants admin consent) or run the **One-time setup** script, then click **Re-validate** until all permissions show granted.
   - For the Automation app, scope mode defaults to **all catalog scopes on create** and **active-policy scopes on upgrade** (upgrades only add permissions and never remove existing ones).
4. **Dedicated sender mailbox:** pick an existing Microsoft 365 mailbox or run the Exchange Online Shared Mailbox + RBAC-for-Applications PowerShell script (`argus@yourdomain.com`), verify it, then send a test email.

Reports are sent from the configured sender address (**Settings → General → From address**, otherwise the integration mailbox). **Test Connection** shows which sender address Argus will use.

---

## First admin, password recovery and outbound URLs

- **First admin:** set `ARGUS_ADMIN_USERNAME` (default `admin`) and `ARGUS_ADMIN_PASSWORD` (or `ARGUS_ADMIN_PASSWORD_FILE` for a Compose secret) before the first start. Leave the password empty and Argus generates one and prints it to its log once (`docker logs argus 2>&1 | grep "Admin password"`); it asks for a new one at first sign-in. These only seed an empty database.
- **Other users:** an admin adds them under **Users & roles** and passes on the one-time password Argus shows once. A user who forgot their password asks an admin to reset it (a new one-time password, shown once). Nothing is emailed.
- **Reset a password from the host** (for an admin who forgot theirs; also creates the account if it does not exist, and makes it an enabled admin):

  ```bash
  docker exec argus bun run auth:reset-password <username>
  # local install:
  bun run auth:reset-password <username>
  ```

- **Outgoing webhooks and AI endpoints:** webhooks cannot target loopback, private, link-local, or cloud metadata addresses (`169.254.169.254`). To allow an internal receiver such as n8n, list its host in `ARGUS_ALLOWED_PRIVATE_HOSTS`. AI model servers (such as Ollama or LM Studio) may be on your LAN, but never on link-local addresses.

For sign-in throttling, session revocation, roles, and cross-site write protection, see [SECURITY.md](../01-Architecture/SECURITY.md).

---

## Advanced environment variables

Main variables (`ARGUS_MASTER_KEY`, `PORT`, `ARGUS_BIND`, `ARGUS_TLS_HOSTNAMES`, `ARGUS_TLS_CERT_FILE` / `ARGUS_TLS_KEY_FILE`) are in [INSTALL.md](../../INSTALL.md).

| Variable | Default | Purpose |
|----------|---------|---------|
| `ARGUS_MASTER_KEY_FILE` | — | Read the master key from a file (Docker secret) instead of `ARGUS_MASTER_KEY`; do not set both |
| `ARGUS_DB_PATH` | `./data/argus.db` | SQLite database file path |
| `ARGUS_BACKUP_DIR` | `backups/` next to DB | Directory for database snapshots |
| `ARGUS_BACKUP_KEEP` | `7` | Number of daily snapshots to keep (pre-migration and manual keep 3 each) |
| `ARGUS_ALLOWED_PRIVATE_HOSTS` | — | Comma-separated private hosts/IPs that webhooks may call (e.g. `n8n.lan,10.0.0.9`) |
| `ARGUS_MAX_CONCURRENT_RUNS` | `4` | Max reports and automations running at the same time |
| `ARGUS_PROCESS_ROLE` | `all` | `all` = single container (default); `web` = UI/API only; `worker` = scheduler + runs (`docker-compose.worker.yml`) |
| `ARGUS_ADMIN_USERNAME` | `admin` | First admin's username (used once, on an empty database) |
| `ARGUS_ADMIN_PASSWORD` | — | First admin's password; empty = generated and printed to the log |
| `ARGUS_ADMIN_PASSWORD_FILE` | — | Read the first admin's password from a file (Compose secret); do not set both |
| `ARGUS_AUTH_MODE` | `password` | Sign-in gate (`password` = username and password; `off` only on an unreachable host; `access-key` accepted as an old alias) |
| `ARGUS_ACCESS_KEY_MODE` | `on` | Set `off` to disable the derived machine key once scripts use API tokens from **Settings → API** |
| `ARGUS_TLS` | `on` | Container HTTPS on `PORT` (`off` serves plain HTTP) |
| `ARGUS_MEM_LIMIT` | `2g` | Docker Compose container memory limit |

---

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `/api/health` 500 `no such table: vault` | Run `bun run db:migrate && bun run db:seed` (`install.sh` runs these for you). |
| `docker compose down` errors about `ARGUS_MASTER_KEY` | Export the key first: `export ARGUS_MASTER_KEY=$(grep ^ARGUS_MASTER_KEY= .env \| cut -d= -f2)`. |
| First admin password missing from the log | Restart Argus (`docker restart argus`): until someone signs in, each start prints a new one. After that, run `docker exec argus bun run auth:reset-password admin`. |
| Forgot the password | Ask an admin to reset it under **Users & roles**, or run `docker exec argus bun run auth:reset-password <username>`. |
| "Too many failed attempts" | Wait the time shown or sign in from another device; an admin can also reset the password. |
| Can't reach Argus from another machine | Use `https://` (plain HTTP is refused), set `ARGUS_BIND=0.0.0.0` in `.env` (the default `127.0.0.1` keeps Argus on the host), and add the hostname or IP to `ARGUS_TLS_HOSTNAMES`. |
| Browser says the certificate is not trusted | Expected for the self-signed certificate. Compare its fingerprint in `docker logs argus`, or mount your own cert with `ARGUS_TLS_CERT_FILE`/`ARGUS_TLS_KEY_FILE`. |
| Port 8100 in use | Set `PORT`, run `./install.sh dev` (port `8101`), or stop the other process. |
| Credentials won't decrypt after a key change | Restore the original `ARGUS_MASTER_KEY` from your `.env` backup, or re-enter credentials in **Settings → Integrations**. |
| Webhook or AI URL "is not allowed" | The target is on a private or link-local address. For an internal webhook receiver, add its host to `ARGUS_ALLOWED_PRIVATE_HOSTS`. |
| Device Login blocked by Conditional Access | Use [Manual Microsoft 365 setup](#manual-microsoft-365-setup) under **Advanced settings**. |
| `AADSTS50011` redirect mismatch on Authorize | Register the exact `<origin>/api/integrations/microsoft365/authorize/callback` (scheme, host, and port) on the Entra app. |
| "Consent pending — can't read grants yet" | Normal before permissions are granted; click **Authorize** or run the **One-time setup** script. |
| Permissions still missing after "Grant admin consent" | That button only consents already-declared permissions. Use **Authorize** or the **One-time setup** script, which declare them first. |
| Auth fails (not permissions) | Check Tenant ID, Client ID, and Client Secret **Value** (not the secret ID) and expiry. |
| Email not sending | Confirm the sender mailbox exists in Microsoft 365 and `Mail.Send` is granted. **Test Connection** shows the active sender address. |
| Security or Conditional Access report returns 403 | `SecurityAlert.Read.All`, `Policy.Read.ConditionalAccess`, or `CustomSecAttributeAuditLogs.Read.All` is not granted yet. Click **Authorize** once and **Re-validate**. |
| "Directory writes are off" when creating an Entra group | Entra group writes are opt-in on the Reporting integration page; turn them on and grant consent again. |

---

**See also:** [Install](../../INSTALL.md) · [Setup](./SETUP.md) · [Backups](./BACKUPS.md) · [Security](../01-Architecture/SECURITY.md)
