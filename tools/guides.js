import {icon, esc} from './shell.js';
import {readPermissions, allScopes, chips, examplesHtml} from './catalog.js';

/** @param {string} title @param {string} anchor @param {string} content */
function topic(title,anchor,content) { return {title,anchor,content}; }
/** @param {string} label @param {string} snippet */
function snippet(label,snippet) {
  return `<div class="terminal"><div class="code-head"><span>${label}</span><button class="js-only" type="button" data-copy="qs1">${icon('copy')} Copy</button></div>
    <pre id="qs1" tabindex="0" aria-label="${label}"><code>${esc(snippet)}</code></pre></div><p id="copy-live" role="status"></p>`;
}
/** @typedef {{slug:string, name:string, heading:string, description:string, sections:ReturnType<typeof topic>[]}} Guide */
/** @type {Guide[]} */
export const guides = [
  {slug:'install', name:'Installation', heading:'From a clean host to your first report',
    description:'Build Argus on your server, connect Microsoft 365 and confirm the first email reaches your team.',
    sections:[
      topic('What you need','requirements',`<p>For Docker, have Git, OpenSSL, Docker Compose v2 and about 2 GB of free memory for the local build. You’ll also need a Microsoft 365 Global Administrator for the initial connection and a sender mailbox.</p>
        <p>Review <a href="/security#permissions">what the Reporting app requests</a> before granting consent. Reporting does not require the Automation app.</p>`),
      topic('Build on the host','quick-start',`<p>Run these commands on the host for a fresh install. They download the source and check for <code>container/Dockerfile</code> before starting the installer. If you’re upgrading an existing installation, <a href="/operations#backups">check your backups first</a>.</p>
        ${snippet('Terminal', 'git clone https://github.com/griffin31-public/argus.git &&\ncd argus &&\ntest -f container/Dockerfile &&\n./install.sh')}
        <p>The installer creates your settings file and data folders, builds the image, starts Argus and waits for a healthy response. If you already have the source, run <code>./install.sh</code> in that folder. If the Dockerfile check fails, the source you have uses a different install layout.</p>
        <aside><strong>Save the key, not just the database.</strong> Back up <code>secrets/argus_master_key</code> somewhere secure off the server. Without it, you can’t recover stored credentials or decrypt encrypted backup copies.</aside>`),
      topic('Sign in','qs2',`<p>Open <code>https://localhost:8100</code> on the host. The default certificate is self-signed. Sign in as <code>admin</code> with the password printed by the installer and choose a new password. This is an Argus account, not a Microsoft login.</p>
        <p>The default port is local to the host. On a remote server, use an SSH tunnel to the host’s loopback port rather than opening the admin console to the internet.</p>`),
      topic('Connect Microsoft 365','connect',`<ol id="qs3"><li>Choose <strong>Connect Microsoft 365</strong> on the Dashboard. Use the device code for the first Reporting app registration. Check the tenant and requested permissions before accepting.</li>
        <li>Select the sender mailbox and test the connection. Limit the app to the mailbox it needs in Exchange. If your organization blocks device sign-in, coordinate manual registration with your tenant administrator.</li>
        <li>Check the <strong>Argus - Report recipients</strong> group. Send a test email and confirm receipt before scheduling regular delivery.</li>
        <li>Pick starter reports. For a first check, try <strong>App Secrets &amp; Certificates Expiring</strong>. It runs weekly and emails when it finds an item.</li></ol>`),
      topic('Verify the first run','verify',`<p>Open <strong>Jobs</strong> to check the schedule and recipient group. Review the result in <strong>Activity</strong>. A completed run without email may be exactly right: check the delivery rule before troubleshooting mail.</p>
        <p>If Argus hasn’t started, check <code>docker compose ps</code>. On the host, <code>https://localhost:8100/api/health</code> reports <code>healthy</code> or <code>degraded</code>. Don’t share logs that contain the initial password.</p>`),
    ]},
  {slug:'reporting',name:'Reporting',heading:'Get the right email, not every email',
    description:'Choose a Microsoft 365 check, set a delivery rule and see why a message did or didn’t arrive.',
    sections:[
      topic('Pick a question','examples',`<div class="examples">${examplesHtml}</div><p>Need something else? <a href="/catalog">Browse the full list</a> for identity, security, infrastructure and custom Graph checks.</p>`),
      topic('Schedule a job','schedule',`<p>Open <strong>Catalog</strong>, choose a report and check its permissions and licence requirements. Create a job, set the schedule, select a recipient group and review the email template. Use <strong>Jobs</strong> to run it now, pause it or edit the schedule later.</p>
      <p>Prefer a starting point? The setup wizard offers Risky Users daily and three weekly checks: MFA Registration Coverage, App Secrets &amp; Certificates Expiring, and License Utilization. Select just the ones your team can act on.</p>`),
      topic('Choose when to send','rules',`<dl class="pairs">
        <dt>Every run</dt><dd>Use for a regular digest, such as a weekly licence review.</dd>
        <dt>Above a threshold</dt><dd>The count must exceed the limit. A limit of two means three triggers an email, but two does not. <a href="/#how">Try the example</a>.</dd>
        <dt>Count changed</dt><dd>Compare with the previous count. The first run qualifies because there’s no earlier count.</dd>
        <dt>New items</dt><dd>Watch for new rows since the previous run. A new risky user can matter even when the total stays the same.</dd>
        <dt>Anomaly</dt><dd>Check for an unusual result against the report’s baseline.</dd>
        <dt>Metric delta</dt><dd>Choose a metric, direction and minimum change. With no prior value, the first run records a baseline instead of sending a delta alert.</dd>
      </dl><p>Empty reports are suppressed by default, even with “Every run”. A manual run of a paused job is a preview, not a delivery. Maintenance windows mute email without stopping checks. Enabled webhooks can receive information about suppressed runs.</p>`),
      topic('Choose recipients','groups',`<p>Use <strong>Groups</strong> to keep identity alerts and routine operations reports in different inboxes. An Argus group can hold local addresses or use membership from a linked Entra group. Linking an existing group does not give Argus permission to edit its members.</p>
        <p>Send a test before expanding the audience. You can <a href="/templates">preview the message</a> first.</p>`),
      topic('Compare results','history',`<p>Open a run in <strong>Activity</strong> to inspect its result and delivery status. Compare two runs of the same job for added, changed or removed rows where row snapshots are available. A count change alone won’t tell you which user changed.</p>
      <aside><strong>Unknown is not inactive.</strong> A missing sign-in date is a reason to check the source, not a reason to remove an account.</aside>`),
    ]},
  {slug:'templates', name:'Email templates',heading:'Write an email people can act on',
    description:'Start with a sentence, add the finding and leave the long table for the people who need it.',
    sections:[
      topic('Start in Write','write',`<p>Open <strong>Templates → Write</strong> and choose the template. Use Markdown for headings, links and lists. <strong>Insert field</strong> adds a value from the report, such as its name, summary or details table.</p><p>Lead with the decision. For a credential expiry report, ask owners to review the dates and arrange rotation before the next deployment.</p>`),
      topic('Try a short template','sample',`<p>This example uses the same fields as the Markdown editor. Keep the opening block so Argus recognizes the format.</p>
        ${snippet('Markdown', '---\nformat: markdown\n---\n{{logo}}\n\n# {{reportName}}\n\n{{executiveSummary}}\n\n{{detailsTable}}')}
        <p>Fields are filled in after Markdown is converted to HTML, so values from your tenant aren’t parsed as Markdown. The generated email uses inline styles for mail client compatibility.</p>`),
      topic('Check the output','preview',`<p>Use <strong>Preview</strong> with sample data before reaching for live results. Compare desktop and phone views. Check that a long user name or table doesn’t bury the requested action.</p><p>The <strong>HTML</strong> tab shows generated markup. Choose <strong>Edit the HTML by hand</strong> only if you need direct control. You can return to Markdown later.</p>`),
      topic('Before sending','delivery',`<p>Review the <a href="/reporting#groups">recipient group</a> and send a test message. Check the subject, links and first few lines on a phone. If a change doesn’t work, use template version history to return to a previous version.</p>`),
    ]},
  {slug:'automations', name:'Automations',heading:'See the change before you make it',
    description:'Audit a proposed fix, protect the accounts that must stay untouched and review the result of each action.',
    sections:[
      topic('Start with a policy','audit',`<p>Connect the separate <a href="/security#automation">Microsoft 365 Automation app</a>. In <strong>Catalog → Automations</strong>, choose a policy and start in <strong>Audit</strong>. Audit reads the tenant and builds a plan without applying it.</p>
      <p>For example, External Mailbox Forwarding Rule Remediation identifies inbox rules that forward or redirect mail outside verified domains. It does not cover mailbox-level forwarding or transport rules. Look for unreadable mailboxes before treating a quiet result as an all-clear.</p>`),
      topic('Set the limits','limits',`<p>Under <strong>Settings → Protected accounts</strong>, identify emergency accounts and other protected users, groups or apps. Check the policy’s exclusions and maximum actions per run. Where protection applies, an unresolved protected entry stops planning.</p>
        <p>If a plan exceeds the action limit (25 by default), Argus stops before applying it. Find out why the plan grew rather than simply raising the limit.</p>`),
      topic('Enforce and verify','enforce',`<p>Review the targets with their owners. When you’re ready, confirm <strong>Enforce</strong>. Actions are applied sequentially. Check each before-and-after record in the run, including skipped and failed actions. Report-only findings do not count as completed changes.</p>
        <aside><strong>Not every change has an undo button.</strong> An irreversible action requires the target to have appeared in the last completed audit with the current settings. Review newly found targets in another audit first.</aside>`),
      topic('Roll back what you can','rollback',`<p>Open the automation run and use <strong>Roll back</strong> for a reversible action. If a change only partly succeeded, inspect which writes landed. A failed notification does not mean the tenant was unchanged.</p><p>Retiring an Intune device is irreversible and off by default. The stale-device policy reports cloud Entra records without deleting them. Removing an expired app secret is also irreversible.</p>`),
      topic('Start small or use a pack','packs',`<p>There are four solution packs covering 18 automations:</p><ul><li>Zero-Trust &amp; Lockout Guardrails</li><li>Active Threat Containment</li><li>Lifecycle Hygiene &amp; FinOps Reclaim</li><li>User &amp; Device Lifecycle</li></ul><p>Ownerless M365 Group &amp; Team Custodian Assignment is available separately. <a href="/catalog#automations">Compare the policies</a> and check individual permission and licence requirements before adding a pack.</p>`),
    ]},
  {slug:'security',name:'Security',heading:'Know what you’re granting',
    description:'Argus sign-in, Microsoft 365 consent and the permissions used for reporting and automation are separate decisions.',
    sections:[
      topic('Who can sign in?','accounts',`<p>The first administrator comes from the host. Sign in with your Argus username and password. Add people under <strong>Users &amp; roles</strong> as Admins or Viewers. Pass on each one-time password securely. Users choose their own password at first sign-in.</p><p>An Admin can manage access and reset passwords. A Viewer can inspect results without administering the installation. If you lose the admin password, <a href="/operations#recovery">reset it from the host</a>.</p>`),
      topic('Microsoft 365 consent','consent',`<p>The initial connection uses Device Code to create the Reporting app. Later admin consent steps use Authorization Code with PKCE. These Microsoft sign-ins authorize integrations. They don’t sign anyone into Argus.</p><p>Routine checks use application credentials rather than a signed-in administrator’s session. Keep the Automation registration separate from Reporting and protect its credentials accordingly.</p>`),
      topic('Reporting permissions','permissions',`<p>The bundled catalog declares ${readPermissions.length} read permissions. These are the application permissions across the reports, not the minimum needed for any single job. Manual Graph Query depends on its endpoint.</p>
        <div class="disclosures"><details><summary>All reporting read permissions</summary>${chips(readPermissions)}</details></div>
        <p>Delivery also uses <code>Mail.Send</code>. Pick a sender mailbox and restrict access in Exchange; choosing a From address alone does not restrict the application. Managing Entra groups adds <code>Group.ReadWrite.All</code>. Review whether you need that capability.</p>`),
      topic('Automation permissions','automation',`<p>The separate Automation app can make changes. A new registration defaults to all ${allScopes.length} catalog permissions. An upgrade defaults to active policies and does not revoke existing permissions. Review the actual grants in Entra.</p>
        <div class="disclosures"><details><summary>All automation permissions</summary>${chips(allScopes)}</details></div>
        <aside><strong>Watch for Tier-0 access.</strong> Permissions such as <code>RoleManagement.ReadWrite.Directory</code> and <code>Application.ReadWrite.All</code> warrant extra review. Limit who can control the registration. Check the <a href="/automations#limits">policy limits</a> separately.</aside>`),
      topic('Where data goes','privacy',`<p>Run history stays in the host’s SQLite database. The vault encrypts stored credentials using AES-256-GCM. Email, configured webhooks and off-site backups can take data beyond the host. Check recipient lists and destinations against your organization’s rules.</p><p>Keep the master key separate from the backups. Review <a href="/operations#retention">retention settings</a> and the <a href="/disclaimer#privacy">data handling notice</a>.</p>`),
    ]},
  {slug:'operations',name:'Operations & API',heading:'Keep Argus running',
    description:'See what happened to a report, understand the worker, protect your backups and connect a script to the API.',
    sections:[
      topic('Find a run or event','activity',`<p>The Dashboard shows what needs attention, recent trends and what’s coming up. Open <strong>Activity</strong> to see report runs, automation runs and admin events in time order. Filter by area, status or time, search for a job, or export the filtered feed to CSV.</p>
      <p>Open a run for results and logs. Open an admin event for details in a side panel. For a report, <a href="/reporting#history">compare runs</a> before deciding what changed.</p>`),
      topic('When mail goes quiet','mail',`<ol><li>Check the job is active and the scheduled run finished. A muted run or a rule that didn’t match is different from an error.</li><li>Check the sender, recipient group and connection test. Inspect the delivery record for a bounce. Microsoft accepting a message is not proof that it reached the inbox.</li><li>Set admin contacts and a failure threshold if you want alerts. Repeated failures of one job form an incident, not a fresh alert for every run.</li></ol>`),
      topic('How the worker fits','architecture',`<p>One Docker Compose container runs the web interface, API, scheduler and worker by default. The scheduler queues work in SQLite. The worker claims a run, reads Microsoft Graph, evaluates the job and records the outcome.</p>
        <p>For a separate worker, set <code>ARGUS_PROCESS_ROLE=web</code> for the web service and start the Compose <code>worker</code> profile. Both processes need the same database and key. An interrupted Enforce run that entered the write phase is held for review rather than replayed blindly.</p>`),
      topic('Back up before upgrading','backups',`<p>The local database lives under <code>./data</code>. Daily snapshots, manual backups and pre-migration snapshots go in <code>./backups</code>. Argus keeps seven daily snapshots by default. To take a backup and list the local copies, run these from the installation folder:</p>
        ${snippet('Docker Compose', 'docker compose exec argus bun run db:backup\ndocker compose exec argus bun run db:backup --list')}
        <p>A second folder on the same disk is not disaster recovery. Use <strong>Backups</strong> to configure an encrypted copy in S3-compatible storage or Azure Blob. Keep a separate copy of the original <code>secrets/argus_master_key</code> and test recovery away from the live database.</p>
        <p>Moving from an older Docker volume? Preserve the original data, backups and master key together. Migrate the existing data to the host folders before you start the new layout. An empty dashboard is not proof of a successful migration.</p>`),
      topic('History and retention','retention',`<p>Run history defaults to 90 days. The audit log is kept for at least 365 days. Unfinished runs, the newest run of a job and automation results that can still be rolled back are among the exceptions. This setting does not replace your backup policy.</p>`),
      topic('Recover an account','recovery',`<p>For a team member, use <strong>Users &amp; roles</strong> to reset their password. If you administer the host and can’t sign in as the default administrator, run <code>docker compose exec argus bun run auth:reset-password admin</code> from the installation directory. Keep the resulting password private.</p>`),
      topic('Connect a script','api',`<p>Create a role-scoped API token under <strong>Settings → API</strong>. Choose the least access needed. Tokens work on the documented <code>/api/v1</code> routes, not on private interface endpoints.</p>
        <dl class="pairs"><dt><code>GET /api/v1/openapi.json</code></dt><dd>Get the OpenAPI 3.1 description for the installed version, including supported operations and request shapes.</dd><dt><code>GET /api/v1/jobs</code></dt><dd>List report jobs with their latest execution. Start with read access for monitoring.</dd></dl>
        <p>For a simple availability check, <code>GET /api/health</code> returns a limited status to anonymous callers. Never put credentials or tokens in a URL.</p>`),
    ]},
];

