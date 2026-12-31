# Changelog

All notable changes to Argus are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.9.5] — 2026-12-31

### Upgrading

**Upgrading from a supported installation:** Back up your database and master key first. Installations on v0.9.0, v0.9.1, v0.9.2, v0.9.3 or v0.9.4 can use Update now. From v0.8.1, use the manual bridge in INSTALL.md.

- **If Microsoft 365 isn't connected yet,** connect it before you update from v0.9.4 or older.
- **From v0.9.3 or older,** also read the upgrade notes of the versions in between below.

### Changed

- The warning before you turn on a drift pack has a short line on how to check your current settings, with a link to Griffin31. The ✕ hides the line for good, and the warning stays.
- A downloaded run is named after its job and the day it ran, such as `argus-Risky-users-2026-12-27.csv`. Before, it was called `argus-execution-` and an ID. If a script looks for the old name, update it.

### Fixed

- While Argus learns a drift pack's settings, the bar keeps moving. Before, it stopped at two thirds and looked stuck.
- After you turn on a drift pack, the Catalog shows it as active once the settings are saved. Before, the **Turn on** button and its warning could come back until you reloaded the page.
- A search in the Catalog's **Everything** tab finds drift packs too. Before, a search for a pack such as Teams governance said nothing matched.
- An installation that isn't connected to Microsoft 365 yet can update and roll back. Before, the update stopped and blamed a running job or the database. This works for updates that start from this version. On v0.9.4 or older, connect Microsoft 365 before you update.
- Only the server user with id 1000 can update Argus. For anyone else, `./install.sh update`, `rollback` and `doctor` now say so and point to the fix in INSTALL.md, and the installer says it when it finishes. Before, the update only sent you to `doctor`, which said the database was missing.
- The steps in **Update Argus** only move forward. Before, right after **Update now** they could show the last update as almost done, then start over. The first two steps also have different names now. This works for updates that start from this version.

## [0.9.4] — 2026-12-27

### Upgrading

**Upgrading from a supported installation:** Back up your database and master key first. Installations on v0.9.0, v0.9.1, v0.9.2 or v0.9.3 can use Update now. From v0.8.1, use the manual bridge in INSTALL.md.

- **Check your API tokens first:** a token stops working if the account that created it is disabled or deleted, and has no more access than that account has now. If a script uses such a token, sign in with an active account that has the access it needs, create a new token and put it in the script.
- **From v0.9.2 or older,** also read the upgrade notes of v0.9.3 below.

### Security

- **API tokens stop with their creator:** a token no longer works while the account that created it is disabled, or after it is deleted. Settings → API shows it as Stopped.
- **API tokens follow their creator's role:** when an Admin is lowered to Viewer, the Admin tokens they created act as Viewer too. If they become an Admin again, so do the tokens.

### Fixed

- The commands for finding or resetting the admin password, on the sign-in page and in the startup log, work on a Docker Compose install. Before, they named a container `argus`, which Compose now calls something like `argus-argus-1`. If you start Argus with `docker run --name`, set `ARGUS_CONTAINER_NAME` to that name.
- The API changes, deletes or tests a webhook only through the integration it belongs to, and answers 404 otherwise. Before, any integration in the address worked, and the audit log recorded the wrong one.
- When a background check fails, such as reading the sender mailbox, the log gets one short line. Before, every failure also printed a large block of Argus's own source code.
- A schedule limited to some months names them, such as "Every year on Nov 1 at 3:00 AM". Before, Argus said it ran every month.
- When an app's certificate has expired, the Integrations list says "Needs attention", like the panel. For Reporting, the menu says "M365 needs attention". Before, both could still say it was connected.
- On a phone, the status in the Integrations list no longer covers the "Set up" button.
- Drift says before you turn it on, and before you replace the saved settings, that a setting that is already wrong is saved as normal and isn't reported. **Turn on** on a Catalog card now opens the pack's panel with this warning first.
- In the Catalog, the links for connecting Drift open the Drift panel, not the list of integrations.
- The webhook API no longer accepts or returns `payloadTemplate`. Argus saved it but never used it, so nothing changes in what a webhook sends. A request that still includes it works, and the field is ignored.

## [0.9.3] — 2026-12-24

### Upgrading

**Upgrading from a supported installation:** Back up your database and master key first. Installations on v0.9.0, v0.9.1 or v0.9.2 can use Update now. From v0.8.1, use the manual bridge in INSTALL.md.

- **If this update is refused:** v0.9.1 and v0.9.2 ask GitHub's API for releases, and GitHub allows 60 such requests an hour for everyone behind the same IP address. If Argus says "GitHub rate limit", or asks for the manual bridge although your version can use Update now, wait an hour and try again, or run `./install.sh update` on the server. Updates after this one no longer depend on that limit.
- If a firewall limits what the server can reach, also allow `release-assets.githubusercontent.com`. `api.github.com` is no longer needed.
- **Two Argus installations in one Microsoft 365 tenant:** if both already used Drift Monitoring, they may share one monitor, and updating doesn't separate them. In [Graph Explorer](https://developer.microsoft.com/graph/graph-explorer), list the monitors with `GET /admin/configurationManagement/configurationMonitors` and delete the shared one with `DELETE /admin/configurationManagement/configurationMonitors/{id}`. Then, in each Argus, open the drift pack under **Jobs**, press **Update normal** and approve. Each one then creates its own monitor.

### Added

- `./install.sh --version vX.Y.Z` and `./install.sh update --version vX.Y.Z` install or update to that exact published release instead of the newest one.

### Security

- **Next.js 16.5.3**, with the security fixes Next.js released since 16.5.1. Twelve other packages got small updates.
- Only admins can see the protected accounts list, on the Settings page and through `GET /api/settings`. Before, a Viewer could read it too.
- API routes that check your role themselves refuse a request that arrives without a known role. Before, some of them treated it as an admin's. Argus sets the role on every signed-in request, so this is a second safeguard and changes nothing in normal use. With `ARGUS_AUTH_MODE=off` everything still works without signing in.
- **Saved credentials are bound to their name:** a credential that someone copies to another row of the database no longer opens. Credentials you already saved keep working, and Argus moves them to the new format right after its next successful daily backup. Until then Settings shows them fully hidden. v0.9.2 and older can't read the new format: `./install.sh rollback` still works, because it restores the database from before the update. See [Backups](docs/04-Guides/BACKUPS.md#restore-from-a-local-snapshot) if you install an older version yourself.

### Changed

- **Reporting, Automation and Drift Monitoring panels are tidier.** Each one says in short rows what is connected, what access it has and what to do next. Details such as permissions, the sender, webhooks and your own certificate open from their row. When something is wrong, the panel says what stopped and offers the one sign-in that fixes it.
- **The Catalog shows less.** A card and its panel say in one sentence what the report or automation does. The panel keeps what you need to decide: what it requires, its permissions in one line, and where it's in use. When a permission is missing, it says which one. Everything else is on the item's page on the website, linked from the panel.
- **Update app** (before: Re-deploy) explains what it will do before you sign in.
- **The Compliance Administrator role is given from the Purview retention pack in the Catalog**, after a warning, and nowhere else. The Drift panel shows the role only when Argus gave it, with how to remove it. Argus keeps that audit log entry for good.
- A settings update (`PUT /api/settings`) without any known setting is refused with `400`. Before, it answered `200` and changed nothing.
- **AI investigations are no longer announced as "Coming soon"** in Integrations and in the README, and their guide is removed. An installation that turned them on before v0.7.0 keeps its investigations.

### Fixed

- **Settings that didn't load can't be saved over.** When Settings or the protected accounts list failed to load, the page showed default values and an empty list, and Save stored them. Now it says what failed, offers Retry, and saves nothing until the real values are there.
- **A second Argus in the same tenant no longer takes over the first one's drift monitor.** Every installation used the same monitor names, so setting up Drift Monitoring in another Argus, such as a test server, replaced the first one's saved settings in Microsoft 365 and the changes it had found. Each installation now names its own monitors. After an update or a restore, Argus keeps the monitors it already has. A new installation without a backup no longer reuses an old monitor: delete that one in Microsoft 365, because it still counts toward Microsoft's daily limit.
- **A drift pack that Microsoft doesn't monitor no longer says Active.** Microsoft limits how many settings it monitors in a tenant each day. When a pack went over the limit, Argus showed it as active although nothing was monitored. Now the Catalog, Jobs, Drift and the Dashboard say so, and the pack shows the reason and a **Try again** button. Packs refused before this update show it too. Resuming a pack that Microsoft refuses leaves it paused and says why.
- Turning on a drift pack no longer saves the starting settings twice, or creates a second monitor, when two pages check its progress at the same moment.
- **Updates no longer fail because of GitHub's hourly API limit.** Checking for a release, Update now and new installations read one small file attached to the release instead of calling GitHub's API. The signature, commit and upgrade path checks are the same.
- The Purview retention pack can be turned on also when Drift runs on the Reporting app. Before, there was no way to give the role it needs. Its details list only the retention policies it watches.
- Updating the Reporting app keeps the sender mailbox you chose, and updating an app no longer turns a paused drift pack back on.
- An expired Reporting certificate can be renewed with a Microsoft sign-in. Before, Microsoft refused that sign-in because of the expired certificate.
- When GitHub refuses a request or can't be reached, Argus says that, with the time to try again when GitHub gives one. Before, it could wrongly tell you to use the manual bridge.
- The Catalog and Integrations show a Viewer the right connection status. Integrations are read-only for a Viewer, and buttons that only an admin can use are hidden there.
- Two rollbacks of the same automation change at the same moment no longer both reach Microsoft Graph. The second one is refused. A rollback that failed or was cut off can be tried again.
- History cleanup keeps a run with a partly applied change that can still be rolled back. Before, it was deleted, and the change could no longer be undone from Argus.
- Settings → Integrations → Mail access keeps checking your Microsoft sign-in when one request fails. Before, it stopped until you reloaded the page. If Argus restarted in the meantime, it now asks you to start the sign-in again.
- When Users or Alerts can't load, the page offers **Retry**. Users no longer says "0 users" then.
- On a phone, the **Finish setting up Argus** button stays behind the open menu.
- Sending a test email of a job to an address that isn't valid is refused. Before, the test went to the people of the alerts that cover the job. This affects calls to the API; the **Test-send** button sends no address and works as before.
- Importing a configuration backup with a time zone that doesn't exist is refused, and the message says what to change in the file. Before, the import succeeded and left the time zone out without saying so.
- A very long name without spaces no longer makes a built-in report's email wider than a computer screen.
- The page of a run from before v0.9.2 no longer says "Showing 30 of 500" when it shows every row. It compared the rows with the report's main number, which can count something else.
- A run from before v0.9.2 by a custom plugin with a `rowLimit` below 50 now says, on its page and in the name of its CSV file, that only the first rows were kept.
- When an update is refused or stops, the update panel and the terminal name the check that failed, such as changed files in the Argus folder or too little disk space. Before, both gave the same general message for almost every cause.
- "Download the log" now works: every update and rollback writes its steps and result to `data/update/update.log`, and the link shows only when there is a log.
- A failed update check keeps the last good answer on screen, and Argus checks again by itself after the time GitHub gives.

