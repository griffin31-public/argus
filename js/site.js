// All product content, navigation and native disclosures work without JavaScript.
(() => {
  const root = document.documentElement;
  /** @param {string} id */
  function required(id) {
    const node = document.getElementById(id);
    if (!node) throw Error(`Missing element: ${id}`);
    return node;
  }
  const mode = required('mode');
  const system = matchMedia('(prefers-color-scheme: dark)');
  /** @param {string|null} value */
  function setMode(value) {
    if (value === 'light' || value === 'dark') root.dataset.mode = value;
    const dark = root.dataset.mode ? root.dataset.mode === 'dark' : system.matches;
    mode.setAttribute('aria-pressed', String(dark));
    mode.title = dark ? 'Use light mode' : 'Use dark mode';
  }
  let preference = null;
  try { preference = localStorage.getItem('argus-site-mode'); } catch { /* Storage is optional. */ }
  setMode(preference);
  system.addEventListener('change', () => setMode(null));
  mode.addEventListener('click', () => {
    const next = mode.getAttribute('aria-pressed') === 'true' ? 'light' : 'dark';
    setMode(next);
    try { localStorage.setItem('argus-site-mode', next); } catch { /* Session-only toggle. */ }
  });

  const nav = required('nav-links');
  const toggle = /** @type {HTMLButtonElement} */ (document.querySelector('.nav-toggle'));
  const firstLink = /** @type {HTMLAnchorElement} */ (nav.querySelector('a'));
  /** @param {boolean} open */
  function menu(open) {
    toggle.setAttribute('aria-expanded', String(open));
    nav.classList.toggle('open', open);
    if (open) firstLink.focus({preventScroll: true});
  }
  toggle.addEventListener('click', () => menu(!nav.classList.contains('open')));
  nav.addEventListener('click', () => menu(false));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && nav.classList.contains('open')) {
      menu(false);
      toggle.focus();
    }
  });
  for (const event of ['click','focusin']) {
    document.addEventListener(event, e => {
      if (e.target instanceof Node && !nav.contains(e.target) && !toggle.contains(e.target)) menu(false);
    });
  }
  matchMedia('(max-width: 1000px)').addEventListener('change', () => menu(false));
  root.classList.add('enhanced');

  const copy = /** @type {HTMLButtonElement} */ (document.querySelector('[data-copy]'));
  copy?.addEventListener('click', async () => {
    const block = required(copy.dataset.copy || 'qs1');
    const status = required('copy-live');
    try {
      await navigator.clipboard.writeText(block.textContent);
      status.textContent = 'Commands copied.';
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(block);
      block.focus();
      selection?.removeAllRanges();
      selection?.addRange(range);
      status.textContent = 'Commands selected. Use your device’s Copy action.';
    }
  });

  const demo = document.getElementById('rule-example');
  if (demo) {
    const maintenance = /** @type {HTMLInputElement} */ (required('maintenance'));
    const verdict = required('verdict');
    const reason = required('reason');
    // A local illustration of count_gt and the maintenance override. No tenant access.
    const decide = () => {
      const selected = /** @type {HTMLInputElement} */ (demo.querySelector('input[name=found]:checked'));
      const count = Number(selected.value);
      const muted = maintenance.checked;
      const send = count > 2 && !muted;
      verdict.textContent = muted ? 'Email muted' : send ? 'Send the report' : 'Keep the inbox quiet';
      reason.textContent = muted ? 'The check still runs. The maintenance window takes priority.' : send
        ? `${count} is above 2. The recipient group gets the report.`
        : `${count} is not above 2. The run is recorded in Activity.`;
      demo.dataset.outcome = send ? 'send' : 'quiet';
    };
    demo.addEventListener('change', decide);
    decide();
  }

  const query = /** @type {HTMLInputElement} */ (document.getElementById('query'));
  const buttons = /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-type]'));
  const rows = /** @type {HTMLDetailsElement[]} */ (Array.from(document.querySelectorAll('.item')));
  const more = query && required('more');
  const reset = query && required('reset');
  const status = query && required('result-count');
  const chunk = 6;
  let type = 'all';
  let limit = chunk;
  function filter(restart = true) {
    if (restart) limit = chunk;
    const text = query.value.trim().toLowerCase();
    const matches = rows.filter(row => (type === 'all' || row.dataset.kind === type) &&
      `${row.id} ${row.textContent}`.toLowerCase().includes(text));
    const shown = matches.slice(0, limit);
    for (const row of rows) {
      row.hidden = !shown.includes(row);
      if (row.hidden) row.open = false;
    }
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.type === type));
    more.hidden = matches.length <= limit;
    more.textContent = `Show ${Math.min(chunk, matches.length - shown.length)} more`;
    reset.hidden = type === 'all' && !text;
    status.textContent = !matches.length ? 'No matches. Try another term.' : `Showing ${shown.length} of ${matches.length}`;
    return shown;
  }
  if (query) {
    query.value = '';
    query.addEventListener('input', () => filter());
    for (const button of buttons) button.addEventListener('click', () => { type = button.dataset.type || 'all'; filter(); });
    reset.addEventListener('click', () => {
      type = 'all'; query.value = ''; filter(); query.focus();
    });
    more.addEventListener('click', () => {
      const offset = limit;
      limit += chunk;
      const added = filter(false)[offset];
      added?.querySelector('summary')?.focus();
    });
    filter();
  }
  // Reveal deep-linked disclosures even when a previous filter excluded the item.
  function reveal() {
    const id = location.hash.slice(1);
    if (location.pathname === '/') {
      if (/^item-[a-z0-9-]+$/.test(id)) { location.replace('/catalog#' + id); return; }
      if (/^qs[1-3]$/.test(id)) { location.replace('/install#' + id); return; }
    }
    if (id === 'automations' && query) {
      type = 'action'; query.value = ''; filter();
    }
    document.querySelectorAll('.rail a').forEach(link => {
      if (link.getAttribute('href') === location.hash) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
    const target = document.getElementById(id);
    if (!(target instanceof HTMLDetailsElement)) return;
    if (target.classList.contains('item')) {
      query.value = ''; type = 'all'; limit = Math.max(chunk, rows.indexOf(target)+1); filter(false);
    }
    target.open = true;
    target.querySelector('summary')?.focus({preventScroll:true});
    target.scrollIntoView({block:'start'});
  }
  window.addEventListener('hashchange', reveal);
  document.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest('a');
    if (link && link.pathname === location.pathname && link.hash && link.hash === location.hash) reveal();
  });
  reveal();
})();
