import {icon, partner} from './shell.js';

// One line so it copies cleanly. The install page keeps the layout check for older checkouts.
const command = 'git clone https://github.com/griffin31-public/argus.git && cd argus && ./install.sh';

/** @param {Parameters<typeof icon>[0]} name @param {string} title @param {string} body @param {string} href @param {string} label */
const promise = (name, title, body, href, label) => `<article class="promise">
        ${icon(name)}<h3>${title}</h3><p>${body}</p>
        <a class="text-link" href="${href}">${label} ${icon('arrow')}</a>
      </article>`;

export const home = `<main id="main">
  <section class="hero hero-center" id="top">
    <div class="wrap">
      <p class="kicker badge">Open source <span aria-hidden="true">·</span> MIT <span aria-hidden="true">·</span> Self-hosted</p>
      <h1>Microsoft 365 problems in your inbox — <em>before they become incidents.</em></h1>
      <p class="lede">Argus checks your tenant on a schedule and emails your team only when something needs attention. You get to finish your coffee.</p>
      <div class="hero-cmd">
        <code id="hero-cmd" tabindex="0" aria-label="Install command">${command.replaceAll('&', '&amp;')}</code>
        <button class="js-only" type="button" data-copy="hero-cmd">${icon('copy')}<span>Copy</span></button>
      </div>
      <p class="copy-live" id="hero-cmd-live" role="status"></p>
      <div class="cta"><a class="btn primary" href="/install">Read the install guide ${icon('arrow')}</a><a class="btn ghost" href="/catalog">Browse the catalog</a></div>
      <p class="hero-note">Runs on your server <span aria-hidden="true">·</span> Emails only the groups you choose</p>
      ${partner()}
      <figure class="hero-shot">
        <img class="for-light" src="/assets/argus-catalog-light.webp" width="2000" height="1150" fetchpriority="high" alt="The Argus catalog: reports and automations with search, filters and a card per check.">
        <img class="for-dark" src="/assets/argus-catalog-dark.webp" width="2000" height="1150" loading="lazy" alt="The Argus catalog: reports and automations with search, filters and a card per check.">
        <figcaption>The catalog in Argus v0.6.3, on a fresh install.</figcaption>
      </figure>
    </div>
  </section>
  <section class="section" id="how" aria-labelledby="how-h">
    <div class="wrap">
      <p class="eyebrow">${icon('time')} How it works</p>
      <h2 id="how-h">Three steps to your first report.</h2>
      <ol class="steps">
        <li><h3>Install on your host</h3><p>The installer builds Argus, starts it and prints the admin password. Run history stays in a local database.</p><a class="text-link" href="/install#quick-start">Install guide ${icon('arrow')}</a></li>
        <li><h3>Connect Microsoft 365</h3><p>Approve one device code sign-in to create the Reporting app, pick a sender mailbox and send a test email.</p><a class="text-link" href="/install#connect">Connection steps ${icon('arrow')}</a></li>
        <li><h3>Pick your checks</h3><p>Start with the starter pack: <a href="/catalog#item-risky-users">Risky Users</a> daily, then <a href="/catalog#item-app-secrets-expiry">expiring app secrets</a>, MFA coverage and licence use weekly. Choose when each one emails.</p><a class="text-link" href="/reporting#starter">Starter checks ${icon('arrow')}</a></li>
      </ol>
    </div>
  </section>
  <section class="section alt" id="trust" aria-labelledby="trust-h">
    <div class="wrap">
      <p class="eyebrow">${icon('lock')} Why trust it</p>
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
