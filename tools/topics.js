import catalog from './catalog.json' with {type:'json'};

import guides from './report-guides.json' with {type:'json'};
const explanations = new Map(Object.entries(guides));

const curated = [
  {
    id:'inactive-guest-users', kind:'reports', title:'Inactive guest users in Microsoft Entra ID',
    summary:'Find guests with no recent sign-in and understand how Argus handles missing dates before you review external access.',
    rule:'Argus checks the last successful sign-in to this tenant. Guests with no recorded date appear separately from those inactive for at least 90 days.',
    result:'Check the invitation state first. Cancel unwanted pending invitations. Ask the sponsor before disabling an accepted guest. Missing history alone is not a reason to remove access.',
    setup:'Run weekly. Ask the sponsor to confirm access before treating a missing sign-in as a reason to block a guest.', related:'stale-b2b-guest-cleanup',
  },
  {
    id:'license-utilization', kind:'reports', title:'Microsoft 365 license utilization by SKU',
    summary:'Compare enabled and consumed Microsoft 365 seats by SKU. Find overallocated plans and unused capacity before renewal.',
    rule:'Argus compares consumed seats with enabled seats for each SKU. Only enabled user plans can offer usable spare seats.',
    result:'Check the entitlement and assignments for each overage. Spare seats on a different plan do not cover it. Missing headroom is not the same as zero seats.',
    setup:'Run weekly. Review each plan separately before renewal. The report identifies capacity, not the people who should lose a license.', related:'inactive-guest-users',
  },
  {
    id:'device-compliance', kind:'reports', title:'Intune device compliance report',
    summary:'See which managed devices Intune marks noncompliant, with operating system versions and a breakdown of the managed fleet.',
    rule:'Only the state “noncompliant” contributes to the finding count. A device with an unknown state does not count as compliant or noncompliant.',
    result:'The list also includes devices in grace, conflict or error. Check the signals and suggested fix, then open Device compliance in Intune for the failing setting.',
    setup:'Run daily. Investigate the policy behind each failure in Intune. A compliance failure alone does not tell you when a device last synced.', related:'stale-device-hygiene',
  },
  {
    id:'app-secrets-expiry', kind:'reports', title:'Entra app secret and certificate expiry report',
    summary:'Find expired credentials and upcoming expiry dates on Microsoft Entra app registrations using the 30, 60 and 90 day windows.',
    rule:'Argus reads password and key credentials from app registrations. It also flags missing expiry dates and apps without an active owner.',
    result:'The upcoming windows overlap. Expired credentials are counted separately. Check the owner before rotating a credential. An unreadable owner is not necessarily missing.',
    setup:'Run weekly. Check the application and credential names with the owner before scheduling a rotation. The report does not rotate credentials.', related:'license-utilization',
  },
  {
    id:'stale-b2b-guest-cleanup', kind:'automations', title:'Review stale Entra B2B guests and invitations',
    summary:'Audit unredeemed B2B invitations and inactive guest accounts before deciding whether to block sign-in or soft-delete a guest.',
    rule:'The defaults are 30 days for a pending invitation and 90 days for inactivity. Unknown activity is listed for review, not changed.',
    result:'Blocking sign-in is the default. Only already disabled guests that pass the extra waiting period qualify for soft deletion. Review partner exclusions first.',
    setup:'Start with a weekly audit. Confirm partner exceptions and review the proposed action with each guest sponsor before enforcement.', related:'inactive-guest-users',
  },
  {
    id:'stale-device-hygiene', kind:'automations', title:'Audit stale Intune and Entra devices',
    summary:'Separate Intune retirement candidates from inactive Microsoft Entra device records. Review the two inactivity thresholds before enforcement.',
    rule:'Intune retirement is off by default. To enable it, choose at least 30 days without a sync. The Entra stage defaults to 180 days of inactivity. Zero skips a stage.',
    result:'Enforcement can retire Intune devices. Entra records are findings only, not deletions. The Entra stage excludes Autopilot and on-premises-synced devices.',
    setup:'Start with a weekly audit. Review device name exclusions and check the last sync with the device owner before approving retirement.', related:'device-compliance',
  },
];

export const topics = [...catalog.reports,...catalog.automations].map(item=>{
  const kind = item.path.startsWith('automations/') ? 'automations' : 'reports';
  const extra = curated.find(t=>t.id===item.id && t.kind===kind);
  const explanation = explanations.get(item.id);
  if (kind==='reports' && !('guide' in item) && !explanation) throw Error(`Write a report guide for ${item.id}`);
  return {item,kind,explanation,id:item.id,title:extra?.title || item.title,summary:extra?.summary || item.summary,
    path:`/catalog/${kind}/${item.id}`,extra};
});
