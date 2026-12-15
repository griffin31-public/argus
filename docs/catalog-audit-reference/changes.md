# Argus catalog — implementation report

> **Update: deleted.** Every item this page kept for compatibility is now deleted from Argus: the reports `active-users-counts`, `custom-attr-audits`, `dlp-alerts`, `m365-groups-activity`, `manual-graph-query`, `sharepoint-site-usage`, `sp-risk-detections` and `teams-user-activity`, and the automation `expired-app-secret-hygiene`. Their YAML files named below no longer exist. Migration `drizzle/0040_remove_retired_catalog.sql` moved saved jobs to a replacement (`dlp-alerts` to `security-alerts-digest` with `source=dataLossPrevention` and `statusMode=all`; `m365-groups-activity` and `sharepoint-site-usage` to `groups-and-sites-activity`; `sp-risk-detections` to `risky-service-principals`) and paused the rest, with an Activity event for each. The rest of this page is kept as it was written.

**Status: verified on the local branch; not approved for deployment or hard deletion.**

Branch `fix/catalog-audit-improvements` · implementation base `0b7d2ed2b3589733a5c1f4fecb23531ad1ebe46d` · verified code `1457453215c107406c436f5ad7f542f7674dfe1e`. No push, PR, deployment, live Graph, or live tenant DB. The [historical audit](before.html) examined a divergent checkout; counts here are measured against the actual dev base, not the 51 historical audit definitions.

## Result at a glance

- **28 catalog definitions changed:** **19 reports** and **9 automations**. Of these, 1 new and 0 hard-deleted. This is a catalog-item count, not a line or test count.
- **Four retired from new-job selection:** `active-users-counts`, `dlp-alerts`, `m365-groups-activity`, `sharepoint-site-usage`. The four IDs remain registered for compatibility and are not silently migrated. Candidate hidden flags also include: none.
- **1,189 fixture/unit tests passed.** Typecheck, lint, generated catalog parity, plugin validation (30 registered reports plus two examples; 19 automations), and the production build passed in an isolated checkout. No browser end-to-end tenant flow was run.
- **Independent review:** Max approved the initial implementation at b84c126 and the runtime delta at fa18852. The final commit 1457453 changes only integration-test assertions, which Bob reran. Seven existing fixture pairs preserved the exact Graph requests, writable plans and simulated writes across the reporting follow-up.

## Every catalog definition changed

