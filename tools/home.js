import {icon, mark} from './shell.js';
import {installTabs} from './install-tabs.js';
import {latestTag} from './changelog.js';

/** @param {Parameters<typeof icon>[0]} name @param {string} title @param {string} body @param {string} href @param {string} label */
const promise = (name, title, body, href, label) => `<article class="promise">
        ${icon(name)}<h3>${title}</h3><p>${body}</p>
        <a class="text-link" href="${href}">${label} ${icon('arrow')}</a>
      </article>`;

// Copy in the steps and the closing panel follows the app at ee43860b:
// src/components/setup-card/setup-card.tsx, src/components/ui/all-clear.tsx and src/components/auth-split.tsx.
export const home = `<main id="main">
  <section class="hero hero-center" id="top">
    <div class="wrap">
      <p class="kicker badge">Open source <span aria-hidden="true">·</span> MIT <span aria-hidden="true">·</span> Self-hosted</p>
      <h1>Microsoft 365 problems in your inbox — <em>before they become incidents.</em></h1>
      <p class="lede">Argus checks your tenant on a schedule and emails your team only when something needs attention. Nothing needs a look? Go get coffee.</p>
      ${installTabs('hero')}
      <p class="hero-note">Runs on your server <span aria-hidden="true">·</span> Emails only the people your alerts name <span aria-hidden="true">·</span> <a href="/catalog">Browse the catalog</a></p>
      <figure class="hero-shot">
        <img class="for-light" src="/assets/argus-catalog-v0-9-3-light.webp" width="2000" height="1150" fetchpriority="high" alt="The Argus catalog: reports and automations with search, filters and a card per check.">
        <img class="for-dark" src="/assets/argus-catalog-v0-9-3-dark.webp" width="2000" height="1150" loading="lazy" alt="The Argus catalog: reports and automations with search, filters and a card per check.">
        <figcaption>The Argus catalog, shown with a made-up company. <a href="/changelog#${latestTag.replaceAll('.', '-')}">What’s new in ${latestTag}</a></figcaption>
      </figure>
    </div>
  </section>
  <section class="section" id="how" aria-labelledby="how-h">
    <div class="wrap">
      <p class="eyebrow">${icon('time')} After you install</p>
      <h2 id="how-h">The setup wizard takes three steps.</h2>
      <p class="steps-meta">About 5 minutes. You can stop at any step and pick up later.</p>
      <ol class="steps" data-reveal>
        <li><h3>Connect Microsoft 365</h3><p>Sign in once as a Global Administrator. Argus creates its app and certificate, then continues on its own.</p></li>
        <li><h3>Send a test email</h3><p>Pick the mailbox reports come from and check one arrives.</p></li>
        <li><h3>Turn on reports</h3><p>Start with four reports most admins want: <a href="/catalog#item-risky-users">Risky Users</a> daily, then <a href="/catalog#item-app-secrets-expiry">expiring app secrets</a>, MFA coverage and licence use weekly. The first one runs right away.</p></li>
      </ol>
    </div>
  </section>
  <section class="section alt" id="trust" aria-labelledby="trust-h">
    <div class="wrap">
      <p class="eyebrow">${icon('lock')} Why trust it</p>
      <h2 id="trust-h">Quiet by default. Careful when it acts.</h2>
      <div class="promises" data-reveal>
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
  <section class="section community" id="community" aria-labelledby="community-h">
    <div class="wrap" data-reveal>
      <h2 id="community-h">Argus Community</h2>
      <p class="lede">Which apps have no owner? Which devices stopped syncing? Explore checks written by Microsoft 365 admins, or share a report your team relies on.</p>
      <img src="/assets/argus-community.webp" width="2400" height="1260" loading="lazy" alt="">
      <div class="community-links">
        <a class="btn" href="/catalog#community">Browse community reports ${icon('arrow')}</a>
        <a class="btn" href="/reporting#community">Write your own</a>
      </div>
    </div>
  </section>
  <section class="brand-panel" id="closing" aria-labelledby="final-h">
    ${mark('panel-mark', true, 'data-reveal')}
    <div class="wrap" data-reveal>
      <h2 id="final-h">Keep an eye on Microsoft 365. Not on another cloud vendor.</h2>
      <p>Get notified only when it counts, and verify every automated fix in Audit before it runs.</p>
      <p class="panel-tags"><span>Open source</span><span aria-hidden="true">·</span><span>One Docker container</span><span aria-hidden="true">·</span><span>Less clicking, more coffee</span></p>
      <a class="btn ghost" href="/security#permissions">Review the permissions ${icon('arrow')}</a>
    </div>
  </section>
</main>`;
