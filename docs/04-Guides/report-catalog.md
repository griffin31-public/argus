# Report Catalog — Reference & Review Status

Every built-in report, what it answers, and how far it's been reviewed end-to-end
against a live tenant. Updated as we work through them.

**Status legend**
- ✅ **Reviewed & polished** — verified live, columns/recommendations are good, emailed + confirmed.
- ✓ **Probed OK** — runs live with real data and sensible columns; not yet deeply reworked.
- ⚠ **Needs fix** — blocked or has a known issue (see notes).
- ◻ **Not yet reviewed** — registered and runs, but not individually audited.

> Cross-cutting note: the CSV usage reports (Mailbox, OneDrive, Groups and Sites Activity)
> only show **real names** when tenant report-name concealment is OFF
> (M365 Admin → Settings → Org settings → Reports). See the catalog heads-up.
>
> Deleted reports: DLP Alerts, Service Principal Risk Detections, M365 Groups Activity,
> SharePoint Site Usage, Teams User Activity, Active Users per Service, Custom Security
> Attribute Audit and Manual Graph Query are no longer in Argus. Saved jobs on them were
> moved to a replacement or paused by the upgrade (see the CHANGELOG).

---

## Identity

| Report | id | What it answers | Status | Notes |
|---|---|---|---|---|
| Daily Sign-in Anomalies | `sign-in-anomalies` | Failed sign-ins grouped by user + app, with decoded reason, app name/ID, attempt count, last-seen date, status, and a recommendation | ✅ | **Production ready.** Decodes AADSTS error codes to plain English (11 mapped), strips Microsoft placeholder garble, aggregates duplicate failures, surfaces the offending app. |
| Risky Users Report | `risky-users` | Users flagged by Identity Protection | ◻ | 0 in demo tenant. |
| MFA Registration Status | `mfa-registration` | Users not MFA-capable | ✓ | Real UPNs + capable flag. |
| Inactive Guest Users | `inactive-guest-users` | External guests inactive 90+ days | ✅ | Live review completed. Demo tenant has 0 inactive guests; unit coverage verifies stale + never-signed-in guests. |
| License Reclamation | `dormant-licensed-users` | Reclaimable licenses: dormant / never / disabled-but-licensed (zombie), with a plain-English recommendation per user | ✅ | Reframed from "Email Activity". Per-job threshold (Advanced → dormant days, default 30). |

## Security

| Report | id | What it answers | Status | Notes |
|---|---|---|---|---|
| Security Alerts Digest | `security-alerts-digest` | Active security alerts by severity | ⚠ | 403 — app missing permission on `/security/alerts_v2` (`SecurityAlert.Read.All`). |
| Conditional Access Failures | `conditional-access-failures` | Sign-ins blocked by CA policy | ✓ | Live probe: 0 last-week failures. Fetch now limits to the last 7 days and rows include app, CA policy context when available, failure reason, recommendation, created time, IP, and client app. |
| Secure Score Trend | `secure-score` | Microsoft Secure Score control states | ✅ | Live email verified. Fetches 7 daily snapshots, shows current score, max, pct, trend, peer average, category totals, and lowest-score controls with implementation status/recommendation. |
| Risky Service Principals | `risky-service-principals` | Service principals flagged risky | ◻ | 0 in demo tenant. |
| User Risk Detections | `risk-detections` | Identity Protection risk detections | ✓ | Live probe: 0 current/last-week items. Fetch now limits detections to the last 7 days, joins current risky-user state, shows why, and includes remediation status/action. |
| Service Principal Sign-Ins | `sp-sign-ins` | App/service-principal sign-in activity | ✅ | Live email verified. Rows show app, service principal ID, IP address, date, result, and failure reason. |

## Infrastructure

