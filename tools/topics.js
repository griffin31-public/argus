// Reviewed against local dev b7875db. Entries without implementation notes stay in the catalog only.
// Reports: src/plugins/reports/<id>/plugin.ts; policies: src/services/automations/catalog/{identity-security,licensing-governance-devices}.ts.
export const topics = [
  {
    id:'inactive-guest-users', kind:'reports', title:'Inactive guest users in Microsoft Entra ID',
    summary:'Find guests with no recent sign-in and understand how Argus handles missing dates before you review external access.',
    rule:'Argus checks the last recorded sign-in. If it is missing, the report uses the account creation date. A guest appears after more than 90 days, or if neither date is available.',
    result:'The inactive count covers all matching guests. The table shows up to 50 accounts. A “never” label means no last sign-in was returned, not proof that the guest no longer needs access.',
    setup:'Run weekly. Ask the sponsor to confirm access before treating a missing sign-in as a reason to block a guest.', related:'stale-b2b-guest-cleanup',
  },
  {
    id:'license-utilization', kind:'reports', title:'Microsoft 365 license utilization by SKU',
    summary:'Compare enabled and consumed Microsoft 365 seats by SKU. Find overallocated plans and unused capacity before renewal.',
    rule:'Argus subtracts consumed seats from enabled seats for each SKU. It flags a shortage, or at least five unused seats that represent 25% or more of the enabled seats. SKUs marked FREE are excluded from alerts.',
    result:'A plan with 20 enabled seats and 15 consumed meets both unused-seat thresholds. A plan with 40 enabled and 35 consumed does not. The report puts plans needing attention first, with up to 50 rows.',
    setup:'Run weekly. Review each plan separately before renewal. The report identifies capacity, not the people who should lose a license.', related:'inactive-guest-users',
  },
  {
    id:'device-compliance', kind:'reports', title:'Intune device compliance report',
    summary:'See which managed devices Intune marks noncompliant, with operating system versions and a breakdown of the managed fleet.',
    rule:'Only the state “noncompliant” contributes to the finding count. A device with an unknown state does not count as compliant or noncompliant.',
    result:'The operating system breakdown covers all returned devices. The detail table lists up to 50 noncompliant devices by name, operating system, version and state.',
    setup:'Run daily. Investigate the policy behind each failure in Intune. A compliance failure alone does not tell you when a device last synced.', related:'stale-device-hygiene',
  },
  {
    id:'app-secrets-expiry', kind:'reports', title:'Entra app secret and certificate expiry report',
    summary:'Find expired credentials and upcoming expiry dates on Microsoft Entra app registrations using the 30, 60 and 90 day windows.',
    rule:'Argus reads password and key credentials from app registrations. It skips credentials without an end date and rounds the remaining time to the nearest day.',
    result:'The windows overlap. A secret with 15 days remaining appears in all three counts. Negative values indicate expired credentials, which also count toward each window. The first 50 rows show the most overdue credentials first.',
    setup:'Run weekly. Check the application and credential names with the owner before scheduling a rotation. The report does not rotate credentials.', related:'license-utilization',
  },
  {
    id:'stale-b2b-guest-cleanup', kind:'automations', title:'Review stale Entra B2B guests and invitations',
    summary:'Audit unredeemed B2B invitations and inactive guest accounts before deciding whether to block sign-in or soft-delete a guest.',
    rule:'The default thresholds are 30 days for a pending invitation and 90 days for inactivity. The policy considers interactive sign-in, non-interactive sign-in and account creation. Its results can differ from the guest report.',
    result:'Blocking sign-in is the default remediation. Soft deletion is a separate choice. Review partner domain exclusions and the proposed account list before allowing changes.',
    setup:'Start with a weekly audit. Confirm partner exceptions and review the proposed action with each guest sponsor before enforcement.', related:'inactive-guest-users',
  },
  {
    id:'stale-device-hygiene', kind:'automations', title:'Audit stale Intune and Entra devices',
    summary:'Separate Intune retirement candidates from inactive Microsoft Entra device records. Review the two inactivity thresholds before enforcement.',
    rule:'The Intune stage defaults to 90 days without a sync. The cloud Entra stage defaults to 180 days of inactivity. Set either threshold to zero to skip that stage.',
    result:'Enforcement can retire Intune devices. Entra records are findings only, not deletions. The Entra stage excludes Autopilot and on-premises-synced devices.',
    setup:'Start with a weekly audit. Review device name exclusions and check the last sync with the device owner before approving retirement.', related:'device-compliance',
  },
].map(t=>({...t, path:`/catalog/${t.kind}/${t.id}`}));
