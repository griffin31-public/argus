# Automations Guide

> **Last updated:** 2026-11-29

Automations fix what reports find. Browse them in the one **Catalog** next to the reports
(each card is tagged **Report** or **Automation**; automation cards also show their risk level),
and manage the ones you set up in the **Automations** section:

| Page | Route | Use it to |
|------|-------|-----------|
| Catalog | `/catalog?type=automation` | Browse the built-in automations, add a policy (Audit mode), deploy a pack |
| Policies | `/automations` | Run Audit / Enforce, enable, disable, delete |
| Runs | `/automations/runs` | See what each run found or changed, before/after state, roll back |

## 1. Connect the automation app

Automations use a **separate, read-write Entra app** (`microsoft365-automation`, default display name `Argus M365 Automation`). The reporting app (`microsoft365`, `Argus M365`) stays read-only and is never used for changes. The two apps never share credentials: each has its own vault keys, token cache and Graph client (`src/services/graph/entra-apps.ts`).

Open **Settings → Integrations** and find the **Microsoft 365 Automation** card:

1. **Quick Setup** — sign in with a Microsoft device code. Argus registers the Entra app, provisions the Enterprise service principal, generates a self-signed X.509 certificate (private key never leaves Argus; encrypted in the SQLite vault), grants the Graph scopes the catalog needs, and verifies live certificate authentication.
2. **Advanced** — save Tenant ID and Client ID manually, then upload a `.cer` certificate or enter a client secret. Grant Graph permissions and run **Test Connection**.
3. Choose the scope mode: **all catalog scopes on create**, **active-policy scopes on upgrade**. A new app gets every scope the catalog needs; on upgrade Argus only adds to the app's existing permissions and never removes any (`src/services/graph/automation-provisioner.ts`, `defaultScopeMode`).
4. Re-run the grant whenever a new automation or a new permission (for example `Group.Create`) is added — the card lists missing scopes. User writes use narrow scopes (`User.EnableDisableAccount.All`, `User.RevokeSessions.All`, `User.DeleteRestore.All`, `LicenseAssignment.ReadWrite.All`) instead of `User.ReadWrite.All`; an app set up before that change needs a re-grant.
5. For least privilege, choose **active-policy scopes** on create as well: the app then holds only what your enabled policies use, and each new policy asks for its own scopes.

The Automation app is read-write and is used only by automation `apply()` and `rollback()`.

## 2. Add a policy

From the **Catalog**, click **Add policy** (or **Deploy (Audit)** on a pack) and fill in the parameters.

- **One-click group.** Parameters that need a security group show **Create group "Argus - …"**. The name comes from the catalog definition, never from the request. Argus looks for an existing group with that exact name — or the group it last created under that name — and reuses it, so repeated clicks never create duplicates (`src/services/automations/provision.ts`). Group writes run on the separate automation app, triggered by an explicit operator click.
- Every new policy starts in **Audit** (`src/db/schema.ts`).

Packs (`src/services/automations/registry.ts`, `AUTOMATION_SOLUTION_PACKS`):

| Pack | Automations |
|------|-------------|
| Zero-Trust & Lockout Guardrails | break-glass-ca-exclusion-guardrail, ca-baseline-and-named-location-guardrail, privileged-role-drift-guard, tenant-authorization-policy-guardrail |
| Active Threat Containment | high-risk-user-containment, risky-workload-identity-containment, external-mailbox-forwarding-remediation, risky-oauth-consent-revocation |
| Lifecycle Hygiene & FinOps Reclaim | disabled-user-license-group-reclaim, dormant-user-license-reclaim, stale-b2b-guest-cleanup |
| User & Device Lifecycle | joiner-mover-group-sync, leaver-offboarding, inactive-user-disable, disabled-user-cleanup, unsupported-os-lifecycle, stale-device-hygiene |

## 3. Audit vs Enforce

| Mode | What happens |
|------|--------------|
| **Audit** | Read-only what-if. `plan()` runs behind a guard that rejects any POST/PATCH/DELETE against Microsoft Graph (`src/services/automations/engine.ts`, `createReadOnlyPlanGuard`). The run lists what *would* change, with before/after state. |
| **Enforce** | Applies the planned changes sequentially. Each applied change stores before/after JSON and, when reversible, a rollback payload. If the plan has more changes than **maxActionsPerRun** (default 25), the circuit breaker halts the run before any change is made and leaves everything for review. The Enforce button needs a second click to confirm. One run per policy at a time; an overlapping run gets `409`. |

Recommended rollout: run Audit, read the run in **Runs**, add exclusions, then Enforce.
Report-only findings (for example stale Entra devices from Stale Intune & Entra Device Lifecycle Hygiene) run in both modes and never consume the Enforce change limit.

## 4. Safety guards

