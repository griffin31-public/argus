import catalog from './catalog.json' with { type: 'json' };
import {doc, esc, icon, repo} from './shell.js';

const {reports, automations, templates, readScopes} = catalog;
/** @param {{path: string}} item */
const community = item => item.path.startsWith('community-reports/');
const builtins = reports.filter(item => !community(item));
const extras = reports.filter(community);
const allScopes = [...new Set(automations.flatMap(a => a.permissions))].sort();
/** @param {string[]} scopes */
const chips = scopes => `<ul class="scopes">${scopes.map(scope => `<li><code>${esc(scope)}</code></li>`).join('')}</ul>`;
/** @param {string} name @param {string} label */
const guide = (name, label) => `<a href="${doc('docs/04-Guides/' + name + '.md')}">${label}</a>`;
/**
 * @param {{id: string, title: string, summary: string, service?: string, category?: string, path?: string, riskLevel?: string, permissions?: string[], prerequisites?: string[], license?: string}} item
 * @param {'ai'|'action'|'report'} kind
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
        <a href="${doc(item.path || 'src/services/agents/templates.ts')}">View definition on GitHub ${icon('out')}</a>
      </div>
    </details>`;
}
const examples = [
  ['app-secrets-expiry', 'Which app secrets expire soon?', 'Check certificate and secret expiry before a service breaks.', 'Review the 30, 60 and 90-day windows with the application owner. Credentials with no expiry date appear separately.'],
  ['phone-mfa-reliance', 'Who still relies on SMS for MFA?', 'Separate phone registration from actual use.', 'Review admins who still use SMS or voice, people with no alternative, and people who only used their phone. Check undated methods before acting.'],
  ['inactive-guest-users', 'Which guests have gone quiet?', 'Review guests with no recent successful sign-in.', 'The report flags sign-ins from 90 or more days ago. Missing activity is unknown, not proof of inactivity. Ask the sponsor before removing access.'],
];
const examplesHtml = examples.map(([id, question, answer, body],i) => {
  const report = builtins.find(row => row.id === id);
  if (!report) throw Error(`Missing featured report: ${id}`);
  return `<details name="example" class="example"${i === 0 ? ' open' : ''}>
        <summary><span class="meta">0${i+1}</span>${question}</summary>
        <div class="answer"><h3>${answer}</h3><p>${body}</p>
        <a class="text-link" href="#item-${id}">${esc(report.title)} ${icon('down')}</a></div>
      </details>`;
}).join('\n');
const filters = [['all','All'], ['report','Reports'], ['action','Automations'], ['ai','Investigations']];
const entries = [
  ...builtins.map(r => entry(r,'report','Built-in report')),
  ...extras.map(r => entry(r,'report','Community report')),
  ...automations.map(a => entry(a,'action','Automation')),
  ...templates.map(t => entry(t,'ai','AI investigation')),
];
const install = `git clone --branch dev ${repo}.git
cd argus
./install.sh`;
export const home = `<main id="main">
  <section class="hero" id="top">
    <div class="wrap hero-grid">
      <div class="intro">
        <p class="kicker">Self-hosted <span aria-hidden="true">/</span> Open source</p>
        <h1>Microsoft 365 reports <em>worth opening.</em></h1>
        <p class="lede">Argus checks your tenant on a schedule, emails your team when a rule matches and lets you preview changes before applying them.</p>
        <div class="cta"><a class="btn primary" href="#quick-start">Install Argus ${icon('arrow')}</a><a class="btn ghost" href="${repo}">View on GitHub ${icon('out')}</a></div>
        <a class="latest" href="/changelog#unreleased">What’s new in dev ${icon('arrow')}</a>
      </div>
      <img class="watch" src="/assets/watch.svg" width="600" height="480" alt="" fetchpriority="high">
    </div>
  </section>
  <section class="section" aria-labelledby="problem-h">
    <div class="wrap split">
      <div><p class="eyebrow">Report examples</p><h2 id="problem-h">What needs your attention?</h2><p class="lede">Start with a question your team asks every week. Choose a report once, then set its schedule and delivery rule.</p></div>
      <div class="examples">${examplesHtml}</div>
    </div>
  </section>
  <section class="section alt" id="reports" aria-labelledby="reports-h">
    <div class="wrap">
      <p class="eyebrow" id="features-h">Catalog / development branch</p>
      <h2 id="reports-h">Explore the catalog</h2>
      <p class="lede">${builtins.length} built-in reports including Manual Graph Query, ${extras.length} community reports, ${automations.length} automations and ${templates.length} investigation templates. Open an entry for requirements and permissions.</p>
      <div class="catalog-controls js-only">
        <div class="filters" role="group" aria-label="Catalog type">${filters.map(([k,v])=>`<button class="filter" type="button" data-type="${k}" aria-pressed="${k==='all'}">${v}</button>`).join('')}</div>
        <label class="search">${icon('search')}<span class="sr-only">Search catalog</span><input type="search" id="query" placeholder="Search catalog" autocomplete="off"></label>
      </div>
      <div class="results js-only"><span id="result-count" role="status"></span><button type="button" id="reset" hidden>Clear filters</button></div>
      <div class="items" id="items">${entries.join('\n    ')}</div>
      <div class="catalog-foot"><button id="more" class="btn js-only" type="button" aria-controls="items">Show more</button>${guide('write-a-report','Contribute a community report')}</div>
    </div>
  </section>
  <section class="section" id="how" aria-labelledby="how-h">
    <div class="wrap">
      <p class="eyebrow">How it works</p><h2 id="how-h">From Microsoft Graph to your inbox</h2>
      <ol class="flow">
        <li><h3>Schedule</h3><p>Choose a report in Catalog. Set a schedule, a recipient group and a rule in Jobs. Run it on demand or let the worker pick it up from the SQLite queue.</p></li>
        <li><h3>Compare</h3><p>Argus reads Graph and evaluates your rule: every run, a threshold, changed counts, an anomaly, new items or a metric delta.</p></li>
        <li><h3>Deliver</h3><p>Write a Markdown or HTML template and preview it on desktop or mobile. Maintenance windows mute email without stopping the check.</p></li>
        <li><h3>Review</h3><p>Search runs and admin events in Activity. Check delivery and bounces, compare results or export the filtered feed to CSV.</p></li>
      </ol>
      <div class="reading-links">${guide('email-templates','Email templates')}<a href="${doc('docs/01-Architecture/API.md')}">API tokens &amp; OpenAPI 3.1</a></div>
      <div class="duo">
        <article id="automations"><p class="eyebrow">${icon('action')} Automations</p><h3 id="auto-h">Review the plan before Enforce</h3><p>Audit shows proposed changes without writing to the tenant. An admin can confirm Enforce after review. Change limits and protected accounts constrain what can run.</p><p>Roll back reversible actions individually. Intune retirement is off by default and cannot be undone. Stale Entra device records are reported, not deleted.</p>${guide('automations','Automation guide')}</article>
        <article id="investigations"><p class="eyebrow">${icon('ai')} Optional AI investigations</p><h3>Investigate with read-only tools</h3><p>After accepting the experimental AI notice, connect a model and the AI Agents app. Run an investigation on a schedule or on demand. Inspect findings and the tool trace.</p><p>Approving a suggestion creates an Audit policy and starts a read-only run. It does not authorize changes.</p><a href="/disclaimer#ai">How providers handle data</a></article>
      </div>
    </div>
  </section>
  <section class="section alt" id="security" aria-labelledby="security-h">
    <div class="wrap split">
      <div><p class="eyebrow">${icon('lock')} Security</p><h2 id="security-h">Know what you grant</h2><p class="lede">Reporting, Automation and AI Agents use separate Entra applications. Connect only the capabilities you need.</p><a class="text-link" href="${doc('docs/01-Architecture/SECURITY.md')}">Read the security guide ${icon('out')}</a></div>
      <div class="disclosures" id="consent-h">
        <details><summary>Reporting and email</summary><p>${readScopes.length} read permissions for the bundled catalog, plus <code>Mail.Send</code> for delivery. Scope mail access to the sender mailbox. Managing Entra groups adds <code>Group.ReadWrite.All</code> only if enabled. Manual queries depend on the endpoint.</p>${chips(readScopes)}</details>
        <details><summary>Automation and tenant changes</summary><p>A new app defaults to all ${allScopes.length} catalog permissions. Upgrades default to active policies and do not revoke earlier grants. Review Tier-0 permissions such as <code>RoleManagement.ReadWrite.Directory</code> carefully.</p>${chips(allScopes)}</details>
        <details><summary>AI Agents and data sharing</summary><p>AI is off by default. Its Graph client is read-only. Selected data can go to the configured model provider. Choose a controlled endpoint if that data must remain on your infrastructure.</p><p>${guide('ai-investigations','Investigation setup')}</p></details>
        <details><summary>Storage, retention and backups</summary><p>SQLite holds history on your host. Vault credentials use AES-256-GCM. Daily and pre-migration snapshots go to <code>./backups</code>. You can enable encrypted off-site copies to S3-compatible storage or Azure Blob.</p><p>History defaults to 90 days with exceptions for protected records. Audit logs are kept for at least 365 days. ${guide('BACKUPS','Backup guide')}</p></details>
      </div>
    </div>
  </section>
  <section class="section" id="quick-start" aria-labelledby="qs-h">
    <div class="wrap">
      <p class="eyebrow">Quick start / dev</p><h2 id="qs-h">Install Argus from source</h2>
      <p class="lede" id="need-h">This walkthrough follows the development branch, not a tagged release. You’ll need Docker Compose v2, Git, OpenSSL and about 2 GB of free memory for the build.</p>
      <div class="install-grid">
        <div>
          <div class="terminal"><div class="code-head"><span>Terminal</span><button class="js-only" type="button" data-copy="qs1">${icon('copy')} <span>Copy commands</span></button></div>
          <pre id="qs1" tabindex="0" aria-label="Install commands"><code>${esc(install)}</code></pre></div>
          <p id="copy-live" role="status"></p>
          <p class="key-note">The installer builds on your host. Keep a separate backup of <code>secrets/argus_master_key</code>. You need it to recover credentials and encrypted backups.</p>
        </div>
        <ol class="setup">
          <li id="qs2"><strong>Sign in on the host</strong><p>Open <code>https://localhost:8100</code> after the health check. Expect a self-signed certificate. Sign in as <code>admin</code> with the printed password, then choose your own.</p></li>
          <li id="qs3"><strong>Connect Microsoft 365</strong><p>Follow the Dashboard checklist. A Microsoft 365 Global Administrator uses Device Code to create the first Reporting app. Later authorization uses a browser with PKCE.</p></li>
          <li><strong>Verify delivery</strong><p>Configure the sender mailbox and recipient group, send a test email, then enable your first reports.</p></li>
        </ol>
      </div>
      <div class="reading-links"><a href="${doc('INSTALL.md')}">Installation and upgrades</a>${guide('SETUP','First-run checklist')}</div>
    </div>
  </section>
  <section class="section alt" id="faq" aria-labelledby="faq-h">
    <div class="wrap split"><div><p class="eyebrow">FAQ</p><h2 id="faq-h">Questions admins ask</h2></div>
      <div class="disclosures">
        <details><summary>What does Argus cost?</summary><p>The software is MIT licensed. You provide the host and Microsoft licences required by each data source. Optional AI and storage providers may charge separately.</p></details>
        <details><summary>Can I add automations together?</summary><p>The four solution packs cover 18 automations: Zero-Trust &amp; Lockout Guardrails, Active Threat Containment, Lifecycle Hygiene &amp; FinOps Reclaim, and User &amp; Device Lifecycle. Ownerless M365 Group &amp; Team Custodian Assignment is available separately.</p></details>
        <details><summary>Do I need a separate worker?</summary><p>No. The default container runs the UI, API, scheduler and worker. A separate worker is an optional Compose profile. ${guide('ADVANCED','Advanced deployment')}</p></details>
        <details><summary>How do other admins sign in?</summary><p>Add an Admin or Viewer in Users &amp; roles and share their one-time password securely. Argus sign-in uses a username and password, separate from Microsoft authorization. An admin or the host operator can reset a password.</p></details>
        <details><summary>Why can’t I find an older report?</summary><p>Saved jobs can still use retired definitions. New jobs use Security Alerts Digest for DLP and one combined report for Microsoft 365 groups and SharePoint sites. Active Users per Service is no longer offered.</p></details>
        <details><summary>Can I integrate Argus with another tool?</summary><p>Use role-scoped API tokens for the documented <code>/api/v1</code> endpoints. The OpenAPI description is available at <code>/api/v1/openapi.json</code>.</p></details>
      </div>
    </div>
  </section>
  <section class="closing wrap" aria-labelledby="final-h"><h2 id="final-h">Start with one report.</h2><a class="btn primary" href="#quick-start">Install Argus ${icon('arrow')}</a></section>
</main>`;