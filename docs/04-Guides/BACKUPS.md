# Backups and Retention

Argus stores its state in a single SQLite database and takes automatic snapshots every day.

## Automatic snapshots

- **Daily at 03:17** (Argus timezone), Argus snapshots the entire database using SQLite `VACUUM INTO`. If the server was off at 03:17, the missed snapshot runs two minutes after the next start.
- **Before upgrades:** Argus takes a pre-migration snapshot before applying database migrations. If the snapshot fails, the upgrade stops.
- **Location and permissions:** snapshots are written to `backups/` next to the database (in Docker: the host folder `./backups`, mounted at `/app/backups`), named `argus-<UTC time>-<daily|pre-migrate|manual>.db`, readable only by the Argus user (mode `0600`).
- **Retention on disk:** keeps the newest 7 daily snapshots (`ARGUS_BACKUP_KEEP`), plus 3 pre-migration and 3 manual snapshots.

Run backup commands manually from the host:

```bash
docker compose exec argus bun run db:backup                 # take a snapshot now
docker compose exec argus bun run db:backup --list          # list local snapshots
```

The snapshots are plain files in `./backups` on the host, so `docker compose down -v` leaves them alone.

> A snapshot on the same disk will not survive losing that disk or server. Turn on an off-server copy below, copy `backups/` elsewhere, or mount a backup drive at `./backups`. Don't put it in a OneDrive, Dropbox or iCloud synced folder.

## Restore from a local snapshot

Vault credentials inside a snapshot remain encrypted. You must restore with the **same `ARGUS_MASTER_KEY`** that was active when the snapshot was taken. Keep `secrets/argus_master_key` backed up separately from the server.

1. Stop Argus (`docker compose down`).
2. Replace the database file (`data/argus.db`) with the snapshot file.
3. Delete any `argus.db-wal` and `argus.db-shm` files next to it.
4. Start Argus (`docker compose up -d`) with the same `ARGUS_MASTER_KEY`.

**Going back to v0.9.2 or older:** those versions can't read credentials saved by a newer one. `./install.sh rollback` handles this, because it restores the database from before the update. If you install an older version yourself, also restore a snapshot taken before the update, or enter the credentials again.

## Off-server copy (S3, S3-compatible, Azure Blob)

Configure **Settings → Backups → Off-server copy** to upload every daily and manual (*Back up now*) snapshot to storage you own.

Argus stores the storage credential encrypted in its vault and uses it only to **write** new objects. It never lists, reads, or deletes remote files, so you can give Argus a write-only credential and expire old copies with your provider's lifecycle rules.

| Storage | On the provider's side | In Argus |
|---------|------------------------|----------|
| **Amazon S3** | A bucket (versioning on) and an IAM user/role allowing only `s3:PutObject` on `arn:aws:s3:::BUCKET/PREFIX*`; create an access key | Bucket, region, access key ID, secret access key |
| **S3-compatible** (Cloudflare R2, Backblaze B2, Wasabi, MinIO…) | A bucket and an access key that can write objects to it | Endpoint URL, bucket, region (`auto` for R2), access key ID, secret |
| **Azure Blob Storage** | A storage account and container; a SAS token with only **Create** + **Write** and an expiry you will renew | Container URL and SAS token (or the Blob SAS URL in one field) |

- **Encryption:** copies are encrypted before upload by default (AES-256-GCM, key derived from `ARGUS_MASTER_KEY`) and named `<prefix>argus-<time>-<kind>.db.enc`.
- **Testing & audit:** **Save and test** writes a small `argus-connection-test.txt` file to verify access. Every upload is recorded in the audit log (`backup.remote_upload`), and failed uploads appear on the **Settings → Backups** page.

### Restore an encrypted off-server copy

1. Download the `.db.enc` file from your storage provider.
2. Decrypt it on a host with the same `ARGUS_MASTER_KEY`:

   ```bash
   bun run db:backup --decrypt argus-….db.enc argus.db
   ```

3. Follow the local restore steps above.

## History retention

Right after the daily snapshot, Argus removes history older than **Settings → General → Data retention** (default 90 days):

- **Cleaned up:** report runs and logs, closed alert incidents, automation runs, and AI investigation runs.
- **Audit log:** kept for at least 365 days.
- **Never deleted:** unfinished runs, the newest run of each report, automation runs that still hold a change you can roll back, and AI investigations with a proposal waiting for approval.

Each daily pass is recorded in the audit log (`maintenance.backup`, `maintenance.retention`).

---

**See also:** [Install](../../INSTALL.md) · [Advanced settings](./ADVANCED.md) · [Security](../01-Architecture/SECURITY.md)