- `plan()` is read-only by engine guard — Audit can never change the tenant.
- New policies and pack deployments default to Audit.
- Exclusion lists on every user-affecting automation (break-glass and service accounts). Inactive-user disable, leaver offboarding, disabled-user cleanup and stale guest cleanup also skip every directory role holder: standing assignments, PIM-eligible assignments and members of role-assignable groups. High-risk user containment lists those admins for a person to handle instead of disabling them, and skips accounts that are already disabled.
- AD-synced users and dynamic / on-prem groups are skipped — they cannot be changed from the cloud.
- Graph timestamps of `0001-01-01` count as unknown (`src/services/automations/helpers.ts`, `daysSinceIso`): a never-set `employeeLeaveDateTime` or `lastSyncDateTime` means "don't act", never "act now".
- Since PR #52, a planned tenant change without a rollback payload carries `irreversible: true` (`src/services/automations/contract.ts`, `checkPlannedActions`). The run and the UI show a red **Irreversible** badge. Today that is three actions: `retire_intune_device` (Stale Intune & Entra Device Lifecycle Hygiene, off by default), `remove_expired_app_secret` (Expired App Secret Cleanup & Owner Enforcement, retired from the catalog) and `assign_group_owner` (Ownerless M365 Group, because removing the only owner again would leave the group ownerless). An irreversible action and a rollback payload are a contradiction, so nothing marked irreversible can be rolled back after Enforce.
- Enforce applies an irreversible change only to a target that the latest finished audit run of the current settings already listed. A new target is held (status `skipped`, with the reason) and the run ends in `warning`; run audit, review the plan, then enforce. Reversible changes are not held, so scheduled enforcement keeps working.
- Break-glass exclusions need at least two configured users that exist; a break-glass group may hold only those users. The CA baseline guardrail reports, instead of enabling, a mandatory policy for all users or for admin roles that does not exclude the configured break-glass IDs (or, with none configured, excludes nobody), and leaves a named location's trust flag alone unless told otherwise.
- Stale guest cleanup in delete mode waits the threshold plus **Extra Days Before Delete** (default 30), so a guest disabled by the last disable run is not deleted straight away.
- Global Admin removal needs two approved Global Admins to remain; PIM activations are never removed.
- Fallback custodians (app secret hygiene, ownerless groups) must be enabled member accounts.
- A failed read is reported as "not checked" (mailbox forwarding, OAuth consent), never counted as clean or revoked.
- If an action's first write reaches Graph and a later write fails, the action is saved as failed with `afterState.partial = true` and the writes that landed. It can still be rolled back.
- **Protected accounts.** Settings → Protected accounts holds users (UPN or object ID), groups (all their members) and apps (appId) that no automation changes. Each automation declares what it protects (`protects: [users]`, `[apps]`, `[breakGlass]` or `[]` in its YAML), and the engine resolves the list with read-only calls before every plan. An entry that isn't in the tenant fails the run, so a typo never leaves an account unprotected. A planned change on a protected target becomes a report-only `skip_protected` line, or with **Skip quietly** is left out and counted in the summary. Entries tagged break-glass are the default break-glass list for the two Conditional Access guardrails. **Check against the tenant** shows what each entry resolves to.
- **Tier-0 automations.** Expired App Secret Cleanup (retired from the catalog) and Compromised Workload Identity Containment need `Application.ReadWrite.All`, and the Privileged Role Drift Guard needs `RoleManagement.ReadWrite.Directory`. With either, the automation app can give itself or anyone more access, so the catalog marks these automations **Tier-0** and the automation integration page warns once the app holds such a scope (`src/lib/tier0-permissions.ts`). Protect that app like a Global Admin: certificate credentials only, a Conditional Access policy for workload identities that limits where it can sign in from, and alerts on its sign-ins and on any new credential added to it. Use **active-policy scopes** so the app only holds these permissions while such a policy is enabled.
- **High-risk automations.** Expired App Secret Cleanup and Compromised Workload Identity Containment need `Application.ReadWrite.All`, and the Privileged Role Drift Guard needs `RoleManagement.ReadWrite.Directory`. With either, the automation app can give itself or anyone more access, so the catalog marks these automations **Tier-0** and the automation integration page warns once the app holds such a scope (`src/lib/tier0-permissions.ts`). Protect that app like a Global Admin: certificate credentials only, a Conditional Access policy for workload identities that limits where it can sign in from, and alerts on its sign-ins and on any new credential added to it. Use **active-policy scopes** so the app only holds these permissions while such a policy is enabled.

## 5. Roll back

In **Runs**, expand a run and click **Roll back** on an applied change. Argus replays the stored rollback request (re-enable a user, restore from the recycle bin, re-add or remove a group member, restore a policy state).

Intune device retire, expired app secret removal and ownerless-group owner assignment have no rollback payload and cannot be undone — Enforce only applies them to targets a reviewed Audit run listed. Containment rollbacks re-enable the account but cannot undo revoked sessions or a compromise confirmation.

## 6. Catalog

