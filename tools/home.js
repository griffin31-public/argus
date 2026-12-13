import {icon, partner} from './shell.js';

export const home = `<main id="main">
  <section class="hero" id="top">
    <div class="wrap hero-grid">
      <div class="intro">
        <p class="kicker">Self-hosted <span aria-hidden="true">/</span> Microsoft 365</p>
        <h1>Fewer tabs.<br><em>More time for coffee.</em></h1>
        <p class="lede">Argus schedules Microsoft 365 reports, emails your team when a rule matches and lets you review fixes before applying them.</p>
        <div class="cta"><a class="btn primary" href="/install">Install Argus ${icon('arrow')}</a><a class="btn ghost" href="#how">Try an email rule ${icon('down')}</a></div>
        ${partner()}
      </div>
      <img class="watch" src="/assets/coffee.svg" width="580" height="470" alt="" fetchpriority="high">
    </div>
  </section>
  <section class="section" id="how" aria-labelledby="how-h">
    <div class="wrap split">
      <div id="problem-h"><p class="eyebrow">${icon('mail')} How it works</p>
        <h2 id="how-h">Should this be an email?</h2>
        <p class="lede">Say you check for expiring app credentials every Monday. You only want an email if the count goes above two. <span class="rule-hint">Change the number to see what happens.</span></p>
        <a class="text-link" href="/reporting#rules">See all delivery rules ${icon('arrow')}</a>
      </div>
      <div class="rule-demo" id="rule-example">
        <div class="demo-top"><span class="meta">Example rule</span><span class="demo-when">${icon('time')} Weekly</span></div>
        <h3>Expiring app credentials</h3>
        <p>Send when the count is <strong>greater than 2</strong>.</p>
        <fieldset class="js-only"><legend>Credentials found</legend><div class="choices">${[0,1,2,3,4,5].map(n=>`<label><input type="radio" name="found" value="${n}"${n===3?' checked':''}><span>${n}</span></label>`).join('')}</div></fieldset>
        <label class="muted-toggle js-only"><input type="checkbox" id="maintenance"> In a maintenance window</label>
        <div class="decision" role="status" aria-atomic="true"><strong id="verdict">Send the report</strong><p id="reason">3 is above 2. The recipient group gets the report.</p></div>
        <p class="meta">Local example. No connection to your tenant. No email sent.</p>
      </div>
    </div>
  </section>
  <section id="reports" class="section alt" aria-labelledby="reports-h">
    <div class="wrap">
      <div class="story-intro"><p class="eyebrow" id="features-h">${icon('report')} Reporting</p>
        <h2 id="reports-h">What changed since yesterday?</h2>
        <p class="lede">Go from a scheduled check to a useful email and a record of what happened.</p>
      </div>
      <div class="story-links">
        <a href="/reporting"><span class="eyebrow">01 / Watch</span><h3>Schedule a check ${icon('arrow')}</h3><p>Find sign-in failures, guests who haven’t signed in lately or licences still assigned to disabled accounts. Compare runs before you act.</p></a>
        <a href="/templates"><span class="eyebrow">02 / Deliver</span><h3>Make email useful ${icon('arrow')}</h3><p>Write a short summary in Markdown, add the details your team needs and preview it on a phone. Spare everyone the spreadsheet hunt.</p></a>
        <a href="/operations#activity"><span class="eyebrow">03 / Follow up</span><h3>Trace a delivery ${icon('arrow')}</h3><p>See what ran, what stayed quiet and what bounced. Search the Activity feed or take a filtered CSV into your next review.</p></a>
      </div>
    </div>
  </section>
  <section class="section" id="automations" aria-labelledby="auto-h">
    <div class="wrap split">
      <div><p class="eyebrow">${icon('action')} Automations</p><h2 id="auto-h">A dry run before the real one.</h2>
        <p class="lede">Take a mailbox rule that forwards messages outside your organization. See what would change before you let Argus touch it.</p>
        <a class="text-link" href="/automations">Walk through an automation ${icon('arrow')}</a>
      </div>
      <ol class="setup timeline">
        <li><strong>Audit the rules</strong><p>Review external forwarding and redirect rules, including mailboxes Argus couldn’t read. Audit makes no changes.</p></li>
        <li><strong>Set boundaries</strong><p>Check protected accounts and the action limit. Choose whether to disable a rule or delete it.</p></li>
        <li><strong>Enforce, then verify</strong><p>Review each result and its before-and-after record. Roll back reversible actions. An irreversible change needs a reviewed audit.</p></li>
      </ol>
    </div>
  </section>
  <section id="security" class="section alt" aria-labelledby="security-h">
    <div class="wrap split"><div><p class="eyebrow">${icon('lock')} Your infrastructure</p>
      <h2 id="security-h">Your server. Your call.</h2><p class="lede">Run Argus on your own host. Start with reporting and add the separate Automation app only when you need it.</p>
      <a class="text-link" id="consent-h" href="/security">Review permissions ${icon('arrow')}</a></div>
      <div class="disclosures" id="faq">
        <h3 id="faq-h">Before you install</h3>
        <details><summary>Where does the data go?</summary><p>Argus stores its database on your host. Email, enabled webhooks and optional off-site backups can send data elsewhere. <a href="/operations#backups">Plan your backups</a>.</p></details>
        <details><summary>What does it cost?</summary><p>Argus is open source under the <a href="/disclaimer#license">MIT License</a>. You supply hosting and any Microsoft licences the checks need. Optional backup storage may cost extra.</p></details>
        <details><summary>Which checks are available?</summary><p>Browse identity, security and infrastructure checks in the <a href="/catalog">catalog</a>. Each entry lists its permissions and any declared prerequisites.</p></details>
        <details><summary>Can I start with just one report?</summary><p>Yes. Choose a starter report in the setup wizard or create a single job. <a href="/install#connect">Follow the setup steps</a>.</p></details>
      </div>
    </div>
  </section>
  <section class="closing wrap" id="quick-start" aria-labelledby="final-h"><div id="qs-h"><p class="eyebrow" id="need-h">${icon('cup')} Quick start</p><h2 id="final-h">Put the kettle on.</h2><p>You’ll need Docker Compose and a Microsoft 365 Global Administrator.</p></div><div class="cta"><a class="btn primary" href="/install">Install Argus ${icon('arrow')}</a><a class="btn" href="/guides">Read the guides</a></div></section>
</main>`;
