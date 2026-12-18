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
  // The closed row shows one sentence; the full summary and permissions appear when opened.
  const line = item.summary.split(/(?<=[a-z0-9)]\.)\s/)[0];
  const rest = item.summary.slice(line.length).trim();
  const risk = item.riskLevel ? ` · ${esc(item.riskLevel)} risk` : '';
  const metadata = [item.service, item.category].filter(Boolean).map(esc).join(' · ');
  return `<details class="item" id="item-${item.id}" data-kind="${kind}"${item.author ? ' data-community="true"' : ''}>
      <summary>${icon(kind)}<span class="item-name">${item.author ? `<span class="byline"><span class="badge">Community report</span> ${esc(item.author)}</span>` : ''}<a class="row-title" href="${guide.path}">${esc(item.title)}</a><small class="line">${esc(line)}</small>${item.author ? '' : `<small class="row-type">${label} · ${metadata}${risk}</small>`}</span></summary>
      <div class="item-info">
        ${item.author ? `<p>${metadata}</p>` : ''}
        ${rest ? `<p>${esc(rest)}</p>` : ''}
        ${needs ? `<p><strong>Requires:</strong> ${esc(needs)}</p>` : ''}
        ${item.permissions ? chips(item.permissions) : ''}
        <a href="${kind==='report' ? '/reporting#starter' : '/automations#audit'}">${kind==='report' ? 'Schedule a report' : 'Review a policy'} ${icon('arrow')}</a>

        <a class="item-link" href="#item-${item.id}" aria-label="Direct link to ${esc(item.title)}">Link to this entry</a>
      </div>
    </details>`;
}
const filters = [['all','All'], ['report','Reports'], ['action','Automations'], ['community','Community']];
const entries = [
  ...builtins.map(r => entry(r,'report','Built-in report')),
  ...extras.map(r => entry(r,'report','Community report')),
  ...automations.map(a => entry(a,'action','Automation')),
];

export const readPermissions = readScopes;
export const inventory = `<main id="main" class="directory">
  <section class="page-head"><div class="wrap">
    <p class="eyebrow">Catalog</p><h1>Reports &amp; automations</h1>
    <p class="lede">${builtins.length} built-in reports, ${extras.length} community reports and ${automations.length} automations.</p>
    <a class="text-link" href="/reporting#community">Write your own community report ${icon('arrow')}</a>
  </div></section>
  <section class="section catalog-list" id="reports" aria-label="Catalog entries"><div class="wrap" id="automations">
      <div class="catalog-controls js-only">
        <div class="filters" role="group" aria-label="Catalog type">${filters.map(([k,v])=>`<button class="filter" type="button" data-type="${k}" aria-pressed="${k==='all'}">${v}</button>`).join('')}</div>
        <label class="search">${icon('search')}<span class="sr-only">Search catalog</span><input type="search" id="query" placeholder="Name, service or permission" autocomplete="off"></label>
      </div>
      <div class="results js-only"><span id="result-count" role="status"></span><button type="button" id="reset" hidden>Clear filters</button></div>
      <div class="items" id="items">${entries.join('\n    ')}</div>
      <div class="catalog-foot"><button id="more" class="btn js-only" type="button" aria-controls="items">Show more</button><a href="/security#permissions">Understand permissions</a></div>
    </div>
  </section>
  <div class="wrap archive-note"><details><summary>Why is a report missing?</summary><p>Argus explains removed reports in the job panel. You can review past runs, but you can’t restart a removed report. Choose a current report and create a new job.</p></details></div>
</main>`;
