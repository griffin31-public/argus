import catalog from './catalog.json' with { type: 'json' };
import {esc, icon} from './shell.js';

const {reports, automations, readScopes} = catalog;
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
  const needs = item.prerequisites?.join(' · ') || item.license;
  const risk = item.riskLevel ? ` · ${esc(item.riskLevel)} risk` : '';
  const metadata = [item.service, item.category].filter(Boolean).map(esc).join(' · ');
  return `<details class="item" id="item-${item.id}" data-kind="${kind}">
      <summary>${icon(kind)}<span>${esc(item.title)}</span><small>${label}</small></summary>
      <div class="item-info">
        ${metadata ? `<p class="meta">${metadata}${risk}</p>` : ''}
        <p>${esc(item.summary)}</p>
        ${needs ? `<p><strong>Requires:</strong> ${esc(needs)}</p>` : ''}
        ${item.permissions ? chips(item.permissions) : ''}
        <a href="${kind==='report' ? '/reporting#schedule' : '/automations#audit'}">${kind==='report' ? 'Schedule a report' : 'Review a policy'} ${icon('arrow')}</a>
      </div>
    </details>`;
}
const examples = [
  ['app-secrets-expiry', 'Which app secrets expire soon?', 'Check certificate and secret expiry before a service breaks.', 'Review the 30, 60 and 90-day windows with the application owner. Credentials with no expiry date appear separately.'],
  ['phone-mfa-reliance', 'Who still relies on SMS for MFA?', 'Separate phone registration from actual use.', 'Review admins who still use SMS or voice, people with no alternative, and people who only used their phone. Check undated methods before acting.'],
  ['inactive-guest-users', 'Which guests have gone quiet?', 'Review guests with no recent successful sign-in.', 'The report flags sign-ins from 90 or more days ago. Missing activity is unknown, not proof of inactivity. Ask the sponsor before removing access.'],
];
export const examplesHtml = examples.map(([id, question, answer, body],i) => {
  const report = builtins.find(row => row.id === id);
  if (!report) throw Error(`Missing featured report: ${id}`);
  return `<details name="example" class="example"${i === 0 ? ' open' : ''}>
        <summary><span class="meta">0${i+1}</span>${question}</summary>
        <div class="answer"><h3>${answer}</h3><p>${body}</p>
        <a class="text-link" href="/catalog#item-${id}">${esc(report.title)} ${icon('arrow')}</a></div>
      </details>`;
}).join('\n');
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
    <p class="lede">${builtins.length} built-in reports, ${extras.length} community reports and ${automations.length} automations. Open an entry to check its purpose, licence requirements and Graph permissions.</p>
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