| Automation | Category | Risk | Changes | Rollback | Irreversible? |
|------------|----------|------|---------|----------|---------------|
| Break-Glass Conditional Access Exclusion Guardrail | conditional-access | high | Adds break-glass users/groups to CA policy exclusions | Restore previous exclusions | No |
| Conditional Access Baseline & Trusted IP Guardrail | conditional-access | high | Re-enables mandatory CA policies, resets trusted named location CIDRs | Previous state | No |
| High-Risk User Auto-Containment | security | high | Blocks sign-in and revokes sessions for uncontained high-risk users | Re-enable sign-in | No |
| Compromised Workload Identity Auto-Containment | security | high | Disables risky service principals | Re-enable | No |
| External Mailbox Forwarding Rule Remediation | security | medium | Disables inbox rules forwarding outside verified domains | Re-enable rule | No |
| Unverified OAuth2 Phishing Consent Revocation | security | medium | Deletes high-risk delegated grants | Re-create grant | No |
| Entra Tenant Authorization Policy Guardrail | identity | high | Keeps `authorizationPolicy` settings (app and tenant creation, guest invitations, MSOnline); does not change consent | Previous settings | No |
| Stale & Unredeemed B2B Guest Cleanup | identity | medium | Disables unredeemed B2B invitations and accepted guests with no sign-in for N days; lists guests with unknown activity for review; delete mode only removes guests that are already disabled | Re-enable / restore | No |
| Disabled User License & Group Reclaim | licensing | medium | Removes named direct licenses from disabled users; group removal is opt-in | Re-assign licenses | No |
| Dormant Premium & Add-On License Reclaim | licensing | medium | Removes add-on SKUs from inactive users | Re-assign | No |
| Privileged Tier-0 Role Drift Guard | governance | high | Removes unapproved standing role assignments; keeps two approved Global Admins and skips PIM activations | Re-assign | No |
| Expired App Secret Cleanup & Owner Enforcement (retired) | governance | medium | Removes expired client secrets; assigns a fallback owner to ownerless App Registrations | Owner change reversible; secret removal has no rollback | Yes — secret removal |
| Privileged Role Drift Guard | governance | high | Removes unapproved standing privileged role assignments; lists unapproved PIM-eligible ones for review; keeps two approved Global Admins and skips PIM activations | Re-assign | No |
| Expired App Secret Cleanup & Owner Enforcement | governance | medium | Removes expired client secrets; assigns a fallback owner to ownerless App Registrations | Owner change reversible; secret removal has no rollback | Yes — secret removal |
| Ownerless M365 Group & Team Custodian Assignment | governance | low | Assigns an active member or a verified fallback owner to ownerless groups and teams | None (hand over manually) | Yes — owner assignment |
| Stale Intune & Entra Device Lifecycle Hygiene | devices | medium | Retires stale Intune devices when a threshold is set (off by default); reports stale Entra devices without deleting them | None for Intune retire; Entra findings are report-only | Yes — Intune retire |
| Leaver Offboarding (Leave Date) | identity | high | Disables sign-in and revokes sessions once `employeeLeaveDateTime` passed (plus grace days) | Re-enable sign-in | No |
| Inactive Member Account Disable | identity | high | Disables cloud members with no sign-in for N days (default 90); lists enabled accounts with no sign-in recorded for review | Re-enable | No |
| Disabled Account Cleanup (Soft-Delete) | identity | high | Soft-deletes disabled accounts idle N days (default 180); objects stay restorable 30 days | Restore from the 30-day recycle bin | No |
| Joiner / Mover Group Sync | governance | medium | Adds members per `attribute=value => groupId` rules; removal is opt-in (otherwise members who no longer match are listed); refuses role-assignable and mail-enabled groups | Inverse membership | No |
| Minimum OS Version Device Group | devices | low | Keeps devices below the per-platform minimum OS in an "Argus - Unsupported OS Devices" group; removes upgraded ones; exempt devices by name | Inverse membership | No |

19 built-in automations, each a YAML file in `automations/` that wires the shared tools in `src/plugins/tools/` (loader: `src/plugins/yaml-automations.ts`; catalog order: `BUILTIN_AUTOMATION_ORDER` in `src/services/automations/registry.ts`). `bun run plugin:new <id> --kind=automation` scaffolds a new one.

**Retired automations.** `hidden: true` in an automation's YAML retires it: it leaves the catalog, the solution packs, policy creation (`POST /api/automations` refuses it) and the AI investigations' suggestions (`listCatalogAutomations()` in `src/services/automations/registry.ts`), but it still resolves, so saved policies keep running and can be rolled back, and its scopes stay in the consent list. `GET /api/automations/catalog` lists a retired automation only while it still has policies, flagged `hidden: true`. Retired today: `expired-app-secret-hygiene` (removing a secret that has already expired adds little security, can't be undone and needs `Application.ReadWrite.All`; the "no active owner" finding moves into the `app-secrets-expiry` report). Its file is deleted in a later release.

## 7. Verification

`tests/automations-smoke.test.ts` runs every automation Audit → Enforce → Rollback through the engine against a fake unhealthy tenant; `bun test tests/` must stay green when adding automations. `bun run plugin:validate` and `tests/automation-contract.test.ts` check every catalog entry (`src/services/automations/contract.ts`).

## See also

- `docs/04-Guides/SETUP.md` — first-time setup and connecting Microsoft 365
- `docs/04-Guides/report-catalog.md` — built-in reports (generated with `bun run docs:catalog`)
- `docs/01-Architecture/SERVICES.md` — automation engine, executor and scheduler