/** @param {Guide} guide @param {number} index */
export function guidePage(guide,index) {
  const next = guides[(index+1)%guides.length];
  return `<main id="main">
    <section class="page-head"><div class="wrap"><p class="eyebrow"><a href="/guides">Guides</a> / ${esc(guide.name)}</p><h1>${esc(guide.heading)}</h1><p class="lede">${esc(guide.description)}</p></div></section>
    <div class="wrap guide-layout">
      <nav class="rail" aria-label="On this page"><strong>On this page</strong>${guide.sections.map(s=>`<a href="#${s.anchor}">${esc(s.title)}</a>`).join('')}</nav>
      <div class="guide-text">${guide.sections.map(s=>`<section id="${s.anchor}"><h2>${esc(s.title)}</h2>${s.content}</section>`).join('\n')}
        <nav class="guide-next" aria-label="More guides"><a href="/guides">All guides</a><a href="/${next.slug}">${esc(next.name)} ${icon('arrow')}</a></nav>
      </div>
    </div>
  </main>`;
}
export const hub = `<main id="main"><section class="page-head"><div class="wrap"><p class="eyebrow">Argus guides</p><h1>What are you here to do?</h1><p class="lede">Start with a fresh install or jump straight to the part you need.</p></div></section>
  <div class="wrap guides-index">${[...guides, {slug:'catalog', name:'Catalog', heading:'Look up a report or policy', description:'Search the complete list, including permissions and licence requirements.'}].map(g=>`<a href="/${g.slug}"><span class="eyebrow">${esc(g.name)}</span><h2>${esc(g.heading)} ${icon('arrow')}</h2><p>${esc(g.description)}</p></a>`).join('')}</div>
</main>`;
