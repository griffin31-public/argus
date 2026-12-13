import {icon, esc, partner} from './shell.js';

// Sample data only. Columns follow reports/app-secrets-expiry.yaml (app, credential, state, daysLeft).
const sample = [
  ['Backup Sync App', 'prod-cert', 'Expired', '-3'],
  ['Payroll Connector', 'api-secret', 'Expiring', '12'],
  ['HR Directory Sync', 'sso-cert', 'Expiring', '27'],
];
const email = `<figure class="mail" aria-labelledby="mail-cap">
        <figcaption id="mail-cap" class="mail-tag">Example email · sample data</figcaption>
        <div class="mail-head">
          <p class="mail-subject">App Secrets / Certificates Expiry</p>
          <p class="meta">Weekly · Monday 8:00 AM · Report recipients</p>
        </div>
        <div class="mail-body">
          <p><strong>3 credentials need attention.</strong> One has expired and two expire within 30 days.</p>
          <table>
            <thead><tr><th scope="col">App</th><th scope="col" class="opt">Credential</th><th scope="col">State</th><th scope="col" class="num-col">Days left</th></tr></thead>
            <tbody>${sample.map(([app, cred, state, days]) => `<tr><td>${esc(app)}</td><td class="opt"><code>${esc(cred)}</code></td><td><span class="state ${state.toLowerCase()}">${esc(state)}</span></td><td class="num-col">${esc(days)}</td></tr>`).join('')}</tbody>
          </table>
        </div>
      </figure>`;

/** @param {string} id @param {string} title @param {string} body @param {string} meta */
const scenario = (id, title, body, meta) => `<article class="scenario">
        <h3>${title}</h3><p>${body}</p><p class="meta">${meta}</p>
        <a class="text-link" href="/catalog#item-${id}">Open in the catalog ${icon('arrow')}</a>
      </article>`;
/** @param {Parameters<typeof icon>[0]} name @param {string} title @param {string} body @param {string} href @param {string} label */
const promise = (name, title, body, href, label) => `<article class="promise">
        ${icon(name)}<h3>${title}</h3><p>${body}</p>
        <a class="text-link" href="${href}">${label} ${icon('arrow')}</a>
      </article>`;

export const home = `<main id="main">
  <section class="hero" id="top">
    <div class="wrap hero-grid">
      <div class="intro">
        <p class="kicker">Self-hosted <span aria-hidden="true">/</span> Microsoft 365</p>
        <h1>Microsoft 365 problems in your inbox — <em>before they become incidents.</em></h1>
        <p class="lede">Argus checks your tenant on a schedule and emails your team only when something needs attention. You get to finish your coffee.</p>
        <div class="cta"><a class="btn primary" href="/install">Install Argus ${icon('arrow')}</a><a class="btn ghost" href="#scenarios">What it catches ${icon('down')}</a></div>
        ${partner()}
      </div>
      ${email}
    </div>
  </section>
  <section class="section" id="scenarios" aria-labelledby="scenarios-h">
    <div class="wrap">
      <p class="eyebrow">${icon('report')} Start here</p>
      <h2 id="scenarios-h">Two checks worth turning on first.</h2>
      <div class="scenarios">
      ${scenario('app-secrets-expiry', 'App secrets expiring? Know before the outage.',
    'Every Monday, Argus lists app registration secrets and certificates that have expired, expire within 90 days or have no expiry date. No findings, no email.',
    'Weekly · Application.Read.All')}
      ${scenario('risky-users', 'New risky user overnight? It’s in your inbox by morning.',
    'Every morning, Argus checks Entra ID Protection for users at risk or confirmed compromised. It emails only when a new name appears, not the same list every day.',
    'Daily · Requires Microsoft Entra ID P2')}
      </div>
      <p class="meta scenario-note">Both are in the setup wizard’s starter pack and run at 8:00 AM by default. Change the schedule or the rule per job.</p>
    </div>
  </section>
  <section class="section alt" id="trust" aria-labelledby="trust-h">
    <div class="wrap">
      <p class="eyebrow">${icon('lock')} Built for change control</p>
      <h2 id="trust-h">Quiet by default. Careful when it acts.</h2>
      <div class="promises">
      ${promise('mail', 'Email only when something actually changed.',
    'Send on new items, a changed count or a threshold you set. Empty reports are skipped by default. Maintenance windows mute email without stopping checks.',
    '/reporting#rules', 'See the delivery rules')}
      ${promise('action', 'Fix it in bulk: dry run first, undo after.',
    'Audit plans every change without writing to the tenant. Enforce records each change before and after, and reversible actions roll back. Protected accounts and an action limit apply to every run.',
    '/automations', 'How automations run')}
      ${promise('lock', 'Your tenant data stays on your server.',
    'Argus runs on your host. Run history stays in a local database and stored credentials are encrypted. Data leaves only through the email, webhooks and backups you configure.',
    '/security#privacy', 'What leaves the host')}
      </div>
    </div>
  </section>
  <section class="closing wrap" id="quick-start" aria-labelledby="final-h">
    <div><h2 id="final-h">Install it on your own host.</h2><p>Open source under the MIT License. You need Docker Compose and a Microsoft 365 Global Administrator.</p></div>
    <div class="cta"><a class="btn primary" href="/install">Install Argus ${icon('arrow')}</a><a class="btn" href="/security#permissions">Review permissions</a></div>
  </section>
</main>`;
