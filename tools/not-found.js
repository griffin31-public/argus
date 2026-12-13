import {icon} from './shell.js';

// The app's 404 (src/app/not-found.tsx at ee43860b): the zero is a closed eye.
const closedEye = `<svg class="closed-eye" viewBox="0 0 60 50" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 22c7 10 15 14 26 14s19-4 26-14"/><path d="M14 31l-4 6M23 35l-2 7M37 35l2 7M46 31l4 6"/></svg>`;

export const notFound = `<main id="main" class="not-found">
  <div class="wrap">
    <div class="code" role="img" aria-label="404"><span aria-hidden="true">4</span>${closedEye}<span aria-hidden="true">4</span></div>
    <h1>Page not found</h1>
    <p>This page doesn’t exist, or it was moved or deleted.</p>
    <p class="aside">Even Argus can’t see this one.</p>
    <div class="cta"><a class="btn primary" href="/">Go to the homepage ${icon('arrow')}</a><a class="btn" href="/catalog">Browse the catalog</a></div>
  </div>
</main>`;