| Item | Source | User-visible or operational change |
|---|---|---|
| `active-users-counts` | `reports/active-users-counts.yaml` | No longer selectable for new scheduled jobs or quick-enable; its full definition remains available to existing jobs. No hard deletion. |
| `app-secrets-expiry` | `reports/app-secrets-expiry.yaml` | derive splits "unknown date" (expiryAge empty) from "outside window"; where now includes unknown-date credentials; stats.unknownDates; golden: NoDates row appears last (existing cred.endDateTime sort, missing last), count 6→7. Behavioural test: tests/catalog-phase3.test.ts. |
| `device-compliance` | `reports/device-compliance.yaml` | display.sort by lastSyncDateTime ascending (oldest sync first; missing last). Unknown/other already split on dev (verified). Golden unchanged (fixture order already oldest-first). |
| `dlp-alerts` | `reports/dlp-alerts.yaml` | Hidden from new jobs. Existing IDs stay resolvable. For new jobs use `security-alerts-digest` with `source=dataLossPrevention` and `statusMode=all`. |
| `groups-and-sites-activity` | `reports/groups-and-sites-activity.yaml` | New combined report with separate Group and Site rows. Reads both CSVs and does not infer group-to-site identity. |
| `guests-invited-last-7-days` | `community-reports/guests-invited-last-7-days.yaml` | title/column renamed Invited→Created (ID unchanged, saved jobs unaffected; signal is createdDateTime, never invite acceptance). |
| `m365-groups-activity` | `reports/m365-groups-activity.yaml` | Hidden from new jobs; legacy schedules retain the original schema and behavior. The combined report also surfaces groups with unknown activity. |
| `manual-graph-query` | `reports/manual-graph-query.yaml` | summary now labels it an operator tool, discloses first-six-fields display and truncation (absence in email ≠ absence in Graph). |
| `mfa-registration` | `reports/mfa-registration.yaml` | joins disabled users (/users filter accountEnabled eq false, top 999 — phone-mfa-reliance pattern) and keeps them out of rows AND denominators; golden variables unchanged (only +1 request). Mandatory join (failure rejects run — regression-tested). Residual: registered-scope still lacks per-user methods detail (report scope, documented); rowKey remains UPN (stable). |
| `onedrive-usage` | `reports/onedrive-usage.yaml` | stats.knownAccounts added (totalAccounts = knownAccounts + unknownUtilization reconciles: golden 4 = 2 + 2). |
| `provisioning-summary` | `reports/provisioning-summary.yaml` | statusDetails reason column added (default —); display sort failures before skipped, then newest first. Golden reviewed: pv-3 (skipped) now last. |
| `risk-detections` | `reports/risk-detections.yaml` | join.optional:true (new DSL flag): failed current-risk read keeps detection events, marks result incomplete (isIncomplete), currentState resolves unknown. Success path unchanged (golden identical). Regression-tested both paths. |
| `risky-service-principals` | `reports/risky-service-principals.yaml` | severityOrder derive + sort severity desc, then riskLastUpdatedDateTime desc (engine sorts before limit on dev, so cap keeps highest severity). Regression-tested order. |
| `risky-users` | `reports/risky-users.yaml` | same severity-first sort. Golden reviewed (ru-6 high moved above ru-2 medium). |
| `secure-score` | `reports/secure-score.yaml` | empty input now reads currentScore/maxScore "unavailable" (was 0/0) + snapshots count stat; engine count coercion maps non-numeric count variable to 0 instead of NaN (variables stay honest; validator + existing empty-tolerance tests pass). Golden +snapshots only. |
| `security-alerts-digest` | `reports/security-alerts-digest.yaml` | Adds source and status options for DLP and all-status review. Defaults still show active alerts across sources. |
| `sharepoint-site-usage` | `reports/sharepoint-site-usage.yaml` | Hidden from new jobs; existing schedules retain legacy site rows, including legacy fields. The combined report adds a typed Site view. |
| `sp-risk-detections` | `reports/sp-risk-detections.yaml` | same optional join as risk-detections. Golden identical. |
| `users-without-manager` | `community-reports/users-without-manager.yaml` | send rule count_changed → new_items (keyed by rowKey id). |
| `ca-baseline-and-named-location-guardrail` | `automations/ca-baseline-and-named-location-guardrail.yaml` | PARTIALLY FIXED — sync reason now discloses isTrusted transition (curTrusted -> wantTrusted) alongside ranges (golden reviewed). Count split (policies vs locations) BLOCKED: summary contract exposes only count/evaluated, no per-kind counts. Next check: extend summary counts contract in automation engine, then split text. |
| `disabled-user-cleanup` | `automations/disabled-user-cleanup.yaml` | lastActivity no longer falls back to createdDateTime; accounts with no recorded sign-in are left alone; none-text scoped to recorded inactivity. Residual preserved: optional PIM-coverage read (mandatory would break no-PIM tenants; standing privileged read stays mandatory). |
| `dormant-user-license-reclaim` | `automations/dormant-user-license-reclaim.yaml` | lastIso no longer falls back to createdDateTime; none-text scoped to recorded inactivity. |
| `expired-app-secret-hygiene` | `automations/expired-app-secret-hygiene.yaml` | owners($select=id,accountEnabled); activeOwners requires accountEnabled=true; orphan action now requires no known-active AND no unknown-state owners; reason reworded. Golden reviewed: genuinely ownerless fixtures still planned. Unowned apps without a fallback and apps with unverifiable owner state now show separate report-only findings alongside distinct expired-secret and owner-assignment counts. Existing write plans are unchanged for the compared fixtures. |
| `high-risk-user-containment` | `automations/high-risk-user-containment.yaml` | summary no longer claims auto-containment for the mixed count (privileged/synced users are manual-report actions in the same plan). |
| `inactive-user-disable` | `automations/inactive-user-disable.yaml` | createdDateTime removed from lastActivity latest[]; none-text no longer claims all accounts signed in. Golden proof: fixture never-old@contoso.example (created 200d ago, never signed in) is no longer planned for disable; count 3→2. |
| `leaver-offboarding` | `automations/leaver-offboarding.yaml` | none now reads "none past a recorded leave date". Coverage bucket for missing employeeLeaveDateTime + partial-action follow-up BLOCKED: no per-bucket counts/findings lane in automation contract today. |
| `ownerless-m365-group-remediation` | `automations/ownerless-m365-group-remediation.yaml` | activeOwners requires accountEnabled=true (unknown-state owners no longer count as active); remediation additionally requires zero unknown-state owners; none-text no longer claims all groups have an active owner. Golden plans unchanged (fixtures fully known). Verified ownerless groups without an eligible nominee and groups with unverifiable owner state now produce separate report-only findings with a next step. Existing eligible assignments are unchanged. A clean fixture still reports verified ownership. |
| `privileged-role-drift-guard` | `automations/privileged-role-drift-guard.yaml` | BLOCKED — distinct-principal counting + optional PIM read are engine/collect-contract changes; needs fake-Graph fixtures for assignment-vs-principal semantics before touching. Unapproved standing Global Admin assignments held by the existing lockout guard appear as report-only findings, not an “all approved” result; records the approved-assignment count and reports held versus planned changes separately. Distinct eligible principal counting and PIM read coverage remain unchanged. |

## Limits and unresolved work

- **Hard deletion:** local tests confirm compatibility, not absence of saved jobs, dashboards, backup references or external consumers. Hard deletion still requires a live dependency inventory. Existing jobs are not silently migrated to the consolidated reports.
- **Enforcement:** this was a fixture-tested catalog improvement, not validation of live Graph permissions, production behavior, or rollout readiness. Protected-account architecture and write-authority changes were not part of this work.
- **Dev reconciliation:** `teams-user-activity` remained on dev. Three historical hidden detail IDs (`audit-log-summary-events`, `sign-in-anomalies-events`, `sp-sign-ins-events`) did not exist on this dev baseline; this branch did not remove them. `phone-mfa-reliance` and `dormant-licensed-users` retained their dev implementations.