## [0.9.2] — 2026-12-23

### Upgrading

**Upgrading from a supported installation:** Back up your database and master key first. Installations on v0.9.0 or v0.9.1 can use Update now. From v0.8.1, use the manual bridge in INSTALL.md: too many files changed since then for its updater to check, so it refuses the update.

- **One new permission to approve:** the Reporting app now asks for `Policy.Read.All` (read-only) in place of `Policy.Read.ConditionalAccess`. After the update, open **Settings → Integrations → Microsoft 365** and approve it once. Until then only the report "Conditional Access policies that aren't enforced" fails, as it did before. Every other report and all email keep working.

### Security

- **Signed release images:** every release now has one image signed by the release workflow. New installations and Update now check the signature against the exact version and commit before downloading it, and refuse an image that is unsigned, changed or signed by anyone else. Installing no longer builds on your server. The first update that checks a signature is the one after this version. The server needs access to `ghcr.io`, `pkg-containers.githubusercontent.com` and `tuf-repo-cdn.sigstore.dev`. See [INSTALL.md](INSTALL.md#check-an-image-yourself) to check an image yourself.
- Only admins can read an integration's audit entries and its list of mailboxes. Before, a Viewer could too.
- A signed-out or ended session no longer gets the detailed health answer.
- Argus follows Microsoft Graph's links to further result pages only when they stay on Microsoft Graph.

### Changed

- The email of a job's first run is short: the total, up to 10 rows and a link to the full run. Set `ARGUS_PUBLIC_ORIGIN` to get the link; without it the email shows the path to the run. Later emails keep the full table.
- Griffin31, the team behind Argus, is mentioned in three more places: a small icon in the sidebar, a section in Settings in place of "AI: Coming soon", and one line in the details of a drift change that you can close for good.
- **Smaller Docker image:** less than half the size. Packages that only a build needs, unused packages and debug files are left out.

### Fixed

- "New items" alerts now compare everything a report found. Before, only the first 50 rows were compared, so a new item further down sent no email, and an item that went away could send one. If the last run before the update found more than 50 rows, the first run after it goes by the number of items.
- The "Showing 50 of 60" line in report emails counts rows. Before, reports such as Secure Score showed their main number there, for example "Showing 30 of 500" with all 30 rows in the email, or left the line out when rows were missing.
- The CSV download has every row, for each job's 10 latest runs made from this version on. Older runs keep their first 50 rows, and say so on the run page and in the file name.
- The report "More than four Global Administrators" works again: Microsoft Graph refused its request.
- The report "Conditional Access policies that aren't enforced" asks for the permission Microsoft Graph needs.
- If Argus stops in the middle of **Run now**, the answer says that the run was interrupted and that you should check whether the email arrived before running it again. Before, it was a general error.
- Emails of built-in reports are readable on a phone: each row of a wide table becomes a short list there. On a computer they look the same as before.
- A report that already started isn't run again after Argus stops in the middle of it, so its email can't go out twice.
- A failed restore of an encrypted backup no longer overwrites the file that was already there.
- A drift change you accepted stays closed when Microsoft reports it again.
- One webhook with a secret that can't be read no longer stops the other webhooks or the run.
- After changing the theme from the command menu, the theme button works on the first click.

## [0.9.1] — 2026-12-21

### Upgrading

**Upgrading from a supported installation:** Back up your database and master key first.

- Installations on v0.8.1 or v0.9.0 can use Update now.
- The server must follow main or a detached release tag and have the updater enabled.

### Fixed

- Updates no longer fail and roll back on servers where new files are private by default.
- Installations checked out at a release tag are no longer treated as a custom branch.
- The update panel explains why an update is unavailable and shows the commands to run on the server.
- Links in GitHub release notes now open the instructions for that release.

## [0.9.0] — 2026-12-20

### Added

- **Tenant drift monitoring** compares Microsoft 365 configuration with a baseline. Six packs cover identity, Exchange, Intune, Teams, retention and compliance. Drift checks are read-only. Some packs need extra permissions from an administrator.
- **Community report drafts** can be checked against your tenant and scheduled as jobs from the Catalog. Submitted drafts stay available until you move or delete them. Once the matching report version is installed, move its jobs to the catalog report without losing run history or baselines.
- **Nine new community reports** cover app consent grants, ownerless app registrations, unenforced Conditional Access policies, pending guest invitations, Intune devices that stopped syncing, PIM role activations, stale Entra devices, Global Administrator counts and high-severity Defender alerts still open after seven days. The Defender report requires `SecurityAlert.Read.All`.

### Security

- Signing out invalidates the session. Parallel sign-in attempts are throttled, and pages now send a Content Security Policy.
- Webhook secrets are encrypted and hidden from viewers. Outbound requests use the network address that was checked, including for AI calls and remote backups.
- Switching automations or raising the change limit requires a new audit. Changes to settings, credentials, webhooks, connections and backup imports leave an audit record.

### Fixed

- The scheduler catches up missed runs at startup. The queue no longer replays a report that already started. Editing a job validates its schedule, and Settings rejects unknown time zones.
- Deleting an automation policy preserves run history and rollback data. API tokens work on `/api/v1` inside the container.
- CSV downloads contain the rows found by the report. The Catalog confirms when a report is added and shows existing jobs. The Jobs page shows the actual `Mail.Send` permission state.

### Upgrading

- **Manual upgrade only, including from v0.8.1.** No automatic upgrade route is approved for this release. Follow the [manual bridge](INSTALL.md#manual-bridge) on an isolated copy first. Keep the original image, data, configuration and master key. Verify the backup and vault decryption before switching over. Restoring an older snapshot discards later writes.

### Changed

- Community report emails are shorter. Live checks explain which rows matched the rule. Jobs and Users load long lists a page at a time, and pages fit smaller screens.
- **Bun 1.4.5** in the Docker image and `.bun-version` (was 1.3.14), so the container runs the same Bun as CI. No code changes were needed.
- **Schedules run on Bun's built-in cron** (`Bun.cron`) in the timezone set in Settings, instead of the `node-cron` package, which is removed. Fire times are unchanged and match the next-run preview. A custom schedule that can never fire (for example 30 February) is not scheduled, and the log says why.
- **Community report authors are checked.** When a pull request sets or changes a report's `author`, the contribution guard requires the handle of whoever opened the pull request. Only maintainers can use `@argus-maintainers` or credit someone else, so an outside report can't pose as ours.

## [0.8.1] — 2026-12-15

### Fixed

- **Runs of removed reports and automations** are refused at once with the reason, instead of being queued and failing later. A new policy or an approved AI suggestion for a removed automation now says it was removed, not "Unknown catalog automation".
- **A job whose report was removed** shows why in its panel and no longer offers Run now, Test-send, Resume or Duplicate, which could only fail. Delete stays.
- **`./install.sh doctor`** says which check failed (for example the Docker Compose configuration or the Git checkout) instead of always blaming Docker Compose, Git and jq, prints usage for a wrong option, names a missing tool, and says up front that it supports Linux hosts only.

## [0.8.0] — 2026-12-15

### Changed
- Resolve stable GitHub Releases for local builds and bind portal approval to a specific source, target and set of upgrade notes.
- Scope Compose services by installation and check backup integrity before rotation or recovery.
- **Conditional Access Failures** lists one row per user, failing policy and reason, with the number of attempts and when the last one happened, instead of one row per failed sign-in. Each row keeps its fix.
- **Daily Interactive Sign-in Failures and Legacy Clients** lists legacy-client sign-ins that did not fail per user and protocol, with the fix "Block legacy authentication with a Conditional Access policy". A failed sign-in over a legacy protocol stays in its failure row and gets the same fix added. The failure rows, their error-code table and their row keys are unchanged.
- **MFA Registration Status** shows whether each user is an admin (from the registration report's `isAdmin`), lists admins without MFA first, and gives a status and a fix per row. The MFA coverage percentage is unchanged.

- **Risky Users report** (1.2.0): each row now shows why Entra last changed the risk (`riskDetail`), when, and a fix for its state: a secure password reset and session revoke for at-risk users, and containment by hand for confirmed-compromised users (the high-risk-user-containment automation acts only on users still at risk). Confirmed-compromised users come first, then by risk level.
- **Guest Sign-in Activity Review** (1.1.0): shows each guest's invitation state (`externalUserState`) and a fix per row: cancel an invitation that was never accepted by deleting the guest if it is no longer needed, and disable then remove an accepted guest that went stale, with the stale-b2b-guest-cleanup automation named as the way to do it. Guests with no sign-in date are still not treated as evidence for removal.
- **User Risk Detections report** (1.2.0): one row per user and detection type instead of one per event, showing only active events of users still at risk (current risk from the risky-users read it already made; if that read fails, the event's own state keeps the row and the row says so). Each row shows the newest event, how many there were, and a fix per detection type from a lookup table of Microsoft's `riskEventType` values, with a general fix for unknown types. Confirmed-compromised users come first. The main number is now users still at risk. Report `groupBy` gains `row: latest` so the newest event stands for its group.

- **Risky Service Principals** (`risky-service-principals`): now answers which apps are at risk, why and what to do. Each row is one app and detection type from the last 90 days (with the number of detections and the latest), the app's owners, the reason and a fix per detection type from a lookup table, so it covers what Service Principal Risk Detections shows; confirmed-compromised apps get the disable-and-rotate fix and sort first. An app at risk with no detection in the window keeps a row of its own. The report now also lists `IdentityRiskEvent.Read.All`, `Application.Read.All` and `User.Read.All`, all already requested by other reports.
- **App Secrets / Certificates Expiry** (`app-secrets-expiry`): every row now names the app's owners (disabled or unreadable ones marked) and the fix for its state: remove an expired credential, rotate an expiring one before its date, replace one with no end date by a dated one. Apps with no active owner (no owners, or every owner disabled) get their own row, using the same rule as the Expired App Secret Cleanup automation did; an owner whose enabled state can't be read shows as "owner state unknown", never as unowned. The report now also lists `User.Read.All` (already requested by other reports) to read owners' names and enabled state.
- **Service Principal Sign-In Failures** (`sp-sign-ins`, was Service Principal Sign-Ins): lists failed sign-ins only, one row per app and error code with the number of attempts, the latest attempt, resource, credential type, reason and fix (a lookup table of common app-only error codes, like Daily Interactive Sign-in Failures). Successful sign-ins are counted, not listed; the main number is now failed sign-ins.
- **Report engine:** rows of a YAML report's `readEach` that ask for the same path now share one Graph request, so per-row reads stay bounded by distinct objects (for example one owners read per app, however many detections it has).
- **Device Compliance** lists devices in grace period, conflict or error beside noncompliant ones, shows what Intune reports on each device (encryption off, jailbroken, a reported threat, no recent check-in) and gives a fix for each state. The failing policy setting itself would need `DeviceManagementConfiguration.Read.All`, which the report does not request.
- **Secure Score** joins each control to Microsoft's control profile, lists the controls with the most points still available first (fully earned and deprecated controls left out), and shows the control's title, Microsoft's remediation text and the page to act on. Same `SecurityEvents.Read.All` scope.
- **Entra Directory Audit Summary** lists only high-risk changes (admin role assignments, Conditional Access and sign-in policy changes, app credentials and consent, federation, domain and tenant-trust changes), each with why it matters and what to check, riskiest first. Other directory events are still counted. The report's count is now the number of high-risk changes.
- **Microsoft 365 Groups and SharePoint Sites Activity** lists a group or site as inactive after 90 days without activity instead of seven; the number of days is a job setting (`inactiveDays`). Guests are their own reason with their own fix, each row lists its reasons, and the guest count is also read from the `External Member Count` column.
- **Privileged role drift guard covers more privileged roles and PIM eligibility** — the default monitored roles now also include Privileged Authentication, Cloud Application, Hybrid Identity, Domain Name and External Identity Provider Administrator. Unapproved PIM-eligible assignments are listed as report-only lines (never removed), and every line names the role instead of a GUID prefix. Policies that saved their own role list keep it.
- **Inactive member disable lists accounts with no sign-in recorded** — enabled cloud accounts older than the threshold with no sign-in on record (including Graph's 0001-01-01 "never" date) were skipped and never shown. They now appear as report-only "enabled, no sign-in recorded" lines and are never disabled.
- **Stale guest cleanup no longer treats the creation date as activity** — a guest with no sign-in recorded has unknown activity, not stale activity, and the inactivity rule now applies only to guests in the Accepted state. Guests Argus can't call stale are listed as report-only lines. The partner allowlist now matches the guest's home domain from the `#EXT#` part of its UPN as well as its mail domain, so it never skips fewer guests than before.
- **Joiner / mover group sync shows members who no longer match** — with removal off (the default), members whose attribute no longer matches any rule for the group kept their access with no notice. They are now listed as report-only lines; nothing is removed unless removal is turned on.

- **Unverified OAuth2 Phishing Consent Revocation:** a delegated grant whose API cannot be read is now listed as not checked instead of being skipped without a word. App-only (application) permissions that unverified external apps hold on Microsoft Graph or Exchange Online are reported for review, never removed, using the new High-Risk App-Only Permissions setting; an API or app it cannot read for this check is listed as not checked.
- **Compromised Workload Identity Auto-Containment:** reads this tenant's id and tells apps registered in this tenant from third-party apps (Microsoft first-party apps stay excluded). For each contained app it lists the credentials that still work as report-only lines: the secrets and certificates on our own app registration to rotate, and any credential held by the service principal itself to review. An app registration it cannot read is listed as not checked. If the tenant id cannot be read, it plans nothing.
- **Minimum OS Version Device Group:** the default Windows floor is now 10.0.26100 (Windows 11 24H2), the oldest version Microsoft still supports for Enterprise and Education; 10.0.22000 let unsupported 21H2 to 23H2 devices through. Saved policies keep their own value. Devices with no OS version or no Entra device object are now listed as report-only lines instead of being dropped without notice. Device.ReadWrite.All stays: Microsoft Graph needs it with GroupMember.ReadWrite.All to add a device to a group.

### Removed

- **Eight retired reports deleted:** DLP Alerts (`dlp-alerts`), M365 Groups Activity
  (`m365-groups-activity`), SharePoint Site Usage (`sharepoint-site-usage`), Service Principal
  Risk Detections (`sp-risk-detections`), Active Users per Service (`active-users-counts`), Teams
  User Activity (`teams-user-activity`), Custom Security Attribute Audit (`custom-attr-audits`) and
  Manual Graph Query (`manual-graph-query`). Four are covered by a broader report (see Upgrading);
  the others showed adoption rather than a problem (Active Users, Teams User Activity), a raw beta
  log with no judgement (Custom Security Attribute Audit) or a free-form read tool rather than a
  check (Manual Graph Query). Their files, goldens and catalog entries are gone; the catalog now has
  20 built-in reports.
- **Expired App Secret Cleanup & Owner Enforcement deleted** (`expired-app-secret-hygiene`):
  removing a secret that has already expired adds little security, can't be undone and needed
  `Application.ReadWrite.All`. It leaves the Lifecycle Hygiene & FinOps Reclaim pack. The catalog
  now has 18 automations. Its run history stays, and a change it applied can still be
  rolled back from Runs. No Graph permission is added or removed: other automations still use
  `Application.ReadWrite.All`.
- **Saved jobs and policies whose report or automation is not in the catalog** no longer stop a
  run with an unclear error: the run fails with a message that names the removed item and its
  replacement, if any. Such a job or policy can still be opened, edited and deleted, but not
  switched on. A config bundle that names a removed report imports its job on the replacement, or
  paused, and the import preview says which.

**Upgrading: retired reports and an automation deleted.** Migration 0040 runs on the first start.
Saved jobs on DLP Alerts move to Security Alerts Digest (DLP alerts, every status), jobs on M365
Groups Activity or SharePoint Site Usage move to Microsoft 365 Groups and SharePoint Sites Activity
(inactive after 7 days, as before), and jobs on Service Principal Risk Detections move to Risky
Service Principals. Jobs on Active Users per Service, Teams User Activity, Custom Security Attribute
Audit or Manual Graph Query, and policies of Expired App Secret Cleanup, have no replacement: they
are paused, keep their history, and runs already queued for them are closed. A pending AI suggestion
for the deleted automation is closed, and AI investigations limited to removed reports use the
replacements. Each job or policy changed gets an event on the Activity page that links to it.
The first run of a moved job compares against the old report's results, so it may count every row
as new once.

### Fixed

- **Ownerless M365 Group & Team Custodian Assignment** is now paired with the Groups and Sites Activity report instead of the retired M365 Groups Activity report.
- **Automation engine:** an `optional` read now fails the run when Microsoft Graph is throttling or down (429 or 5xx) instead of carrying on with an empty list. Only a feature the tenant lacks (a 4xx answer) still gives an empty list. Before, a throttled read of active PIM activations made the Privileged role drift guard treat them as standing assignments and remove them.
- **Automation engine:** a per-row read with `cache: true` and `onError: mark` now marks every row that reads a failed path, not only the first one, so a later row is never treated as read successfully.

**Upgrading:** Existing installations must follow the [manual bridge](INSTALL.md#manual-bridge) unless their exact path is qualified. Keep a verified independent backup, the matching key and a local administrator account. Do not start an empty replacement database.

## [0.7.1] — 2026-12-14

### Added

- **Release-based updates:** Argus and `./install.sh update` now track stable `vX.Y.Z` GitHub Releases instead of every commit on `main`, so docs and README edits no longer trigger rebuilds (`./install.sh update --edge` still follows `main`).
- **Changelog summary & security urgency in the portal:** The update panel aggregates `Security`, `Added`, `Fixed`, `Changed`, and `Upgrading` notes across skipped releases into an expandable summary, and highlights security releases in the sidebar and panel.
- **Release automation:** Added `bun run release` using `CHANGELOG.md` as the single source of truth, and updated `.github/workflows/release.yml` to verify `main` ancestry and `package.json` / `CHANGELOG.md` parity before creating a GitHub Release.

### Changed

- **Update panel & sidebar layout:** Unified the update dialog into a single Release card, simplified the sidebar footer to show the installed version (`ARGUS_VERSION`), and hid the manual terminal block when Argus is already up to date.
- **Upgrade docs:** Documented one-time upgrade paths in `README.md` and `INSTALL.md` for `v0.7.0` and older pre-updater (`0.6.x`) installs.

## [0.7.0] — 2026-12-13

**Before upgrading from 0.6.3**, stop the app and worker and back up the database, configuration,
master key and secrets together. Migrations 0032–0039 run on first start. For an older Docker
volume, follow [Moving from an older install](INSTALL.md#moving-from-an-older-install-docker-volume).
Verify your existing data before resuming scheduled jobs. To roll back, stop the new version and
restore the old code, configuration, key and matching pre-upgrade database together. Do not run
0.6.3 against the migrated database.

**Upgrading: Templates removed & Organization logo moved.** Migration 0037 removes the `/templates` studio, custom email templates, and Template variables. Any `logo` image previously saved in Template variables is migrated automatically to **Settings → Organization** and shown alongside the Argus logo in report emails. All report and automation emails now use Argus's built-in layout.

**Upgrading: sign-in changes.** Migration 0035 runs on the first start and changes who can sign in.
Read this before you update.

- **Accounts that signed in with Microsoft are disabled** and signed out, because they have no
  password. If your only admin signed in with Microsoft, nobody can sign in after the update. Run
  `docker compose exec argus bun run auth:reset-password <username>` on the host (without Docker:
  `bun run auth:reset-password <username>`). It prints a new password, enables the account and makes it
  an Admin; a username that doesn't exist yet creates a new Admin. The printed password works once:
  signing in with it asks only for a new password.
- **Other Microsoft accounts** stay disabled until an Admin enables each one under Users & roles and resets
  its password. Argus shows a one-time password to pass on; nothing is emailed.
- **Operators become Viewers**, both users and API tokens. A Viewer can only read, so a script whose
  Operator token ran reports or automations now gets `403`: create a new token with the Admin role under
  Settings → API tokens and revoke the old one. Give a person who still makes changes the Admin role under
  Users & roles.
- **Invitations and forgot-password emails are gone.** Links already sent no longer work.

### Added
- **Alerts** centralize report email delivery and notification rules. Review held recipients
  after migration: addresses associated with disabled accounts are not sent to automatically.
- **General redesign** of the dashboard, catalog, settings and report editing experience.
- **Microsoft 365 integration** uses Authorization Code with PKCE for delegated admin authorization.
  This is separate from signing in to Argus.
- **Updates from the terminal and the portal** — `./install.sh update` updates to the newest `main`: it
  checks `.env` against the new settings, builds while Argus runs, copies the database during a short stop,
  starts the new version and goes back to the old one and the copy if it doesn't come up. `./install.sh
  rollback` goes back by hand. The sidebar shows **Updated &lt;date&gt;** and opens an update panel with
  what's new on GitHub (checked twice a day, `ARGUS_UPDATE_CHECK=off` to stop) and, for admins on a Linux
  server where `./install.sh updater on` was run, an **Update now** button.
- **Email theme file** — put an `email-theme.css` next to the database (`data/` in Docker) to change how
  Markdown emails look, with no code change; it is read again when it changes. Without a theme file, emails
  are byte-for-byte the same as before, and new golden tests keep it that way.
- **Graph check covers writes, rollbacks and beta** — `bun run plugin:validate` now also checks every Graph
  write in the YAML automations (`apply.writes` and each action's rollback): the call must be a known route,
  every body key a real field of its Graph type, and a literal value must fit the field (true/false, text,
  an enum value, a list). Reads with `api: beta` are checked against Microsoft's beta Graph types. All 19
  built-in automations pass.
- **Licence prerequisites** — reports and automations declare the licences they need (Entra ID P1/P2,
  Workload ID Premium, Intune, Exchange Online…) in YAML; the catalog shows them under **Requires**.
- **Protected accounts** — one list in Settings of users, groups and apps that no automation changes
  (break-glass, service accounts). Every run resolves it first and stops on an entry it can't find. Choose
  whether a protected target shows as a skipped line or is skipped quietly. Break-glass entries are the
  default for the Conditional Access guardrails. Dormant licence reclaim and mailbox forwarding now also
  ask for `GroupMember.Read.All`, and the CA baseline guardrail for `User.Read.All`.

### Changed
- **Simpler sign-in and users** — the host decides who runs Argus, like pgAdmin. The first admin comes
  from `ARGUS_ADMIN_USERNAME` / `ARGUS_ADMIN_PASSWORD` (or `_FILE`), or Argus generates a password and
  prints it to its log; this replaces the setup code. Either way that password works for the first sign-in
  only: the admin then chooses their own. Admins add users and reset passwords on the Users
  page, and Argus shows a one-time password once instead of emailing it. Two roles: Admin and Viewer.
  Docker Compose now publishes the port on `127.0.0.1` by default; set `ARGUS_BIND=0.0.0.0` to reach
  Argus from other machines.
- **Docker: built locally, no published image** — Argus no longer pushes images to GHCR; the
  `ghcr.io/griffin31-public/argus` tags stay at their last version. One `docker-compose.yml` builds
  `argus:local` from `container/Dockerfile` (the dev and worker Compose files are gone; the worker is
  the optional `worker` profile) and keeps data and backups in the host folders `./data` and
  `./backups`. The master key moves from `.env` to `secrets/argus_master_key`, a Compose secret, so it
  no longer shows in `docker inspect`; `install.sh` moves it for you. Upgrading: run `./install.sh`. While
  `./data` has no database, it copies your data out of the old `argus_argus-data` volume (never over an
  existing database), and Argus warns at start when it creates a new, empty database.
- **First admin password as a Compose secret** — Docker Compose reads it from `secrets/argus_admin_password`
  (`ARGUS_ADMIN_PASSWORD_FILE`) instead of the environment, so it no longer shows in `docker inspect`.
  `install.sh` creates the file empty (Argus then generates a password) or moves `ARGUS_ADMIN_PASSWORD` from
  `.env` into it. An empty password file now means a generated password (before, it stopped Argus from
  creating the first admin).
- **Tier-0 automations are marked** — the catalog and the automation integration page warn when an automation
  needs a permission that lets the app grant itself more access (`Application.ReadWrite.All`,
  `RoleManagement.ReadWrite.Directory`), with steps to protect the app.
- **OAuth consent revocation checks read scopes** — `Mail.Read`, `Files.Read.All`, `Sites.Read.All`,
  `Notes.Read.All` and `Contacts.Read` are in the default high-risk list. Existing policies keep their own list.
- **Irreversible changes need a reviewed audit** — Enforce applies a change Argus can't undo only to
  targets the latest audit of the current settings listed; new targets are held and the run ends in warning.
- **Partly applied actions can be rolled back** — when a later write of an action fails, the writes that
  landed are recorded and the action stays rollbackable.
- **Narrower automation scopes** — user writes use `User.EnableDisableAccount.All`, `User.RevokeSessions.All`,
  `User.DeleteRestore.All` and `LicenseAssignment.ReadWrite.All` instead of `User.ReadWrite.All`. Existing
  automation apps need a re-grant.
- **Safer defaults** — Intune retire, joiner/mover member removal, disabled-user group removal and compromise
  confirmation (risky users and workload identities) are now opt-in.

### Removed
- **Forgot password by email**, recovery emails, invitation emails and **Sign in with Microsoft**.
  Admins reset passwords on the Users page; `bun run auth:reset-password` recovers any account.
- **The Operator role.** Upgrading turns Operators (users and API tokens) into Viewers. Accounts that
  signed in with Microsoft are disabled; an admin can enable one and give it a password.

### Fixed
- The first-admin password hint on the sign-in page and the "Lost it?" log line give a command
  that works where Argus runs: `docker logs` / `docker exec` with the right container name
  (`argus-dev` in `docker-compose.dev.yml`), or the plain `bun run auth:reset-password` without Docker.
- Failure alerts now notify once per run independently of the consecutive-failure threshold.
  Findings-only alerts skip empty results. The old empty-report override has been removed.
- The Docker build now requires patched Alpine packages for BusyBox, musl, OpenSSL and zlib
  in both build and runtime stages.
- Catalog review fixes for all 19 automations and the built-in reports (see `docs/04-Guides/automations.md`):
  admins skipped by lifecycle automations, break-glass users verified, CA lockout and CIDR checks, two
  Global Admins kept, unread mailboxes and OAuth clients reported instead of treated as clean, valid
  authorization-policy values only, and more.
- Second catalog review: PIM-eligible admins and members of role-assignable groups count as admins in the
  lifecycle automations and high-risk containment; containment skips accounts already disabled; the CA baseline
  checks break-glass exclusions before enabling a policy; guest delete waits past the disable threshold;
  disabled-user group removal skips mail-enabled groups. Guest cleanup, device hygiene, licence reclaim and app
  secret hygiene ask for narrower scopes. DLP alerts, provisioning and custom attribute audit reports read a
  fixed time window; sign-in interrupts (MFA prompts) are no longer counted as failures; risky user and app
  `atRisk` counts no longer include confirmed compromises; MFA registration leaves guests out.
- **Manual Graph Query** only sends relative Graph paths, and paging only follows Graph nextLinks.
- A missing built-in `reports/` or `automations/` folder is reported instead of loading an empty catalog.

## [0.6.3] — 2026-12-03

### Changed
- **Tailwind CSS 4.3.5** — moved from Tailwind CSS `3.4.19` to `4.3.5` with `@tailwindcss/postcss`,
  consolidating all Operator design tokens into `src/app/globals.css` and removing `tailwind.config.ts`
  and `autoprefixer`. Adopted built-in container queries (`@container`) on the Catalog grid and
  pure-CSS `@starting-style` entry transitions on the Command Palette (`⌘K`). All five color themes
  and light/dark modes remain unchanged.
- **TypeScript 6.0.3 & `@types/node` 26.6.11** — upgraded to the latest stable TypeScript supported
  by `eslint-config-next` / `typescript-eslint` (`<6.1.0`) and Node 26 LTS types, and enabled
  `erasableSyntaxOnly` and `noUncheckedSideEffectImports` in `tsconfig.json`.
- **Runtime & CI maintenance** — bumped `next` / `eslint-config-next` (`16.5.0`), `ai` (`7.0.188`)
  and `@ai-sdk/*` providers, `node-cron` (`4.6.0`), `eslint` (`10.16.0`), `tailwind-merge` (`3.7.3`),
  `@playwright/test` (`1.65.2`), and GitHub Actions (`actions/download-artifact@v8`,
  `docker/setup-buildx-action@v4`, `docker/setup-qemu-action@v4`). Disabled Next.js 16.5's automatic
  `AGENTS.md` rewriting in `next.config.mjs`.

### Security
- **Zod 4.6.7** — upgraded `zod` (`3.25.76` → `4.6.7`) to fix the high-severity memory-exhaustion
  advisory on oversized constrained collections (Dependabot alert #6), migrated the OpenAPI JSON
  Schema generator to Zod v4 internals, and ensured partial PUT/PATCH schemas do not reset omitted
  fields to defaults.
- **Transitive lockfile cleanup** — refreshed `bun.lock` and upgraded `node-cron` to v4 (dropping
  `uuid@8.3.2`), clearing all critical and high transitive advisories from `bun audit`.

## [0.6.2] — 2026-12-01

### Added
- **Forgot password without a mailbox** — when Argus has no sender mailbox yet, "Forgot
  password?" still appears on the sign-in page: the 8-digit code goes to the Argus log
  instead of an email (`docker logs <container> 2>&1 | grep 'reset code'`), so only someone
  with host access can read it, like the setup code. Works for any active password account,
  with the same limits as the emailed code (once, 10 minutes, 5 tries, rate limits) and the
  same result (all sessions signed out). `ARGUS_RESET_CODE_LOG=off` turns it off. Once a
  sender mailbox is set up, the emailed code for opted-in accounts applies as before.

### Changed
- **Repository moved to `griffin31-public/argus`** — container images now publish to
  `ghcr.io/griffin31-public/argus`; update `image:` lines and `docker pull` commands that
  still name `ghcr.io/rohirik/argus`. Docs, Compose files and links follow the new location.
- **Sponsor** — the README now credits the project's sponsor.

### Fixed
- **Host commands on the sign-in page name the real container** — the reset-password hint,
  the reset-code hint and the setup-code error used a fixed `argus`; set
  `ARGUS_CONTAINER_NAME` when your container has another name (default `argus`).

### Security
- **drizzle-orm 0.45.4** — upgraded `drizzle-orm` (`0.36.4` → `0.45.4`) and `drizzle-kit`
  (`0.28.1` → `0.31.11`) to address a high-severity SQL identifier escaping advisory.
- **Dependency updates** — minor and patch bumps across runtime and CI dependencies.

## [0.6.1] — 2026-11-30

### Added
- **Recovery email** — an optional second address per password account, shown and editable
  on the Users page and under My account. Reset codes go to it when set; the "password
  changed" notice goes to both. New column `users.recovery_email` (migration `0031`).

### Security
- **Next.js 16.4.6 & React 19.3.1** — upgraded `next` (`16.2.9` → `16.4.6`), `react` / `react-dom`
  (`19.2.7` → `19.3.1`), and `eslint-config-next` (`16.2.9` → `16.4.6`) to address 7 moderate
  Next.js `16.4.5` security advisories (including self-hosted forwarded-response framing, cache
  disclosure, SVG rejection bypass, and Edge cookie header exposure).

## [0.6.0] — 2026-11-30

### Added
- **Forgot password** — password users an admin has opted in (Users page → "Allow
  self-service password reset", off by default) can reset from the sign-in page: an 8-digit
  code by email (once, 10 minutes, 5 tries), then a new password. All sessions are signed
  out and a "password changed" email follows. Needs a sender mailbox. New column
  `users.self_reset_enabled` (migration `0029`).
- **Account email** — editable on the Users page (with "Pick from Entra ID"), under My
  account (current password required) and at first-run setup. Changes are audited and the
  old address is told. The saved email is now the only address Argus mails; the migration
  copies it from email-shaped usernames.
- **AI investigations (experimental)** — scheduled or on-demand AI agents that look into
  your tenant and report findings. Agents use read-only tools (the existing reports, Graph
  `GET` requests through their own read-only Entra app, and automation suggestions), submit
  structured findings with a tool trace, and email them with the same sender, recipient
  groups and maintenance windows as reports. Six built-in investigations appear in the
  Catalog under "AI investigations". Anything an agent suggests is only a proposal: an admin
  approves it into an Audit-mode automation policy on `/agents/proposals`. New pages
  `/agents`, new `agents`, `agent_runs` and `agent_proposals` tables (migration `0024`).
- **AI model connections and providers** — Settings → AI keeps saved model connections
  (one default, plus an optional per-investigation override with no fallback) and verifies
  tool calling before saving. Providers: Anthropic, OpenAI, Gemini, Azure OpenAI,
  OpenRouter, Ollama, NVIDIA NIM, Kilo Gateway, Groq, Mistral, xAI, DeepSeek, Together AI,
  Fireworks AI, Cerebras and any OpenAI-compatible endpoint, with live model lists. API keys
  live in the vault. Settings → AI shows whether the default model and the separate AI Agents
  Entra app are ready.
- **AI setup is locked until the experimental notice is accepted** — accept it once
  (`POST /api/ai/notice`); until then saving a provider, listing models and testing are
  refused by the server, not just hidden in the UI. The notice links to the
  [disclaimer](https://argus.griffin31.com/disclaimer#ai).
- **Daily database backups** — Argus snapshots its whole SQLite database every day at
  03:17 (Argus timezone) with `VACUUM INTO`, and before applying migrations on an upgrade.
  A snapshot missed while the host was off is taken shortly after the next start.
  Snapshots go to `backups/` next to the database (`/app/data/backups/` in Docker), mode
  0600; the newest 7 daily ones are kept (`ARGUS_BACKUP_KEEP`, `ARGUS_BACKUP_DIR`).
  `bun run db:backup` takes one now, `--list` lists them. Restore steps in `INSTALL.md`.
- **Off-server backup copies** — Settings → Backups can upload each snapshot to Amazon S3,
  S3-compatible storage (Cloudflare R2, Backblaze B2, Wasabi, MinIO) or Azure Blob Storage.
  Credentials (S3 access key, Azure SAS token) live in the vault and only need write
  access; Argus never lists, reads or deletes remote objects. Copies are encrypted before
  upload by default with a key derived from `ARGUS_MASTER_KEY`
  (`bun run db:backup --decrypt` to restore). The page also lists local snapshots and has
  **Back up now**. New admin-only API: `GET/POST /api/db-backups`,
  `PUT/DELETE /api/db-backups/remote`, `POST /api/db-backups/remote/test`.
- **History retention for every history table** — after the daily snapshot, report runs
  (with logs and row snapshots), closed alert incidents, automation runs and AI
  investigation runs older than Settings → Data retention are deleted; the audit log keeps at
  least 365 days. Unfinished runs, the newest run of each job, automation runs that can
  still be rolled back and investigations with a pending proposal are always kept.
  Previously only baselines and row snapshots were pruned.
- **Durable run queue and a separate worker** — report, automation and AI investigation
  runs are now rows in a SQLite `run_queue` table, so a restart no longer loses queued
  runs. A worker claims runs with a short renewable lease; a run whose worker died is queued
  again (up to 3 attempts, 2 for investigations). An Enforce run interrupted after entering
  the write phase is not replayed: the policy is disabled for review, and confirmed changes
  and unconfirmed actions remain visible in run history. "Run now" jumps ahead of scheduled work,
  one cron fire is queued once, and a fire missed during a deploy is caught up at worker
  start. `ARGUS_PROCESS_ROLE` is `all` (default, one process as before), `web` or `worker`;
  `bun run worker` starts the worker, and `docker-compose.yml` now runs `argus` plus
  `argus-worker` on the same volume. Investigations have their own concurrency cap
  (`ARGUS_MAX_CONCURRENT_AGENTS`, default 1) next to `ARGUS_MAX_CONCURRENT_RUNS` (4).
  `/api/health` (signed in) shows queue depth and live workers. Migration `0027`.
- **API tokens, `/api/v1` and an OpenAPI spec** — Settings → API (admin) creates
  revocable tokens (`argus_pat_…`) with a role and an optional expiry; the token is shown
  once and only its hash is stored. Tokens work only on the new `/api/v1` (jobs,
  executions, runs, logs, incidents, catalog, templates, automations, investigations — 29
  operations), never on `/api` and never on users, tokens, the vault or settings.
  `GET /api/v1/openapi.json` (or `bun run openapi`) returns an OpenAPI 3.1 document built
  from the same Zod schemas the routes use. Token creation, revocation and use are audited.
  `ARGUS_ACCESS_KEY_MODE=off` turns off the derived machine key. Migration `0027`.
- **A settings page per integration** — Settings → Integrations shows three cards (Reporting,
  Automation, AI Agents) with their status; each opens its own page
  (`/settings/integrations/reporting`, `/automation`, `/ai-agents`) with setup, health and
  advanced settings. Old links and Entra consent return links still work.
- **One AI provider list** — Settings → AI → Add connection has a single Provider list: named
  providers first, then Self-hosted (Ollama, custom endpoint). New OpenAI-compatible
  providers: Z.ai, Z.ai Coding Plan, OpenCode Zen, OpenCode Go, Nous Portal, Moonshot (Kimi),
  MiniMax, Alibaba Cloud (Qwen) and Hugging Face. Models load on their own once a key is entered;
  there is one model dropdown and no "Load models" button.
- **Irreversible changes are labelled** — a planned automation change that Argus cannot roll
  back (today: Intune device retire and expired app secret removal) is marked `irreversible`
  and shown with a red Irreversible badge in the plan and run views. The automation contract
  requires every automation to declare it. Migration `0030` adds
  `automation_actions.irreversible`.

### Changed
- **Container hardening** — `ARGUS_MASTER_KEY_FILE` reads the master key from a Docker or
  Compose secret so it stays out of `docker inspect`. The image is a slim two-stage build
  (about 900 MB instead of 1.5 GB unpacked), Compose runs it read-only with all capabilities
  dropped and memory and PID limits, and Bun is pinned (`.bun-version`, image digest).
  Next.js, React and related packages use exact versions. Dependabot proposes bumps to
  `dev`. The image defaults `ARGUS_OLLAMA_URL` to `host.docker.internal` so a host Ollama
  works from the container. See "Container hardening" in `INSTALL.md`.
- **Stale Entra device hygiene is report-only** — it still lists stale devices but never
  deletes them, because an Entra device delete can be permanent. Intune retire is
  unchanged, Entra device findings no longer count against the Enforce action limit, and new
  setups ask for `Device.Read.All`. Old runs are kept, but their unverified restore
  payloads are no longer replayed.
- **A new automation app gets every catalog permission** — the one-click deploy of the
  Automation app now requests the scopes of all 19 automations by default, so each automation
  no longer needs a second Global Admin consent. An upgrade still adds only the scopes of active
  policies, and "Only automations I've set up" remains available.
- **Disabled-user reclaim is split per change** — `disabled-user-license-group-reclaim` (1.1.0)
  plans one action for the user's direct licenses and one per group, each with its own rollback,
  so a group removal can now be undone.
- **`POST /agents/{id}/run` is documented as asynchronous** — it returns the run once the worker
  has started it; poll `GET /agents/runs/{runId}` for the result.

### Security
- **Setup code for the first admin account** — creating the first account on a fresh
  install now needs a code that Argus prints in its log (`docker logs argus`, or
  `bun run auth:setup-code`). This replaces the 30-minute setup window: no restart is needed
  if you open Argus later, and a stranger who reaches it first can't claim it.
- **Sign-in slows down instead of locking out** — failures are counted per address and
  username, per address, and per username, with growing delays. 5 wrong passwords no longer
  lock the username for 15 minutes, so nobody can lock the admin out on purpose.
- **Cross-site writes refused** — state-changing requests from another site's page (by
  `Origin` / `Sec-Fetch-Site`) get 403.
- **Webhooks can't reach internal addresses** — loopback, private, link-local and cloud
  metadata addresses are refused when a webhook is saved and before each delivery, and
  redirects are not followed. Allow an internal receiver with `ARGUS_ALLOWED_PRIVATE_HOSTS`.
  AI base URLs, including saved model connections, can't point at link-local or metadata
  addresses; LAN servers such as Ollama still work.
- **Sign out sessions on password change** — changing your password ends your sessions on
  every other browser and device (this one stays signed in). Admin password resets,
  disabling a user and host-side `auth:reset-password` also end that user's sessions, and
  re-enabling a user never revives them. New **Sign out other sessions** on My account
  (`POST /api/auth/sessions/revoke`) and **Sign out everywhere** per user on Users
  (`POST /api/users/:id/sessions/revoke`, admin). A removed user's old cookie no longer
  works for a new account with the same username. Migration `0024` adds
  `users.sessions_revoked_at`.

### Fixed
- **Automation notification emails were never sent** — the engine treated the maintenance
  window check's result object as "muted", so every automation notification was skipped. They
  now send outside maintenance windows.
- **Never-synced devices were treated as ancient** — Graph reports a missing date as
  `0001-01-01`, which made a device enrolled days earlier look 739,948 days stale and planned an
  Intune retire. Dates before 1970 now count as unknown, and nothing acts on them (devices and
  user sign-in inactivity alike).
- **"Create the group for me" could make two groups** — clicking twice created duplicate Entra
  groups because Graph's name filter lags. Argus now reuses the group it created.
- **The sidebar showed v0.4.0 while loading** — it now shows no version until the server answers.

## [0.5.0] — 2026-11-27

Automations, sign-in and HTTPS. Argus can now fix what its reports find: 19 automations
run through a separate write-capable Entra app, start in read-only Audit, need explicit
confirmation to Enforce, cap changes per run and support rollback. Every page now needs a
sign-in, the container serves HTTPS, and `Group.ReadWrite.All` is opt-in.

**Upgrading from 0.4.0:** migrations apply automatically on start. Port 8100 now serves
HTTPS (set `ARGUS_TLS=off` behind a proxy that speaks plain HTTP to Argus), and the first
visit after start creates the admin account (open for 30 minutes).

### Security
- **Username + password sign-in** — every page and API route requires signing in. The
  first visit creates the admin account (open for 30 minutes after start); passwords are
  argon2id hashes; 5 failures lock a username for 15 minutes; Settings → Account changes
  the password; `bun run auth:reset-password <user>` recovers access from the host.
  Sessions last 12 hours. Scripts/CI can use a machine key as `Authorization: Bearer`.
  Anonymous `/api/health` returns only status. `ARGUS_AUTH_MODE=off` disables the gate.
- **HTTPS inside the container** — the image serves HTTPS on port `8100` with a self-signed
  certificate it generates on first boot (private key encrypted with `ARGUS_MASTER_KEY`,
  renewed before expiry), or your own via `ARGUS_TLS_CERT_FILE`/`ARGUS_TLS_KEY_FILE`.
  Next.js listens on loopback only; `ARGUS_TLS=off` restores plain HTTP.
- **Compose bind** — `ARGUS_BIND` (default `0.0.0.0`) chooses the host interface;
  `127.0.0.1` keeps Argus on the local machine.

- **Least-privilege Graph permissions (H2)** — permissions are split into read reports,
  send email, and an opt-in "Manage Entra groups" (`Group.ReadWrite.All`, off by default).
  Quick Setup and standard groups stay local unless opted in; Entra group writes are
  refused otherwise. Executor, test-send and Test Connection share one effective sender.
  New `GET/PUT /api/integrations/microsoft365/capabilities` and a Settings panel explain
  each capability before consent.

- **One run contract (H3)** — Run Now and scheduled runs share one delivery preflight
  (`deliveryPreflight()`: verified Mail.Send + effective sender), so the same job sends or
  is blocked the same way. Run Now on a paused job is a diagnostic run that never emails.
  Executions record `trigger` (scheduled/manual) and `deliveryStatus`
  (not_attempted/accepted/failed/unknown — "accepted" is not proof of receipt).
- **No silently undeliverable jobs (H4)** — catalog quick-enable, starter pack, clone and the
  job editor share `activationDecision()`: a job that would email no one is saved paused
  with a "Fix it" link. Jobs can be explicitly **compute-only** (`deliveryMode: "none"`).
- **Restart safety (H5)** — runs left unfinished by a stopped process are marked
  `interrupted` with delivery `unknown` at boot and never re-sent automatically; skipped
  scheduled fires (overlap, snooze) are recorded in the audit trail instead of only the console.
  The container boots the scheduler itself, without waiting for a health probe.

- **Failure-alert incidents (H7)** — one incident per failure streak (new `alert_incidents`
  table): admins are emailed once when the streak reaches the threshold, a failed alert send
  is recorded and retried with backoff (5 min → 6 h), a new streak within 1 hour of the last
  alert is recorded but not emailed, and the incident closes when the job recovers.
  `GET /api/alerts/incidents` lists them.

### Automations (merged from feat/automations)
- **Automations in the same app** — the automation engine (audit/enforce, per-run change
  limit, before/after snapshots, rollback) now shares Argus's sender, send check,
  templates, audit trail and restart handling. New policies and packs start in audit;
  enforce needs a finished audit of the current settings plus explicit confirmation, and
  is recorded with the signed-in user. Changing an enforcing policy's settings returns it
  to audit. Automation emails use an editable, versioned "Automation run template".
- **One plugin contract for reports, automations and templates** — new
  `src/services/automations/contract.ts`, `tests/automation-contract.test.ts` and
  `tests/template-contract.test.ts` run in the CI plugins job and in `plugin:validate`.
  `bun run plugin:new <id> --kind=automation` scaffolds an automation that passes the
  contract. The `argus-plugin` agent skill (`.claude/skills/argus-plugin/`) documents how
  to build each kind.
- `expired-app-secret-hygiene` is now medium risk (it deletes secrets with
  `Application.ReadWrite.All`).

### Added
- **Reports and automations in one place** — the Dashboard lists automation policies next to
  report jobs with a type tag ("Report" / "Automation · Audit|Enforce"), the same State and
  Last run columns (automation outcomes read Success, Drift found, Warning, Failed, Halted,
  Interrupted), a type filter, and overview counters that count both with the split shown.
  The Logs page shows report and automation logs together with a source filter, a type tag
  per line and links to the execution or run. `GET /api/logs` takes `source=all|report|automation`
  (default `all`) and `runId`; entries carry `source`, `runId` and `href`, with the same
  keyset paging and real totals across both sources. New run page `/automations/runs/<id>`
  shows the summary, each target's before/after state, and the run's logs.
- **Automations workspace** (`/automations`) — a catalog of 19 Microsoft 365 automations managed
  like the report catalog: Policies / Catalog / Runs tabs, solution packs, per-policy schedule,
  notify rules and `maxActionsPerRun` circuit breaker. Every policy starts in **Audit** (read-only
  what-if; `plan()` runs behind a guard that rejects POST/PATCH/DELETE) and moves to **Enforce**
  explicitly. Each change stores before/after JSON snapshots and a rollback payload; runs expand
  to show them with one-click **Roll back**.
- **Isolated `microsoft365-automation` integration** — separate read-write Entra app with its own
  `auto_*` vault keys, token cache, Graph transport and one-click provisioner; required scopes are
  derived from the automations' `requiredPermissions`.
- **User & OS lifecycle automations** (`catalog/lifecycle.ts`, "User & Device Lifecycle" pack) —
  Leaver Offboarding (disable + revoke sessions after `employeeLeaveDateTime`), Inactive Member
  Disable, Disabled Account Cleanup (soft-delete, restorable 30 days), Joiner/Mover Group Sync
  (`attribute=value => groupId` rules) and End-of-Support OS Device Lifecycle (keeps devices below
  a per-platform minimum OS in an Entra group, removes them once upgraded).
- **One-click group provisioning** for automation parameters (`POST /api/automations/provision`) —
  "Create group" creates or reuses the catalog-named `Argus - …` security group and fills its id
  (Unsupported OS group, Break-Glass groups). Adds `Group.Create` to the automation app scopes.
- **Single shared report template** — one template (`reportType "*"`) renders every report;
  jobs may still override via `templateId`. Variable Inspector regrouped into
  Context / Trend / Blocks / Report-specific tabs matching what the engine substitutes.
- **MIT license** — root `LICENSE` (Copyright 2026 Rohi Rikman); README license badge
  and License section point at it.
- **Report catalog expansion** — registered the full 26-report built-in surface across
  Identity, Security, Infrastructure, CSV usage reports, and Custom Manual Graph Query.
- **CSV usage-report transport** (`transport.getCsv`) for Microsoft 365 `/reports/*`
  302→CSV endpoints, with parsing and column-normalization helpers.
- **Tier-3 JSON reports** — User Risk Detections, Service Principal Risk Detections,
  Custom Security Attribute Audit, and Service Principal Sign-Ins.
- **Tier-1 JSON report polish** — Secure Score Trend now returns seven daily snapshots
  with trend, peer average, category totals, active/licensed users, enabled services,
  and lowest-score controls.
- **Live report probe/send helpers** for one-report validation and email review.
- **Row-level history & diff** (#3) — `execution_rows` snapshots keyed by
  `ReportDefinition.rowKey()`; pure added/removed/unchanged diff wired into the
  executor so `new_items` detects identity swaps, not just count arithmetic.
- **Trend chart** (#4) — per-job count-over-time SVG chart on execution detail
  (`recordsProcessed` across recent runs; current run marked).
- **Alerting & maintenance windows** (#6 + UI) — `metric_delta` conditional rule (named
  metric moves by ≥ delta in drop/rise/either vs prior run) plus global maintenance
  windows (recurring weekly or one-off; muted runs execute and persist as suppressed),
  complete with Settings maintenance-window CRUD UI and Job Form `metric_delta` builder.
- **Catalog discoverability UI** (#11) — search, category/maturity chips, permission-gap
  filter, Preview/Baseline badges, and a right-side detail drawer; Create job stays a
  deep-link to `/jobs/new?report=<id>`.
- **One-click Microsoft 365 deployment & X.509 certificate auth** — zero-dependency RSA-2048
  self-signed X.509 v3 DER certificate generator (`src/services/graph/cert.ts`) + `RS256`
  `client_assertion` token flow alongside Client Secret, Device Code 7-step Entra ID app
  provisioner (`src/services/graph/provisioner.ts`) auto-discovering tenant metadata and
  granting the required Graph scopes, plus upgrade-to-certificate for existing secret-based apps and
  CA-safe `.cer` + Azure CLI / PowerShell scripts.
- **Sender mailbox chooser & creation** (`Settings → Integrations → Advanced`) — switch
  between selecting an existing tenant mailbox (live directory dropdown + verification) or
  provisioning a dedicated unlicensed Shared Mailbox (`argus@<domain>`) with a least-privilege
  Exchange Online RBAC-for-Applications script and live Graph `sendMail` test verification.
- **Managed recipient groups (Entra ID + hybrid)** (`Settings → Recipients`) — auto-create or
  link Entra ID Security Groups (`Group.ReadWrite.All`), manage local groups and static
  addresses, live directory user/group search pickers, 1-click 3-group starter bootstrap,
  dynamic `/transitiveMembers` resolution at job run & test-send time with cached fallback,
  and job/global group attachment.
- **UI/UX overhaul & onboarding** — simplified `Settings → Integrations` into **`Quick Setup`**
  (single `Deploy to Microsoft 365` button + Device Code flow) vs **`Advanced`**, live
  `/api/health` sidebar indicator, `DEV` / `STAGING` environment pill badge, refresh-safe
  onboarding checklist (`src/components/onboarding-checklist.tsx`) + 4-report starter pack,
  and upgraded Template Editor (search filter, clone/delete custom templates, dirty guard +
  `Cmd/Ctrl+S`, cursor-aware variable chips, sandboxed iframe preview, collapsible history).
- **Two-branch DevOps pipeline (`dev` → `main`) & isolated stacks** — runtime `ARGUS_ENV`,
  isolated local dev (`bun run dev:isolated` / `./install.sh dev` on port `8101` with
  `./data/argus-dev.db`), isolated containers (`docker-compose.dev.yml`), non-root `USER bun` Dockerfile, GitHub Actions `CI` (`Quality`, `E2E`, `Docker smoke`),
  multi-arch GHCR publish (`linux/amd64`, `linux/arm64` tagged `:dev`, `:latest`, `:v*`),
  automated tag releases (`release.yml`), and GitHub branch rulesets on `main` & `dev`.

### Removed
- **Docker Swarm + Traefik stack** (`deploy/docker-stack.yml`). Argus ships as a single
  container via Docker Compose only.
- **Plugin contract for every registered plugin** — shared `src/services/reports/plugin-contract.ts`
  drives both `bun run plugin:validate` and `tests/plugin-contract.test.ts` (one test per plugin)
  over everything the runtime registry exposes, built-in **and** declarative. Declarative
  manifests accept an inline `fixtures` block for contract parity; two contract-tested examples
  ship in `examples/plugins/`.
- **Generated report catalog reference** — `bun run docs:catalog` (`--check` via
  `docs:catalog:check`, wired into CI) renders report id/name/category/data source/Graph
  permissions from the registry between markers in `docs/04-Guides/report-catalog.md`.
- **Template ownership** — `templates.managed` + `templates.source_hash`. Seeded defaults are
  Argus-managed; `bun run db:seed` upgrades a managed template only while its content still
  hashes to the default it was seeded from (the prior content is kept as a template version).

### Changed
- **Config import never silently activates work (H6)** — `POST /api/backup?mode=preview`
  dry-runs an import (create/update counts and names, scheduled jobs, missing template /
  recipient-group references, target M365 connection status) without writing. Real imports
  land every job paused (`status: "disabled"`), never register jobs with the scheduler or
  trigger runs (opt-in `?activate=true` restores bundle state), apply only whitelisted
  non-secret settings the bundle carries, and never let a bundle's empty value clear an
  existing target setting. Settings → Backup now shows the preview before confirming.
- **Dashboard separates lifecycle from last outcome (H8)** — a "State" pill
  (Active / Paused / Snoozed) sits apart from the last-run outcome pill; failed runs link
  straight to the execution detail and the job editor. Separate state and outcome filters.
- **Honest log pagination (H8)** — `GET /api/logs` takes `limit` (1–500) and an opaque
  keyset `cursor`, orders by `(timestamp, id)` for stable pages, and returns
  `meta.total` (real COUNT), `meta.hasMore`, and `meta.nextCursor`. The Logs page offers
  "Load more".
- **Sidebar split into Reports and Automations** — Overview (Dashboard) · Reports (Catalog,
  Templates, Runs & Logs) · Automations (Catalog, Policies, Runs) · Platform (Settings). All
  settings stay in one place: Settings → Integrations holds both the reporting app and the
  automation app. Automation tabs are real routes (`/automations/catalog`, `/automations/runs`).
  Nav test ids now derive from the href (e.g. `nav-automations-runs`).
- **Templates page** opens straight into the shared template editor (template list sidebar
  removed) with a "Preview as" report selector. Seed (`ensureSharedTemplate`) deletes untouched
  per-report template copies and keeps edited ones as job overrides; `templatesDao.resolve()`
  replaces `defaultFor()`.
- **Public docs links** — README and `docs/INDEX.md` retargeted at the shipped set
  (`docs/01-Architecture/`, `docs/04-Guides/`, root INSTALL/DESIGN/CHANGELOG/AGENTS/CLAUDE);
  gitignored planning trees are no longer linked.
- **Core reliability & performance** — unified bounded run queue (`enqueueRun` with `409`
  duplicate-run protection), single-flight OAuth token coalescing, vault-update cache
  invalidation, status-aware retry + timeouts on email/webhook dispatch, elimination of heavy
  `outputHtml` scans on list/history queries, DST-safe cached `Intl.DateTimeFormat` cron
  preview, and transactional backup import (incl. recipient groups & maintenance windows).
- **Toolchain upgrades** — ESLint 9 flat config (`eslint.config.mjs`) and Zod `^3.25.76`.
- **Report roadmap** (`docs/05-Reference/new-reports.md`) now states the Catalog shows
  every built-in report that is currently working, while `docs/04-Guides/report-catalog.md`
  tracks live-review status separately.
- **User Risk Detections** now limits detections to the last 7 days, joins current
  `/identityProtection/riskyUsers` state, shows why a user is at risk, and includes
  remediation status/action.
- **Service Principal Risk Detections** now limits detections to the last 7 days, joins
  `/identityProtection/riskyServicePrincipals`, aligns columns with the service-principal
  report, and includes why/remediation plus service-principal ID/IP address.
- **Conditional Access Failures** now limits sign-ins to the last 7 days, adds policy
  summary, failure reason, recommendation, created time, IP address, and client app.
- **Secure Score Trend** now compares the latest snapshot against the previous day,
  includes peer/category context, and sorts lowest-score controls first for remediation.
- **Report-catalog review tracker** updated with live findings for the reviewed reports.

- **Template upgrades never touch operator edits** — the legacy text-match upgrade in
  `seed()` is replaced by hash-based, ownership-aware upgrades. Edits/reverts through the
  templates API mark a template operator-owned; `POST /api/templates/:id/reset` makes a seeded
  default managed again. Seed now logs operator-owned templates with a newer default available.

### Fixed
- **API error codes in production builds** — `ArgusError` subclasses now declare literal
  `code`/`name`; `constructor.name` was minified (e.g. `"e"`) so clients got wrong error codes.
- Automation runs dispatch webhooks through the shared `enabledTargets()` payload contract and
  record delivery status like report runs.
- **Deterministic offline font builds** — switched `src/app/layout.tsx` from runtime
  `next/font/google` fetches to the already-installed local `geist` WOFF2 bundles
  (`GeistSans` / `GeistMono`), eliminating intermittent Docker/ARM64 build failures.
- Identity Protection `$top` paging remains capped at 500 for user and service-principal
  risk endpoints.
- `sp-risk-detections` and `risk-detections` no longer surface all-time historical noise;
  they focus on current risk and remediation from the last week.
- `sp-sign-ins` now includes `ipAddress` in live rows and tests.
- `conditional-access-failures` reads policy context from Graph's
  `appliedConditionalAccessPolicies` (v1.0 nested collection) instead of the
  unsupported/nonexistent `conditionalAccessPolicies` `$select`; also requires
  `Policy.Read.ConditionalAccess` so Graph returns the nested CA details.
- Secure Score control status/recommendation rendering now decodes HTML entities and
  avoids duplicated recommendation text.
- **Smoke catalog expect** — `scripts/smoke.sh` expects 26 reports (was 12) and
  templates floor `>=26`.
- **Health version & environment** — `GET /api/health` reads `version` from
  `package.json` and exposes `env` (`ARGUS_ENV`) + live integration status.
- Removed duplicate `create-job-dialog.tsx` / `create-job-form.tsx` dead components and ghost
  `X.509 Certificate` header badge when disconnected (`vault.configured === false`).
- Excluded internal `maintenance_window.*` entries from the Microsoft 365 activity audit feed.
- Restored `IconClose` export for `<CatalogClient>` drawer dismissal and updated `UX-C2` E2E
  selector (`catalog-create-risky-users`) to match the E1.3 drawer flow.
- Fixed `isAlreadyAssignedError` (`/already\s*exists?/i`) so duplicate Graph `/members/$ref`
  assignments remain idempotent, filtered `#EXT#` external guests out of mailbox/directory
  pickers even when `mail` lacks `#EXT#`, and fixed Drizzle `bun:sqlite` `.changes` prune counts.
- Fixed GitHub Actions `upload-artifact@v4` (`include-hidden-files: true`) so `.next` builds
  transfer cleanly into the Linux `E2E (Playwright)` job.

### Migrations
- `0012_white_leper_queen` (`execution_rows`), `0013_purple_katie_power` (`maintenance_windows`
  + `executions.metrics_snapshot`), `0014_blushing_wallop` (`recipient_groups`,
  `jobs.recipient_group_ids`, `settings.global_recipient_group_ids`).
- `0016_wild_tinkerer` (`templates.managed`, `templates.source_hash`); custom clones are marked
  operator-owned in SQL, and `runMigrations()` / `seed()` classify the remaining rows by content
  (current or legacy default → managed; anything edited → operator-owned).
  `jobs.recipient_group_ids`, `settings.global_recipient_group_ids`), `0015_reflective_northstar`,
  `0016_colossal_vanisher` (`automation_policies`, `automation_runs`, `automation_actions`,
  `automation_logs`).

### Tested
- **Automation smoke suite** (`tests/automations-smoke.test.ts`) — all 19 catalog automations run
  Audit → Enforce → Rollback through the real engine against a fake unhealthy tenant; plus
  lifecycle and provisioning unit tests. All 19 also ran in Audit against a live tenant.
- **393 unit/integration tests across 52 files** (`bun test tests/`, 1891 assertions): X.509 cert
  generation & `RS256` signing, 7-step Device Code provisioner, mailbox discovery/RBAC script/send,
  managed Entra recipient groups + executor expansion, cron preview, maintenance windows API,
  transactional backup, row diff, `metric_delta`, and Conditional Access / Secure Score reports.
- **26 functional Playwright E2E specs** (`bun run e2e:app`) across desktop (`1440px`/`1280px`)
  and mobile viewports, plus `bun run typecheck`, `bun run lint`, and `bun run build`.

## [0.4.0] — 2026-06-16

Frontend editorial overhaul + user-selectable theme system. Moves the UI from a
generic admin dashboard to a flat, typographic editorial tool — without changing
any workflow. Shipped in phases (P0–P5), each behind a visual-regression gate.

### Added
- **Theme system** — 5 user-selectable palettes (Graphite·Amber default, Slate·Bone,
  Carbon·Coral, Ink·Sky, Paper·Ink), picker in Settings → General. Re-tints canvas +
  accent only; layout is invariant (radius/spacing untouched). Persists via
  `localStorage` with a pre-paint inline script (no flash), independent of light/dark.
- **Visual-regression harness** (`e2e/vr.spec.ts`) — per-page desktop + mobile
  screenshots; per-platform baselines (local Darwin, CI Linux).
- **Contrast guard** (`tests/contrast.test.ts`) — asserts WCAG AA for muted text on
  every theme × light/dark.

### Changed
- **Font** Manrope → **Geist Sans** (Swiss grotesque). Mono stays JetBrains Mono.
- **Catalog** 3-col card grid → airy 2-col discovery tile grid: per-category in-house
  SVG icon on a theme-tinted wash, always-visible "Create job →" CTA, flat tiles
  (0px, no shadow).
- **Dashboard** 4 metric cards → a single hairline stat strip (large light numerals,
  uppercase labels); job-list container de-containerized.
- **Logs console** drops the fake-macOS traffic-light header and cold near-black
  background → minimal "Console" header on a warm carbon recess.
- **Settings nav** pill+shadow bar → underline tab bar (active = accent underline).
- **Accent scarcity** — amber stripped from default borders/badges/panel shadows;
  reserved for active state + primary CTAs.
- Removed the catalog "baseline ✓" indicator and the dashboard run-history sparkline.

### Fixed
- **Blurry text** — the grain overlay rendered *above* content (`z-index: 9999`),
  fuzzing glyph edges; now sits behind text. Also dropped forced
  `-webkit-font-smoothing: antialiased` for crisp subpixel rendering on the dark canvas.

### Removed
- `shadow-sm` / `rounded-xl` on panels across the app (DESIGN.md 0px / no-shadow
  compliance); shadows remain only on intentional overlays (modal, popover, bulk bar).

## [0.3.1] — 2026-06-16

Email + report-delivery polish from live use.

### Added
- **"Don't email empty reports"** setting (General tab, default on): a run that finds
  0 items is **suppressed** instead of emailed — applies to every report.

### Changed
- **Report email subject** drops the tenant GUID. Now `[Argus · <Category>] <Report name>`
  (e.g. `[Argus · Security] Inactive Guest Users`); the body subtitle shows the category,
  not the tenant id. Manual "Run now" no longer passes the tenant id as the org name.
  Existing default templates are upgraded in place on seed.
- **Job form**: the Graph-permissions panel collapses to a one-line "✓ granted" (with a
  *Show* toggle) when all required permissions are already granted — no more noise.

### Migrations
- `0011` settings.suppress_empty_reports.

## [0.3.0] — 2026-06-15

Overnight autonomous session + interactive follow-up: CI, a reworked Microsoft Graph
authorization flow, new features, broad test coverage, and a full report-flow audit
against a live tenant. See `NIGHTLY.md` and `docs/SETUP.md`.

### Added

**CI**
- GitHub Actions workflow (`.github/workflows/ci.yml`): on push + PR → `bun install`
  → `tsc` → `bun test` → `build`, with a deterministic `ARGUS_MASTER_KEY` job env.

**Microsoft Graph authorization (reworked)**
- **One-click Authorize** — delegated admin OAuth (auth-code) flow
  (`/api/integrations/microsoft365/authorize` + `/authorize/callback`): an admin signs
  in and Argus **appends the required application permissions to the app registration and
  grants them** (dynamic consent of `Application.ReadWrite.All` + `AppRoleAssignment.ReadWrite.All`).
- Shared `<GraphConsent>` control surfaced in **Settings, the Catalog banner, and the job
  form**; auto-checks permission status, collapses to a confirmation when granted.
- **Script fallback** that declares (`Update-MgApplication`) + grants all scopes in the
  admin's own session; redirect-URI hint + Entra portal deep link.
- `GET /api/integrations/microsoft365/required-permissions` (scopes + setup snippet);
  a `permissions.readable` flag distinguishes "consent pending" from "all missing".

**Features**
- **Dashboard search** + status/report-type filters (`filterJobs`).
- **Report download** — execution detail → HTML or CSV (`/api/executions/:id/download`).
- **Snooze a job** — pause N hours/days; scheduler skips while snoozed, auto-resumes.
- **Compare two executions** — side-by-side metric diff + logs.
- **Template version history** — snapshot on save + revert.
- **Test-send** a sample report; **failure alerts** to admins after N consecutive fails.

### Fixed

- **Report queries (audited live, 23/26 verified):** Identity Protection `$top` capped at
  500 (was 999 → 400); `provisioning-summary` (`$select` not allowed, field
  `provisioningAction`); `sp-sign-ins` + `custom-attr-audits` routed to the **beta** endpoint;
  `alerts_v2` reports require `SecurityAlert.Read.All`. Transport now supports a `/beta/` path.
- Idempotent grant — already-assigned roles (409 / 400 "already exists") count as granted.
- Jobs with no recipients end as a **warning**, not a hard failure.
- `.gitignore` no longer swallows `src/app/api/logs` + `src/app/logs` (CI now compiles them).

### Tested

- Coverage ~89% funcs / ~91% lines (245 tests). DI seams added for the grant orchestration,
  the admin-authorize flow, and `testConnection` so live-Graph logic is unit-tested without a tenant.
  New `scripts/probe-reports.ts` audits every report against a live tenant.

### Migrations

- `0007` audit · `0008` jobs.snoozed_until · `0009` template_versions · `0010` settings.alert_threshold.

## [0.2.0] — 2026-06-14

A large UX, settings, catalog, and reliability release driven by the UX spec
(`docs/spec-ux.md`) and the settings/reports spec (`docs/spec-settings-and-catalog.md`).

### Added

**Job creation & management (UX overhaul)**
- Dedicated job creation page `/jobs/new?report=<id>` with a shared, reusable job
  form (replaces the old modal dialog).
- Job edit page `/jobs/[id]/edit` and clone flow `/jobs/new?clone=<id>` (" (copy)").
- Quick-setup presets on the creation page (daily email, weekly digest, on-change alert).
- Live "next 5 runs" schedule preview, natural-language schedule summaries, and a
  custom-cron mode.
- Tags on jobs (new `tags` column) with a tag filter bar on the dashboard.
- Dashboard richness: health pill (last-3 runs), 20-run sparkline, bulk
  select/enable/disable/delete, and an Edit/Duplicate action.
- Required-permissions panel on the creation page — lists the report's Graph scopes
  plus `Mail.Send`, with a "grant in Entra" hint.

**Settings & platform**
- General tab: global recipients, admin contacts, language, app version, master-key banner.
- Schedule **timezone** (IANA) — jobs fire and preview in the configured zone.
- Configurable **data-retention** window (was a hardcoded 90-day prune).
- **From-address / Reply-To** overrides for outbound report email.
- **Backup** export/import (`/api/backup`) of jobs, templates, and non-secret settings —
  credentials and the master key are never exported.
- **Granular permission validation** — Test Connection probes the app's granted Graph
  permissions and lists the exact missing scopes (incl. `Mail.Send`).
- **One-click permission grant** — admin-consent bootstrap link plus programmatic
  `appRoleAssignment` of missing scopes via Graph (Settings → Integrations).

**Catalog — 12 → 26 built-in reports**
- Tier-1 JSON: Secure Score Trend, Provisioning Log Summary, Risky Service Principals.
- Tier-2 CSV usage reports (new `getCsv` transport seam + CSV parser): Teams User Activity,
  Mailbox Quota, M365 Groups Activity, OneDrive Usage, SharePoint Site Usage, Email
  Activity, Active Users per Service.
- Tier-3 JSON: User Risk Detections, SP Risk Detections, Custom Security Attribute Audit,
  Service Principal Sign-Ins.

### Changed

- **Settings navigation** restructured: `General` (default) + `Integrations`. Microsoft 365
  credentials moved into the Integrations vendor card; vendors are collapsible cards with
  brand logos (M365, GCP, AWS, Custom Webhook). Mailbox permissions folded into the M365
  card (standalone Permissions tab removed).
- **Catalog** cards now start the creation flow ("Create job" → `/jobs/new`) instead of
  opening the template editor.
- **Template previews** are report-specific (each shows its own report name/summary).
- **Legibility**: raised muted-foreground and border contrast tokens for readability.
- Execution detail shows the parent job's name + tags and a clickable run-history timeline.

### Fixed

- Connection test no longer reports a false "green": it now validates real Graph
  permissions and `Mail.Send` instead of merely checking that a mailbox string was saved.
- Graph errors are now human-readable — HTTP status + Graph error code + an actionable hint
  (e.g. a 403 names the exact permissions the failing report needs), instead of dumping the
  raw request URL.
- Templates page no longer offers a "Create job" button (kept as a separate workflow).

### Migrations

- `0003` settings `admin_contacts`
- `0004` jobs `tags`
- `0005` settings `timezone`, `retention_days`, `from_address`, `reply_to`
- `0006` settings `missing_permissions`

## [0.1.0] — 2026-06-13

Initial MVP.

### Added
- Next.js 14/16 App Router + Bun + Drizzle (bun:sqlite, WAL) foundation.
- Encrypted vault (AES-256-GCM) for Microsoft 365 credentials.
- Pluggable report engine + transport seam; 12 built-in reports.
- Cron scheduler with bounded run queue, baseline anomaly detection, conditional send.
- Email delivery via Graph `sendMail`; webhook delivery on suppression.
- Dynamic, editable HTML/text email templates with live preview.
- Premium "darkroom editorial" UI: in-house icon system, sidebar shell, design tokens.
- Docker deployment, `install.sh`, professional README.
