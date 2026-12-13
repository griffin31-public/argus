import catalog from './catalog.json' with { type: 'json' };
import {esc, icon} from './shell.js';

import {topics} from './topics.js';
const reports = catalog.reports.map(item=>({...item}));
const automations = catalog.automations.map(item=>({...item}));
// Keep the preview aligned with the reviewed plugin contracts in b7875db, not the newer YAML snapshot.
const reviewedScopes = new Map([
  ['license-utilization',['Organization.Read.All']],
  ['stale-b2b-guest-cleanup',['User.ReadWrite.All','AuditLog.Read.All']],
  ['stale-device-hygiene',['DeviceManagementManagedDevices.ReadWrite.All','DeviceManagementManagedDevices.PrivilegedOperations.All','Device.Read.All']],
]);
export const entriesById = new Map([...reports,...automations].map(item=>[item.id,item]));
for (const topic of topics) {
  const item = entriesById.get(topic.id);
  if (!item) throw Error(`Unknown topic ${topic.id}`);
  item.summary = topic.summary;
  item.permissions = reviewedScopes.get(item.id) ?? item.permissions;
}
const readScopes = [...new Set(reports.flatMap(r=>r.permissions || []))].sort();
/** @param {{path: string}} item */
const community = item => item.path.startsWith('community-reports/');
const builtins = reports.filter(item => !community(item));
const extras = reports.filter(community);
export const allScopes = [...new Set(automations.flatMap(a => a.permissions))].sort();
/** @param {string[]} scopes */
export const chips = scopes => `<ul class="scopes">${scopes.map(scope => `<li><code>${esc(scope)}</code></li>`).join('')}</ul>`;
/**
 * @param {{id: string, title: string, summary: string, service?: string, category?: string, path?: string, riskLevel?: string, permissions?: string[], prerequisites?: string[], license?: string}} item
 * @param {'action'|'report'} kind
 * @param {string} label
 */
function entry(item, kind, label) {
  const guide = topics.find(t=>t.id===item.id);
  const needs = item.prerequisites?.join(' · ') || item.license;
  // The closed row shows one sentence; the full summary and permissions appear when opened.
  const line = item.summary.split(/(?<=[a-z0-9)]\.)\s/)[0];
  const rest = item.summary.slice(line.length).trim();
  const risk = item.riskLevel ? ` · ${esc(item.riskLevel)} risk` : '';
  const metadata = [item.service, item.category].filter(Boolean).map(esc).join(' · ');
  return `<details class="item" id="item-${item.id}" data-kind="${kind}">
      <summary>${icon(kind)}<span class="item-name">${esc(item.title)}<small class="line">${esc(line)}</small></span><small>${label}</small></summary>
      <div class="item-info">
        ${metadata ? `<p class="meta">${metadata}${risk}</p>` : ''}
        ${rest ? `<p>${esc(rest)}</p>` : ''}
        ${needs ? `<p><strong>Requires:</strong> ${esc(needs)}</p>` : ''}
        ${item.permissions ? chips(item.permissions) : ''}
        <a href="${kind==='report' ? '/reporting#starter' : '/automations#audit'}">${kind==='report' ? 'Schedule a report' : 'Review a policy'} ${icon('arrow')}</a>
        ${guide ? `<p><a href="${guide.path}">${esc(guide.title)} ${icon('arrow')}</a></p>` : ''}
        <a class="item-link" href="#item-${item.id}" aria-label="Direct link to ${esc(item.title)}">Direct link</a>
      </div>
    </details>`;
}
const filters = [['all','All'], ['report','Reports'], ['action','Automations']];
const entries = [
  ...builtins.map(r => entry(r,'report','Built-in report')),
  ...extras.map(r => entry(r,'report','Community report')),
  ...automations.map(a => entry(a,'action','Automation')),
];

export const readPermissions = readScopes;
export const inventory = `<main id="main">
  <section class="page-head"><div class="wrap">
    <p class="eyebrow">Reference</p><h1>Reports &amp; automations</h1>
    <p class="lede">${builtins.length} built-in reports, ${extras.length} community reports and ${automations.length} automations. Open an entry for licence requirements and Graph permissions.</p>
  </div></section>
  <section class="section catalog-list" id="reports" aria-label="Catalog entries"><div class="wrap" id="automations">
      <div class="catalog-controls js-only">
        <div class="filters" role="group" aria-label="Catalog type">${filters.map(([k,v])=>`<button class="filter" type="button" data-type="${k}" aria-pressed="${k==='all'}">${v}</button>`).join('')}</div>
        <label class="search">${icon('search')}<span class="sr-only">Search catalog</span><input type="search" id="query" placeholder="Search catalog" autocomplete="off"></label>
      </div>
      <div class="results js-only"><span id="result-count" role="status"></span><button type="button" id="reset" hidden>Clear filters</button></div>
      <div class="items" id="items">${entries.join('\n    ')}</div>
      <div class="catalog-foot"><button id="more" class="btn js-only" type="button" aria-controls="items">Show more</button><a href="/security#permissions">Understand permissions</a></div>
    </div>
  </section>
  <div class="wrap archive-note"><details><summary>Can’t find a report you used before?</summary><p>Existing jobs keep their old definitions. For new jobs, use Security Alerts Digest for DLP and the combined Microsoft 365 Groups and SharePoint Sites Activity report. Active Users Counts is no longer offered for new jobs.</p></details></div>
</main>`;
