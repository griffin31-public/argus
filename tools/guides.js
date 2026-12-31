import {icon, esc} from './shell.js';
import {readPermissions, allScopes, chips} from './catalog.js';
import {installTabs} from './install-tabs.js';

/** @param {string} title @param {string} anchor @param {string} content */
function topic(title,anchor,content) { return {title,anchor,content}; }
/** @param {string} id @param {string} label @param {string} code */
function snippet(id,label,code) {
  return `<div class="terminal"><div class="code-head"><span>${label}</span><button class="js-only" type="button" data-copy="${id}">${icon('copy')} Copy</button></div>
    <pre id="${id}" tabindex="0" aria-label="${label}"><code>${esc(code)}</code></pre></div><p class="copy-live" id="${id}-live" role="status"></p>`;
}
/** @typedef {{slug:string, title:string, name:string, heading:string, description:string, sections:ReturnType<typeof topic>[]}} Guide */
/** @type {Guide[]} */
export const guides = [
  {slug:'reporting', title:'Schedule Microsoft 365 reports and email alerts',name:'Reporting',heading:'Get the right email, not every email',
    description:'Schedule Microsoft 365 checks, choose when to send alerts, select recipients and compare results across runs.',
    sections:[
      topic('Start with four checks','starter',`<p>To <a href="#schedule">schedule a specific report</a>, start in the catalog. The setup wizard also offers a starter pack. Pick only the ones your team will act on.</p>
        <dl class="pairs">
          <dt>Risky Users · daily</dt><dd>Emails when a new user is flagged at risk or compromised. Requires Microsoft Entra ID P2.</dd>
          <dt>App Secrets &amp; Certificates Expiring · weekly</dt><dd>Emails when any credential has expired or is about to.</dd>
          <dt>MFA Registration Coverage · weekly</dt><dd>Lists users without a strong sign-in method.</dd>
          <dt>License Utilization · weekly</dt><dd>Compares enabled and consumed seats for each plan.</dd>
        </dl>
        <p>For a set of related checks, open <strong>Solution packs</strong> in the app catalog and choose security, identity or capacity. For anything else, <a href="/catalog">browse the catalog</a>, create a job and choose a schedule. An alert decides who gets the email.</p>`),
      topic('Schedule a report','schedule',`<p>In Argus, open <strong>Catalog → Reports</strong>. Choose the report, check its permission list and create a job. Pick the time zone and schedule. Use a test send to check delivery before relying on the schedule.</p>
        <p>After a restart, Argus checks for missed runs. If a run already started, Argus won’t automatically repeat it. Check Activity before running it again.</p>`),
      topic('Tenant drift','drift',`<p>Want to know when a setting changes, not only what a report finds? <a href="/drift">Drift monitoring</a> compares your live configuration with settings you’ve approved and tells you who changed them.</p>`),
      topic('Create your own report with AI','community',`<p>You don't need to write code. Just describe what you want to monitor.</p>
        ${snippet('community-clone','1. Clone Argus','git clone -b dev https://github.com/griffin31-public/argus.git')}
        ${snippet('community-prompt','2. Open the folder in your AI coding agent and ask:','Use the argus-community-report skill to create a report that finds users without a manager.')}
        <p><strong>3. Review and share</strong><br>Test your report in Argus. When you're happy with it, ask your agent to submit it to the community.</p>
        <h3>Prefer to build it manually?</h3>
        <p>Use fictional examples only. Never share tenant data, live results, IDs or secrets in a prompt or pull request.</p>
        <ol><li>From the Argus source folder, run <code>bun run report:new my-report-id</code>. In <code>community-reports/</code>, edit the YAML query, columns, alert rule and fictional test data. In the matching Markdown file, explain what it finds, why it matters and how to fix it.</li>
        <li>Run <code>bun run report:test my-report-id</code> to preview the email without a tenant. Run <code>bun run plugin:validate</code> to check the files.</li></ol>
        <h3>Manual submission only</h3>
        <p>Fork <code>griffin31-public/argus</code> and create a branch from <code>dev</code>. Check that the YAML author matches your GitHub handle, including the @. Review the test counts and the guide before submitting.</p>
        <ol><li>To test privately on your installation, put the pair in <code>data/community-drafts/</code>. Open <strong>Catalog → My drafts → Check on live data</strong>. Review included, excluded and uncertain rows, then check whether the rule would send an email. The preview sends nothing.</li>
        <li>For an inbox test, choose one recipient. This reads the tenant again and sends one message marked <strong>[TEST]</strong>. Deleting a draft removes its local files, so keep a separate copy.</li>
        <li>Run <code>bun run docs:catalog</code>. Commit only the YAML and Markdown pair from <code>community-reports/</code> and the updated <code>docs/04-Guides/report-catalog.md</code> with <code>git commit -s</code>.</li>
        <li>Push the branch to your fork and open a pull request against <code>dev</code> in <code>griffin31-public/argus</code>. Answer the five review questions. Share test counts only, never live results or tenant details.</li></ol>`),
      topic('Choose when to send','rules',`<dl class="pairs">
        <dt>New items</dt><dd>Email when rows appear that weren’t in the previous run. A new risky user matters even when the total stays the same.</dd>
        <dt>Count changed</dt><dd>Email when the count differs from the previous run.</dd>
        <dt>Above a threshold</dt><dd>Email when the count exceeds your limit. A limit of 2 sends on 3, not on 2.</dd>
        <dt>Metric delta</dt><dd>Email when a chosen metric moves by at least the amount you set. The first run records a baseline.</dd>
        <dt>Anomaly</dt><dd>Email when a result is unusual against the report’s baseline.</dd>
        <dt>Every run</dt><dd>Use for a regular digest, such as a weekly licence review.</dd>
      </dl><p>Empty reports are skipped by default, even with “Every run”. Maintenance windows mute email without stopping checks.</p>`),
      topic('Choose recipients','groups',`<p>Open <strong>Alerts</strong> to decide who gets email and when. An alert has a name, the jobs it covers (all of them, a kind, or picked ones), its people (Argus users and any email address) and when it sends: every run, only when something is found, or only on failure. A job can be in several alerts, so identity findings and routine reports can go to different people. Send a test before widening the audience. Check the Mail.Send indicator on the job if delivery fails. To change the look, use the organization logo and <code>email-theme.css</code>.</p>`),
      topic('Compare runs','history',`<p>Open a run in <strong>Activity</strong> to see the result and delivery status. Compare two runs of a job to see added, changed or removed rows. Download the run CSV for the rows the report found. A missing field can make a result uncertain.</p>
        <aside><strong>Unknown is not inactive.</strong> A missing sign-in date is a reason to check the source, not to remove an account.</aside>`),
    ]},
  {slug:'automations', title:'Audit and enforce Microsoft 365 automations', name:'Automations',heading:'See the change before you make it',
    description:'Audit a fix without touching the tenant, protect the accounts that must stay untouched and review every action.',
    sections:[
      topic('Audit first','audit',`<p>Connect the separate <a href="/security#automation">Automation app</a>. In <strong>Catalog → Automations</strong>, choose a policy and run <strong>Audit</strong>. Audit reads the tenant and builds a plan. It writes nothing.</p>
        <p>Example: External Mailbox Forwarding Rule Remediation finds inbox rules that forward mail outside your verified domains. It doesn’t cover mailbox-level forwarding or transport rules.</p>`),
      topic('Set the limits','limits',`<p>Under <strong>Settings → Protected accounts</strong>, list emergency accounts and any users, groups or apps that must never change. Each policy also has exclusions and a maximum number of actions per run (25 by default). A plan over the limit stops before anything is applied.</p>`),
      topic('Enforce and roll back','enforce',`<p>Changing the automation or raising its action limit requires a new audit. Deleting a policy keeps its run history and rollback records. When the plan looks right, confirm <strong>Enforce</strong>. Each action gets a before-and-after record, including skipped and failed ones. Use <strong>Roll back</strong> on the run to reverse what can be reversed.</p>
        <aside><strong>Not everything has an undo.</strong> Retiring an Intune device is irreversible. Irreversible actions only run on targets found by the last completed audit.</aside>`),
      topic('Solution packs','packs',`<p>Four solution packs cover 17 of the 18 automations:</p><ul><li>Zero-Trust &amp; Lockout Guardrails</li><li>Active Threat Containment</li><li>Lifecycle Hygiene &amp; FinOps Reclaim</li><li>User &amp; Device Lifecycle</li></ul><p>Ownerless M365 Group &amp; Team Custodian Assignment is available on its own. <a href="/catalog#automations">Compare the policies</a> before adding a pack.</p>`),
    ]},
  {slug:'drift', title:'Microsoft 365 configuration drift monitoring', name:'Drift', heading:'Know when a setting changes',
    description:'Approve how your tenant is set up, then see every change to it, with who made it. Drift monitoring reads only and never undoes a change for you.',
    sections:[
      topic('What it watches','packs',`<p>A drift pack is a set of settings to watch. Pick the packs that match what you run.</p>
        <dl class="pairs">
          <dt>Identity core</dt><dd>Conditional Access, sign-in methods, tenant-wide authorization and guest settings, who holds the most powerful admin roles, and whether break-glass accounts are still excluded from Conditional Access.</dd>
          <dt>Exchange mail security</dt><dd>Anti-phishing, anti-spam, malware, Safe Links, Safe Attachments, mail-flow rules, accepted and remote domains, and DKIM signing.</dd>
          <dt>Intune endpoint security</dt><dd>Compliance gates, antivirus and attack surface reduction profiles, EDR onboarding and app protection policies.</dd>
          <dt>Teams governance</dt><dd>External and guest access, meeting lobby and recording policies, and app permissions.</dd>
          <dt>Purview compliance</dt><dd>Data loss prevention policies, sensitivity label publishing and protection alerts.</dd>
          <dt>Purview retention policies</dt><dd>Retention policies. A separate pack, because it needs a role that can also make changes.</dd>
        </dl>`),
      topic('Set it up','setup',`<ol><li>Open <strong>Settings → Integrations → Drift Monitoring</strong>. Argus uses Microsoft’s Unified Tenant Configuration Management (UTCM) service and grants it read-only access in one step. The panel lists everything it grants. No PowerShell is needed.</li>
        <li>In <strong>Catalog</strong>, choose a drift pack. Review the settings Argus reads, then select <strong>Approve &amp; start watching</strong>. What is set today becomes your approved normal.</li>
        <li>Choose how often to check in <strong>Jobs → Drift</strong>: every 6 hours, Microsoft’s own schedule, or every 30 minutes.</li></ol>
        <p>The Purview retention policies pack needs the Compliance Administrator role for UTCM. Grant it from that pack only if you need that coverage.</p>`),
      topic('Review changes','review',`<p>Open <strong>Drift</strong> to see each change: the approved value, the current value and who made the change when Microsoft records it. Open changes also show on the Dashboard.</p>
        <ul><li><strong>Approve as new normal</strong> when the change was expected.</li><li>Fix an unexpected change in Microsoft 365. Argus doesn’t undo it for you.</li></ul>`),
      topic('What you need','licence',`<p>Microsoft Entra ID P1 or higher for the tenant. Each pack also needs the product it watches, such as Intune, Defender or Purview. When a licence or role is missing, Argus says which one instead of showing an empty result.</p>`),
    ]},
  {slug:'security', title:'Microsoft 365 permissions, consent and data security',name:'Security',heading:'Know what you’re granting',
    description:'Who can sign in, what Microsoft 365 permissions Argus uses and where your data goes.',
    sections:[
      topic('Who can sign in','accounts',`<p>Argus has its own accounts. Add people under <strong>Users &amp; roles</strong> as Admins or Viewers. Viewers can inspect results but can’t administer the installation. New users set their own password at first sign-in.</p>`),
      topic('Microsoft 365 consent','consent',`<p>The first connection uses a device code to create the Reporting app. Later consent steps use Authorization Code with PKCE. Scheduled checks run with application credentials, not an administrator’s session.</p>`),
      topic('Reporting permissions','permissions',`<p>The catalog declares ${readPermissions.length} read permissions across all reports. A single job needs only its report’s permissions.</p>
        <div class="disclosures"><details><summary>All reporting read permissions</summary>${chips(readPermissions)}</details></div>
        <p>Sending email also uses <code>Mail.Send</code>. Restrict the app to its sender mailbox in Exchange. Managing Entra groups uses the separate Automation app with <code>Group.ReadWrite.All</code>.</p>`),
      topic('Automation permissions','automation',`<p>The Automation app is a separate registration because it can make changes. A new registration requests all ${allScopes.length} catalog permissions by default. Review the actual grants in Entra.</p>
        <div class="disclosures"><details><summary>All automation permissions</summary>${chips(allScopes)}</details></div>
        <aside><strong>Review high-privilege permissions</strong><p><code>RoleManagement.ReadWrite.Directory</code> and <code>Application.ReadWrite.All</code> allow changes to directory roles and applications across your tenant. Review whether you need them and restrict who can manage the Automation app registration.</p></aside>`),
      topic('Signed releases','signed',`<p>Every release image from v0.9.2 on is signed by the release workflow. The installer checks that the signature matches the exact version and source commit before it downloads the image, and refuses one that is unsigned or changed. The signature proves where the image came from. It doesn’t prove that the code is free of bugs.</p>`),
      topic('Review access and changes','audit-log',`<p>Signing out ends the session. Webhook secrets are encrypted and hidden from Viewers. Check Activity for changes to webhooks, settings and credentials, disconnections and backup imports.</p><p>Argus checks outbound destinations before sending data. A content security policy also limits what the browser can load.</p>`),
      topic('Where data goes','privacy',`<p>Run history stays in a SQLite database on your host. Stored credentials are encrypted with AES-256-GCM. Data leaves the host only through email, webhooks and off-site backups you configure. See the <a href="/disclaimer#privacy">data handling notice</a>.</p>`),
    ]},
  {slug:'install', title:'Install Argus with Docker or Bun and connect Microsoft 365', name:'Install & operate', heading:'Install Argus and keep it running',
    description:'Install Argus on your server, connect Microsoft 365, then back it up, troubleshoot and connect scripts.',
    sections:[
      topic('What you need','requirements',`<ul><li><strong>For Docker:</strong> Linux (Intel/AMD or ARM, 64-bit), Bash, Git, curl, jq 1.6+, OpenSSL, Bun and Docker with Compose v2.</li>
        <li><strong>For Bun:</strong> Git, Bun 1.4.5, OpenSSL and at least 2 GB of free memory, because it builds from source.</li>
        <li><strong>For Microsoft 365:</strong> a Global Administrator for the first connection and a mailbox to send from.</li></ul>
        <p>The Docker install downloads a signed image, so allow outbound HTTPS to <code>github.com</code>, <code>release-assets.githubusercontent.com</code>, <code>ghcr.io</code>, <code>pkg-containers.githubusercontent.com</code> and <code>tuf-repo-cdn.sigstore.dev</code>.</p>`),
      topic('Install','quick-start',`<p>For a new installation, choose one method below. Already running Argus? <a href="#updates">Update instead</a>.</p>
        <p>With Docker, the installer checks that the image was signed for this exact release before it downloads it. If the check fails, nothing is installed.</p>
        ${installTabs('qs')}
        <aside><strong>Back up the key.</strong> Keep a copy of <code>secrets/argus_master_key</code> (Docker) or <code>.env</code> (Bun) off the server. Without it, stored credentials and encrypted backups can’t be recovered.</aside>`),
      topic('Sign in','qs2',`<p>Open <code>https://localhost:8100</code> on the host (the certificate is self-signed; Bun installs use <code>http://</code>). Sign in as <code>admin</code> with the password the installer printed, then set a new one. On a remote server, use an SSH tunnel instead of exposing the port.</p>`),
      topic('Connect Microsoft 365','connect',`<ol id="qs3"><li>Choose <strong>Connect Microsoft 365</strong> on the Dashboard and approve the device code sign-in. Check the tenant and permissions before accepting.</li>
        <li>Pick the sender mailbox and test the connection.</li>
        <li>Check the <strong>Argus - Report recipients</strong> group and send a test email.</li>
        <li>Choose your <a href="/reporting#starter">starter checks</a>.</li></ol>
        <p>Open <strong>Jobs</strong> to confirm the schedule. A run that sends no email may be correct: check the delivery rule first.</p>`),
      topic('When mail goes quiet','mail',`<p>Open <strong>Activity</strong> to see report runs, automation runs and admin events. Filter, search or export to CSV.</p>
        <ol><li>Check the job is active and the run finished. A muted run or an unmatched rule isn’t an error.</li><li>Check the sender, the alerts that cover the job and any bounce on the delivery record.</li><li>Add an alert that sends only on failure, so someone hears when a job keeps failing.</li></ol>
        <p>Is Argus up? Run <code>docker compose ps</code>, or open <code>https://localhost:8100/api/health</code> on the host.</p>`),
      topic('Update','updates',`<p>Use <strong>Update now</strong> in Argus, or run <code>./install.sh update</code> in the <code>argus</code> folder.</p>
        <p><strong>Updating to v0.9.5:</strong> installations on v0.9.0, v0.9.1, v0.9.2, v0.9.3 or v0.9.4 can use Update now. From v0.8.1, use the manual bridge in <code>INSTALL.md</code>.</p>
        <p><strong>If Microsoft 365 isn’t connected yet,</strong> connect it before you update from v0.9.4 or older. Those versions can’t update without it.</p>
        <p><strong>Only the server user with id 1000 can update Argus.</strong> Run <code>id -u</code> to see yours. If it’s another number, follow “The user with id 1000” in <code>INSTALL.md</code>.</p>
        <p><strong>If you update from v0.9.3 or older, check your API tokens first:</strong> a token stops working if the account that created it is disabled or deleted, and has no more access than that account has now. If a script uses such a token, sign in with an active account that has the access it needs, create a new token and put it in the script.</p>
        <p><strong>If the update is refused:</strong> versions before v0.9.3 ask GitHub’s API for releases, and GitHub allows 60 such requests an hour for everyone behind the same IP address. Wait an hour and try again. Updates that start from v0.9.3 or later don’t depend on that limit.</p>
        <p>If you update from v0.9.2 or older and a firewall limits what the server can reach, also allow <code>release-assets.githubusercontent.com</code>.</p>
        <p>If you update from v0.9.0 or v0.9.1, open <strong>Settings → Integrations → Microsoft 365</strong> and approve <code>Policy.Read.All</code> once after the update. It is read-only and replaces <code>Policy.Read.ConditionalAccess</code>. Until you approve it, only the report on Conditional Access policies that aren’t enforced fails.</p>
        <p>Updates that start from v0.9.2 or later check the new image’s signature first. If the check fails, Argus keeps running on its current version.</p>`),
      topic('Back up','backups',`<p>Data lives in <code>./data</code>. Argus keeps seven daily snapshots in <code>./backups</code> and takes one before every migration. Argus checks backup integrity before rotation or recovery. Run history is kept for 90 days by default.</p>
        ${snippet('backup-cmd','Docker Compose', 'docker compose exec argus bun run db:backup\ndocker compose exec argus bun run db:backup --list')}
        <p>A copy on the same disk isn’t disaster recovery. Under <strong>Backups</strong>, add encrypted off-site copies to S3-compatible storage or Azure Blob.</p>`),
      topic('Recover the admin account','recovery',`<p>Admins can reset other users under <strong>Users &amp; roles</strong>. If you’re locked out, run <code>docker compose exec argus bun run auth:reset-password admin</code> in the installation folder.</p>`),
      topic('Scale and connect','api',`<p>Create a role-scoped API token under <strong>Settings → API</strong>. <code>GET /api/v1/openapi.json</code> describes every operation; <code>GET /api/v1/jobs</code> lists jobs with their latest run.</p>
        <p>Need a separate worker? Set <code>ARGUS_PROCESS_ROLE=web</code> on the web service and start the Compose <code>worker</code> profile. Both share the database and key.</p>`),
    ]},
];

/** @param {Guide} guide @param {number} index */
export function guidePage(guide,index) {
  const next = guides[(index+1)%guides.length];
  return `<main id="main">
    <section class="page-head"><div class="wrap"><p class="eyebrow">${esc(guide.name)}</p><h1>${esc(guide.heading)}</h1><p class="lede">${esc(guide.description)}</p></div></section>
    <div class="wrap guide-layout">
      <nav class="rail" aria-label="On this page"><strong>On this page</strong>${guide.sections.map(s=>`<a href="#${s.anchor}">${esc(s.title)}</a>`).join('')}</nav>
      <div class="guide-text">${guide.sections.map(s=>`<section id="${s.anchor}"><h2><a class="permalink" href="#${s.anchor}" aria-label="Link to ${esc(s.title)}" title="Link to this section">${icon('link')}${icon('check')}</a>${esc(s.title)}</h2>${s.content}</section>`).join('\n')}
        <nav class="guide-next" aria-label="Next page"><a href="/">Home</a><a href="/${next.slug}">${esc(next.name)} ${icon('arrow')}</a></nav>
      </div>
    </div>
  </main>`;
}