| Report | id | What it answers | Status | Notes |
|---|---|---|---|---|
| License Utilization | `license-utilization` | Seat economics per SKU: bought vs used vs available, over-allocated, with a recommendation | ✅ | **Production ready.** Adds available seats + per-SKU recommendation (over-allocated / unused / healthy); free SKUs excluded from noise; attention-first sort. Complements License Reclamation (SKU-level vs user-level). |
| App Secrets / Certificates Expiry | `app-secrets-expiry` | App credentials expiring soon | ✓ | Real app + credential + daysLeft. |
| Device Compliance (Intune) | `device-compliance` | Non-compliant managed devices | ◻ | 0 in demo tenant. |
| Audit Log Summary | `audit-log-summary` | Recent directory audit activity | ✅ | Live review completed. Unit coverage verifies activity/category/by/result aggregation. |
| Provisioning Log Summary | `provisioning-summary` | App provisioning events | ◻ | 0 in demo tenant. |
| Mailbox Quota Status | `mailbox-quota` | Mailboxes near quota | ◻ | CSV — 0 near quota in demo. |
| OneDrive Storage & Quota | `onedrive-usage` | OneDrive accounts near allocation | ◻ | CSV — review pending. |

---

## Generated reference — ids, data sources & Graph permissions

<!-- BEGIN GENERATED: report-catalog (bun run docs:catalog) -->
<!-- Do not edit by hand: regenerate with `bun run docs:catalog`. -->

**20 built-in reports** registered and contract-tested (`bun run plugin:validate`).

### Identity (6)

| Report | id | Data source | Maturity | Required Graph permissions |
|---|---|---|---|---|
| Daily Interactive Sign-in Failures and Legacy Clients | `sign-in-anomalies` | graph-v1 | stable | `AuditLog.Read.All` |
| Risky Users Report | `risky-users` | graph-v1 | stable | `IdentityRiskyUser.Read.All` |
| MFA Registration Status | `mfa-registration` | graph-v1 | stable | `AuditLog.Read.All`, `User.Read.All` |
| Users Relying on Phone (SMS/Voice) MFA | `phone-mfa-reliance` | graph-v1 | stable | `AuditLog.Read.All`, `UserAuthenticationMethod.Read.All`, `User.Read.All` |
| Guest Sign-in Activity Review | `inactive-guest-users` | graph-v1 | stable | `User.Read.All`, `AuditLog.Read.All` |
| Dormant and Disabled Licensed Users | `dormant-licensed-users` | graph-v1 | stable | `User.Read.All`, `AuditLog.Read.All`, `LicenseAssignment.Read.All` |

### Security (6)

| Report | id | Data source | Maturity | Required Graph permissions |
|---|---|---|---|---|
| Security Alerts Digest | `security-alerts-digest` | graph-v1 | stable | `SecurityAlert.Read.All` |
| Conditional Access Failures | `conditional-access-failures` | graph-v1 | stable | `AuditLog.Read.All`, `Policy.Read.ConditionalAccess` |
| Secure Score Snapshot and Change | `secure-score` | graph-v1 | stable | `SecurityEvents.Read.All` |
| Risky Service Principals | `risky-service-principals` | graph-v1 | stable | `IdentityRiskyServicePrincipal.Read.All`, `IdentityRiskEvent.Read.All`, `Application.Read.All`, `User.Read.All` |
| User Risk Detections | `risk-detections` | graph-v1 | stable | `IdentityRiskEvent.Read.All`, `IdentityRiskyUser.Read.All` |
| Service Principal Sign-In Failures | `sp-sign-ins` | graph-beta | preview | `AuditLog.Read.All` |

### Infrastructure (8)

| Report | id | Data source | Maturity | Required Graph permissions |
|---|---|---|---|---|
| License Utilization | `license-utilization` | graph-v1 | stable | `LicenseAssignment.Read.All` |
| App Secrets / Certificates Expiry | `app-secrets-expiry` | graph-v1 | stable | `Application.Read.All`, `User.Read.All` |
| Device Compliance (Intune) | `device-compliance` | graph-v1 | stable | `DeviceManagementManagedDevices.Read.All` |
| Entra Directory Audit Summary | `audit-log-summary` | graph-v1 | stable | `AuditLog.Read.All` |
| Provisioning Log Summary | `provisioning-summary` | graph-v1 | stable | `AuditLog.Read.All`, `Directory.Read.All` |
| Mailbox Quota Status | `mailbox-quota` | usage-csv | stable | `Reports.Read.All` |
| Microsoft 365 Groups and SharePoint Sites Activity | `groups-and-sites-activity` | usage-csv | stable | `Reports.Read.All` |
| OneDrive Storage & Quota | `onedrive-usage` | usage-csv | stable | `Reports.Read.All` |

### Community reports (11)

Read-only YAML reports from `community-reports/` (see [write-a-report.md](write-a-report.md)).

