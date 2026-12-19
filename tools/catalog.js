import catalog from './catalog.json' with { type: 'json' };
import {esc, icon} from './shell.js';

import {topics} from './topics.js';
const {reports,automations} = catalog;
const readScopes = [...new Set(reports.flatMap(r=>r.permissions || []))].sort();
/** @param {{path: string}} item */
const community = item => item.path.startsWith('community-reports/');
const builtins = reports.filter(item => !community(item));
const extras = reports.filter(community);
export const allScopes = [...new Set(automations.flatMap(a => a.permissions))].sort();
/** @param {string[]} scopes */
export const chips = scopes => `<ul class="scopes">${scopes.map(scope => `<li><code>${esc(scope)}</code></li>`).join('')}</ul>`;
/**
 * @param {{id: string, title: string, summary: string, author?: string, service?: string, category?: string, path?: string, riskLevel?: string, permissions?: string[], prerequisites?: string[], license?: string}} item
 * @param {'action'|'report'} kind
 * @param {string} label
 */
function entry(item, kind, label) {
  const guide = topics.find(t=>t.id===item.id);
  if (!guide) throw Error(item.id);
  const needs = item.prerequisites?.join(' · ') || item.license;
  const question = guide.explanation?.question;
  const tag = item.author ? 'community' : kind==='action' ? 'automation' : item.category;
  const glyph = kind==='action' ? 'action' : item.author ? 'mail' : tag==='security' ? 'lock' : tag==='identity' ? 'link' : 'report';
  const category = item.category?.replaceAll('-',' ');
  return `<details class="item" id="item-${item.id}" data-kind="${kind}" data-topic="${esc(tag)}" data-search="${esc(guide.explanation?.why || '')} ${/licens/i.test(item.summary)?'licence licences':''}"${item.author ? ' data-community="true"' : ''}>
      <summary>
        <a class="row-title" href="${guide.path}">
          <span class="stamp">${icon(glyph)} ${item.author ? `${label} · ${esc(item.author)}` : `${label} · ${esc(category?.replace(/^./,c=>c.toUpperCase()))}`}</span>
          <strong>${esc(question || item.title)}</strong>
          <small class="line">${esc(question ? item.title : item.author ? item.summary : item.service)}</small>
          <span class="read-guide">${kind==='report'?'Read report guide':'Review automation'} ${icon('arrow')}</span>
        </a>
        <span class="peek">Permissions &amp; setup</span>
      </summary>
      <div class="item-info">
        <p>${esc(item.service)} · ${esc(category)}${item.riskLevel?` · ${esc(item.riskLevel)} risk`:''}</p>
        <p>${esc(item.summary)}</p>
        ${needs ? `<p><strong>Requires:</strong> ${esc(needs)}</p>` : ''}
        ${item.permissions ? chips(item.permissions) : ''}
        <a href="${kind==='report' ? '/reporting#starter' : '/automations#audit'}">${kind==='report' ? 'Schedule a report' : 'Review a policy'} ${icon('arrow')}</a>

        <a class="item-link" href="#item-${item.id}" aria-label="Direct link to ${esc(item.title)}">Link to this entry</a>
      </div>
    </details>`;
}
const filters = [['all','All'], ['report','Reports'], ['action','Automations'], ['community','Community']];
// Start with everyday decisions, then keep the remainder in source order.
const first = ['mfa-registration','app-secrets-expiry','inactive-guest-users','license-utilization','device-compliance','risky-users'];
const ordered = [...first.map(id=>builtins.find(r=>r.id===id)).filter(r=>r!==undefined), ...builtins.filter(r=>!first.includes(r.id))];
const entries = [
  ...ordered.map(r => entry(r,'report','Built-in report')),
  ...extras.map(r => entry(r,'report','Community report')),
  ...automations.map(a => entry(a,'action','Automation')),
];

export const readPermissions = readScopes;
export const inventory = `<main id="main" class="directory">
  <section class="page-head"><div class="wrap">
    <svg class="signal" viewBox="0 0 560 180" fill="none" aria-hidden="true">
      ${Array.from({length:18},(_,i)=>`<path d="M0 ${165-i*3} C190 ${202-i*6} 230 ${-40+i*9} 365 ${78+i*4} S530 ${106-i*5} 580 ${10+i*2}" stroke="currentColor"/>`).join('')}
      <g stroke="currentColor"><circle cx="403" cy="74" r="60"/><circle cx="403" cy="74" r="49"/><circle cx="403" cy="74" r="38"/></g>
      <circle cx="403" cy="74" r="9" fill="currentColor"/>
    </svg>
    <p class="eyebrow">Microsoft 365 · Catalog</p><h1>What needs attention?</h1>
    <p class="lede">${builtins.length} built-in reports · ${extras.length} community · ${automations.length} automations</p>

  </div></section>
  <section class="section catalog-list" id="reports" aria-label="Catalog entries"><div class="wrap" id="automations">
      <div class="catalog-controls js-only">
        <div class="filters" role="group" aria-label="Catalog type">${filters.map(([k,v])=>`<button class="filter" type="button" data-type="${k}" aria-pressed="${k==='all'}">${v}</button>`).join('')}</div>
        <label class="search">${icon('search')}<span class="sr-only">Search catalog</span><input type="search" id="query" placeholder="Search MFA, guests, storage…" autocomplete="off"></label>
        <div class="suggestions" role="group" aria-label="Quick searches"><span>Try</span>${['MFA','Guests','Storage','Sign-in'].map(term=>`<button type="button" data-term="${term}">${term}</button>`).join('')}</div>
      </div>
      <div class="results js-only"><span id="result-count" role="status"></span><button type="button" id="reset" hidden>Clear filters</button></div>
      <div class="items" id="items">${entries.join('\n    ')}</div>
      <a class="text-link" href="/reporting#community">Write your own community report ${icon('arrow')}</a>
      <div class="catalog-foot"><button id="more" class="btn js-only" type="button" aria-controls="items">Show more</button><a href="/security#permissions">Understand permissions</a></div>
    </div>
  </section>
  <div class="wrap archive-note"><details><summary>Why is a report missing?</summary><p>Argus explains removed reports in the job panel. You can review past runs, but you can’t restart a removed report. Choose a current report and create a new job.</p></details></div>
</main>`;