### Automation gaps still tracked

- `break-glass-ca-exclusion-guardrail` — BLOCKED (design) — audit defect: any included role treated as broader targeting; rollback replays saved users condition without current-policy comparison (engine.ts). Touches protected CA semantics; cannot be safely fixed as YAML-only change. Next check: design review of CA role-targeting semantics + rollback replay comparison, with fake-Graph CA fixtures; needs specialist (Gabriel) review before Enforce paths change.
- `ca-baseline-and-named-location-guardrail` — PARTIALLY FIXED — sync reason now discloses isTrusted transition (curTrusted -> wantTrusted) alongside ranges (golden reviewed). Count split (policies vs locations) BLOCKED: summary contract exposes only count/evaluated, no per-kind counts. Next check: extend summary counts contract in automation engine, then split text.
- `disabled-user-cleanup` — FIXED — lastActivity no longer falls back to createdDateTime; accounts with no recorded sign-in are left alone; none-text scoped to recorded inactivity. Residual preserved: optional PIM-coverage read (mandatory would break no-PIM tenants; standing privileged read stays mandatory).
- `disabled-user-license-group-reclaim` — PRESERVED (safe direction) — users whose licenseAssignmentStates are unread produce no reclaim action; protected-SKU-group warning already in param text. Full unknown-bucket display + legal-hold semantics BLOCKED pending live semantics verification (no live Graph allowed here).
- `external-mailbox-forwarding-remediation` — PRESERVED — none-text already scopes to "licensed mailbox(es)"; unlicensed coverage count would need a second read (cost/scope decision for operator, not a correctness lie today).
- `joiner-mover-group-sync` — PRESERVED — summary already reports per-group counts (counts.groupIds); add-only "in sync" wording is accurate for configured adds. No false-clean found on dev.
- `leaver-offboarding` — FIXED (text) — none now reads "none past a recorded leave date". Coverage bucket for missing employeeLeaveDateTime + partial-action follow-up BLOCKED: no per-bucket counts/findings lane in automation contract today.
- `privileged-role-drift-guard` — Unapproved standing Global Admin assignments held by the existing lockout guard appear as report-only findings, not an “all approved” result; records the approved-assignment count and reports held versus planned changes separately. Distinct eligible principal counting and PIM read coverage remain unchanged. The implementation ledger also tracked: BLOCKED — distinct-principal counting + optional PIM read are engine/collect-contract changes; needs fake-Graph fixtures for assignment-vs-principal semantics before touching.
- `risky-oauth-consent-revocation` — BLOCKED — onError skip indistinguishable from success needs collect-contract error surfacing; flipping to fail could break runs on benign per-app errors. Next check: contract review with error-kind fixtures.
- `risky-workload-identity-containment` — BLOCKED — dev proxies third-party check via hardcoded Microsoft tenant GUIDs (f8cdef31…, 72f988bf…) instead of comparing appOwnerOrganizationId to the current tenant. Correct fix needs an /organization collect + cross-field compare verified against fake Graph; not merged unverified.
- `stale-b2b-guest-cleanup` — BLOCKED — partner domain derives from mail; broad inactivity action should require externalUserState=Accepted. Needs careful derive restructure (pending vs accepted lanes) with fixtures; not rushed.
- `stale-device-hygiene` — BLOCKED — Intune managedDevices collect read is optional:true; failure yields empty list with no cross-service incomplete gate in automation collect contract. Next check: engine support for failing the plan when a named optional read errored.
- `tenant-authorization-policy-guardrail` — BLOCKED (design) — field-minimal updates/replan semantics risk overwriting rollback snapshots (engine write shape). Do not touch without dedicated design + review.
- `unsupported-os-lifecycle` — BLOCKED — evaluated excludes missing-version/platform rows before counting; honest per-skip reasons need a findings lane. None-text ("correctly classified" among evaluated) is accurate as scoped.

## Commits and verification

| Commit | Change |
|---|---|
| `40d0a64` | docs(catalog): preserve the pre-change audit reference |
| `7b47359` | feat(catalog): retire active-users-counts from new jobs, keep saved jobs working |
| `f4929f5` | feat(catalog): fold dlp-alerts into security-alerts-digest (phase 2a) |
| `bb63847` | feat(catalog): consolidate groups+sites behind one typed report (phase 2b) |
| `920c8c6` | fix(catalog): phase 3 report honesty — optional join context, unknown buckets, severity order |
| `b84c126` | fix(automations): phase 3 evidence honesty — no creation-date fallback, verified owners only |
| `fa18852` | fix(automations): surface blocked privilege and ownership findings |
| `1457453` | test(automations): verify findings do not count as applied writes |

Baseline test comparison: **1,165 passed, 0 failed** on dev before catalog changes. Fixture tests do not stand in for tenant verification.
