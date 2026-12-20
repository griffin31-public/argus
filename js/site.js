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
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  mode.addEventListener('click', () => {
    const next = mode.getAttribute('aria-pressed') === 'true' ? 'light' : 'dark';
    // Cross-fade the theme where the browser supports view transitions.
    if (document.startViewTransition && !still.matches) document.startViewTransition(() => setMode(next));
    else setMode(next);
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
  const jump = /** @type {HTMLDetailsElement} */ (nav.querySelector('.jump'));
  nav.addEventListener('click', e => {
    if (e.target instanceof Element && e.target.closest('a')) { jump.open = false; menu(false); }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && jump.open) {
      jump.open = false;
      jump.querySelector('summary')?.focus();
      return;
    }
    if (event.key === 'Escape' && nav.classList.contains('open')) {
      menu(false);
      toggle.focus();
    }
  });
  for (const event of ['click','focusin']) {
    document.addEventListener(event, e => {
      if (e.target instanceof Node && !jump.contains(e.target)) jump.open = false;
      if (e.target instanceof Node && !nav.contains(e.target) && !toggle.contains(e.target)) menu(false);
    });
  }
  matchMedia('(max-width: 1000px)').addEventListener('change', () => menu(false));
  root.classList.add('enhanced');

  // Keep native fragment navigation and modified clicks. LAN HTTP may lack Clipboard API.
  let dismiss = 0;
  const notice = document.createElement('span');
  notice.className = 'link-notice';
  notice.setAttribute('role', 'status');
  document.body.append(notice);
  for (const link of /** @type {NodeListOf<HTMLAnchorElement>} */ (document.querySelectorAll('.permalink'))) {
    link.title = 'Copy link to this section';
    link.addEventListener('click', async event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      try {
        if (navigator.clipboard) await navigator.clipboard.writeText(link.href);
        else {
          const field = document.createElement('textarea');
          field.className = 'sr-only';
          field.value = link.href;
          document.body.append(field);
          try { field.select(); if (!document.execCommand('copy')) return; }
          finally { field.remove(); link.focus({preventScroll:true}); }
        }
      } catch { return; }
      window.clearTimeout(dismiss);
      document.querySelector('.permalink.copied')?.classList.remove('copied');
      link.classList.add('copied');
      notice.textContent = 'Link copied';
      dismiss = window.setTimeout(() => { link.classList.remove('copied'); notice.textContent = ''; }, 1600);
    });
  }

  // Install options: WAI-ARIA tabs. Without JavaScript every panel stays visible.
  for (const list of document.querySelectorAll('.install-tabs [role=tablist]')) {
    const tabs = /** @type {HTMLButtonElement[]} */ (Array.from(list.querySelectorAll('[role=tab]')));
    const box = list.closest('.install-tabs');
    /** @param {HTMLButtonElement} tab @param {boolean} focus */
    const select = (tab, focus) => {
      for (const t of tabs) {
        const on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        required(t.getAttribute('aria-controls') || '').hidden = !on;
      }
      if (focus) tab.focus();
    };
    tabs.forEach((tab, i) => {
      // Fade only panels a reader switches to, not the first one on load.
      tab.addEventListener('click', () => { box?.classList.add('switched'); select(tab, false); });
      tab.addEventListener('keydown', event => {
        /** @type {Record<string, number>} */
        const keys = {ArrowRight: i + 1, ArrowLeft: i - 1 + tabs.length, Home: 0, End: tabs.length - 1};
        if (!(event.key in keys)) return;
        event.preventDefault();
        box?.classList.add('switched');
        select(tabs[keys[event.key] % tabs.length], true);
      });
    });
    select(tabs[0], false);
    box?.setAttribute('data-ready', '');
  }

  for (const copy of /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-copy]'))) {
    copy.addEventListener('click', async () => {
      const id = copy.dataset.copy || '';
      const block = required(id);
      const status = required(`${id}-live`);
      try {
        await navigator.clipboard.writeText(block.textContent);
        status.textContent = 'Copied.';
      } catch {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(block);
        block.focus();
        selection?.removeAllRanges();
        selection?.addRange(range);
        status.textContent = 'Selected. Use your device’s Copy action.';
      }
    });
  }

  // Motion (css/site.css): children of [data-reveal] that start below the fold fade up as they enter,
  // and the footer cup steams only while it is on screen. Nothing is hidden without JavaScript.
  if (!still.matches && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      // Stagger siblings that enter together; each group starts at once.
      const order = new Map();
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const node = /** @type {HTMLElement|SVGElement} */ (entry.target);
        const i = order.get(node.parentNode) || 0;
        order.set(node.parentNode, i + 1);
        node.style.setProperty('--d', `${i * 90}ms`);
        node.classList.add('in');
        io.unobserve(node);
      }
    }, {rootMargin: '0px 0px -8% 0px'});
    for (const node of document.querySelectorAll('[data-reveal] > *')) {
      if (node.getBoundingClientRect().top > innerHeight) { node.classList.add('wait'); io.observe(node); }
    }
    const cup = document.querySelector('.powered .cup');
    if (cup) new IntersectionObserver(entries => cup.classList.toggle('live', entries.some(e => e.isIntersecting))).observe(cup);
  }

  const query = /** @type {HTMLInputElement} */ (document.getElementById('query'));
  const buttons = /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-type]'));
  const rows = /** @type {HTMLElement[]} */ (Array.from(document.querySelectorAll('.item')));
  const more = query && required('more');
  const reset = query && required('reset');
  const status = query && required('result-count');
  // 24 fills two, three or four columns evenly.
  const chunk = 24;
  let type = 'all';
  let limit = chunk;
  function filter(restart = true) {
    if (restart) limit = chunk;
    const text = query.value.trim().toLowerCase();
    const matches = rows.filter(row => (type === 'all' || row.dataset.kind === type || (type === 'community' && row.dataset.community === 'true')) &&
      text.split(/\s+/).every(word => `${row.id} ${row.textContent} ${row.dataset.search}`.toLowerCase().includes(word)));
    const shown = matches.slice(0, limit);
    for (const row of rows) row.hidden = !shown.includes(row);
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
    for (const btn of document.querySelectorAll('button[data-term]')) {
      btn.addEventListener('click', () => { query.value = btn.textContent || ''; filter(); });
    }
    for (const button of buttons) button.addEventListener('click', () => { type = button.dataset.type || 'all'; filter(); });
    reset.addEventListener('click', () => {
      type = 'all'; query.value = ''; filter(); query.focus();
    });
    more.addEventListener('click', () => {
      const offset = limit;
      limit += chunk;
      const added = filter(false)[offset];
      added?.querySelector('a')?.focus();
    });
    // "/" jumps to search, unless the reader is already typing somewhere.
    document.addEventListener('keydown', event => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      if (document.activeElement?.matches('input, textarea, select, [contenteditable]')) return;
      event.preventDefault();
      query.focus();
    });
    filter();
  }
  // Reveal deep-linked catalog cards and disclosures, even when a previous filter excluded the item.
  function reveal() {
    const id = location.hash.slice(1);
    if (location.pathname === '/') {
      if (/^item-[a-z0-9-]+$/.test(id)) { location.replace('/catalog#' + id); return; }
      if (/^qs[1-3]$/.test(id)) { location.replace('/install#' + (id === 'qs1' ? 'quick-start' : id)); return; }
    }
    if ((id === 'automations' || id === 'community') && query) {
      type = id === 'community' ? 'community' : 'action'; query.value = ''; filter();
    }
    document.querySelectorAll('.rail a').forEach(link => {
      if (link.getAttribute('href') === location.hash) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
    const target = document.getElementById(id);
    if (target?.classList.contains('item') && query) {
      query.value = ''; type = 'all'; limit = Math.max(chunk, rows.indexOf(target)+1); filter(false);
      target.querySelector('a')?.focus({preventScroll:true});
      target.scrollIntoView({block:'start'});
      return;
    }
    if (!(target instanceof HTMLDetailsElement)) return;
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