| Report | id | Product | Severity | Author | Required Graph permissions |
|---|---|---|---|---|---|
| [App consents granted in the last 7 days](../../community-reports/app-consent-grants.md) | `app-consent-grants` | Entra ID | high | @argus-maintainers | `AuditLog.Read.All` |
| [App registrations without an owner](../../community-reports/app-registrations-without-owner.md) | `app-registrations-without-owner` | Entra ID | low | @argus-maintainers | `Application.Read.All` |
| [Conditional Access policies that aren't enforced](../../community-reports/conditional-access-not-enforced.md) | `conditional-access-not-enforced` | Conditional Access | medium | @argus-maintainers | `Policy.Read.ConditionalAccess` |
| [Guest invitations not accepted after 30 days](../../community-reports/guest-invitations-pending.md) | `guest-invitations-pending` | Entra ID | low | @argus-maintainers | `User.Read.All` |
| [Guest accounts created in the last 7 days](../../community-reports/guests-invited-last-7-days.md) | `guests-invited-last-7-days` | Entra ID | medium | @argus-maintainers | `User.Read.All` |
| [High-severity security alerts still open after 7 days](../../community-reports/high-severity-alerts-still-open.md) | `high-severity-alerts-still-open` | Defender | high | @argus-maintainers | `SecurityAlert.Read.All` |
| [Intune devices that haven't synced for 30 days](../../community-reports/intune-devices-not-syncing.md) | `intune-devices-not-syncing` | Intune | low | @argus-maintainers | `DeviceManagementManagedDevices.Read.All` |
| [PIM role activations and their justification](../../community-reports/pim-role-activations.md) | `pim-role-activations` | Entra ID | medium | @argus-maintainers | `AuditLog.Read.All` |
| [Devices with no sign-in for 90 days](../../community-reports/stale-entra-devices.md) | `stale-entra-devices` | Entra ID | low | @argus-maintainers | `Directory.Read.All` |
| [More than four Global Administrators](../../community-reports/too-many-global-admins.md) | `too-many-global-admins` | Entra ID | high | @argus-maintainers | `Directory.Read.All` |
| [Users without a manager](../../community-reports/users-without-manager.md) | `users-without-manager` | Entra ID | low | @argus-maintainers | `User.Read.All` |

### Application permissions (union)

Read-only Microsoft Graph **application** permissions needed to run every built-in report
(dispatch additionally needs `Mail.Send` — see SETUP.md):

- `Application.Read.All` — `app-secrets-expiry`, `risky-service-principals`
- `AuditLog.Read.All` — `sign-in-anomalies`, `mfa-registration`, `phone-mfa-reliance`, `inactive-guest-users`, `dormant-licensed-users`, `conditional-access-failures`, `audit-log-summary`, `provisioning-summary`, `sp-sign-ins`
- `DeviceManagementManagedDevices.Read.All` — `device-compliance`
- `Directory.Read.All` — `provisioning-summary`
- `IdentityRiskEvent.Read.All` — `risky-service-principals`, `risk-detections`
- `IdentityRiskyServicePrincipal.Read.All` — `risky-service-principals`
- `IdentityRiskyUser.Read.All` — `risky-users`, `risk-detections`
- `LicenseAssignment.Read.All` — `dormant-licensed-users`, `license-utilization`
- `Policy.Read.ConditionalAccess` — `conditional-access-failures`
- `Reports.Read.All` — `mailbox-quota`, `groups-and-sites-activity`, `onedrive-usage`
- `SecurityAlert.Read.All` — `security-alerts-digest`
- `SecurityEvents.Read.All` — `secure-score`
- `User.Read.All` — `mfa-registration`, `phone-mfa-reliance`, `inactive-guest-users`, `dormant-licensed-users`, `app-secrets-expiry`, `risky-service-principals`
- `UserAuthenticationMethod.Read.All` — `phone-mfa-reliance`

<!-- END GENERATED: report-catalog -->

---

## Review approach (per report)
1. Probe live: `bun scripts/probe-report-dump.ts <id>` — inspect real columns + sample rows.
2. Fix field mappings / reframe purpose / add recommendations as needed.
3. Send to verify: `bun scripts/send-report.ts <id> <email>`.
4. Confirm, commit, update this table.
