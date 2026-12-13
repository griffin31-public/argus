import {home} from './home.js';
import {guides, guidePage} from './guides.js';
import {inventory, entriesById, chips} from './catalog.js';
import {topics} from './topics.js';
import {esc} from './shell.js';
import {page, origin} from './shell.js';
import {routes} from './site.js';

export function discovery() {
  const entries = [...routes.keys()].sort().map(path => `  <url><loc>${origin}${path}</loc></url>`);
  return {
    'robots.txt': `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`,
    'sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`,
  };
}
import {changelog} from './changelog.js';
import {notFound} from './not-found.js';

function topicPages() {
  return Object.fromEntries(topics.map(t=>{
    const item = entriesById.get(t.id);
    const related = topics.find(v=>v.id===t.related);
    if (!item || !related) throw Error(t.id);
    const report = t.kind==='reports';
    const body = `<main id="main"><section class="page-head"><div class="wrap">
      <nav aria-label="Breadcrumb"><a href="/">Argus</a> / <a href="/catalog">Catalog</a> / ${report?'Report':'Automation'}</nav>
      <h1>${esc(t.title)}</h1><p class="lede">${esc(t.summary)}</p></div></section>
      <article class="section wrap prose">
        <h2>What Argus checks</h2><p>${esc(t.rule)}</p>
        <h2>${report?'Reading the results':'Before enforcement'}</h2><p>${esc(t.result)}</p>
        <h2>Microsoft Graph permissions</h2>${chips(item.permissions || [])}
        <p><a href="/security#${report?'permissions':'automation'}">Review ${report?'reporting':'automation'} permissions</a></p>
        <h2>Set up in Argus</h2><p>Open <a href="/catalog#item-${t.id}">${esc(item.title)}</a> in the catalog. ${esc(t.setup)}</p>
        <p>${report?'<a href="/reporting#rules">Choose when to send email</a>':'<a href="/automations#audit">Run an audit first</a>'}</p>
        <h2>Related guide</h2><p><a href="${related.path}">${esc(related.title)}</a></p>
      </article></main>`;
    const schema = {'@context':'https://schema.org','@graph':[
      {'@type':'TechArticle',headline:t.title,description:t.summary,url:origin+t.path,publisher:{'@type':'Organization',name:'Griffin31',url:'https://www.griffin31.com/'}},
      {'@type':'BreadcrumbList',itemListElement:[['Argus','/'],['Catalog','/catalog'],[t.title,t.path]].map(([name,path],i)=>({'@type':'ListItem',position:i+1,name,item:origin+path}))},
    ]};
    return [t.path.slice(1)+'.html',page(t.path,t.title+' · Argus',t.summary,body,{schema})];
  }));
}

export async function pages() {
  /** @param {string} name */
  const read = name => Bun.file(`tools/${name}-body.html`).text();
  return {
    ...topicPages(),
    ...Object.fromEntries(guides.map((g,i)=>[`${g.slug}.html`,page('/'+g.slug, `${g.title} · Argus`, g.description, guidePage(g,i))])),
    'catalog.html': page('/catalog','Microsoft 365 report and automation catalog · Argus','Browse Microsoft 365 checks and automation policies. See permissions, prerequisites and risk before you start.',inventory),
    'index.html': page('/', 'Argus: self-hosted Microsoft 365 reporting and automation',
      'Scheduled Microsoft 365 checks that email your team only when something needs attention, plus audit-first automations. Self-hosted and open source.', home,
      {schema: {
        '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'Argus', url: 'https://argus.griffin31.com/',
        description: 'Self-hosted reporting and automation for Microsoft 365.', applicationCategory: 'BusinessApplication',
        license: 'https://opensource.org/licenses/MIT', isAccessibleForFree: true,
        publisher: {'@type': 'Organization', name: 'Griffin31', url: 'https://www.griffin31.com/'},
      }}),
    'why-argus.html': page('/why-argus', 'Why Argus? The name and the team behind the project',
      'Learn how Argus got its name and how Griffin31 maintains the open-source Microsoft 365 reporting and automation project.', await read('why-argus')),
    'disclaimer.html': page('/disclaimer', 'Disclaimer, MIT license and data handling · Argus',
      'Argus is provided as is, without warranty. Read the licence, tenant responsibilities and data-handling considerations.', await read('disclaimer')),
    'changelog.html': page('/changelog', 'Argus release notes and upcoming changes',
      'What changed in the latest Argus releases, and what’s coming next.', await changelog()),
    // Azure Static Web Apps serves 404.html for unknown paths (staticwebapp.config.json); so does the local preview.
    '404.html': page('/404', 'Page not found · Argus', 'This page doesn’t exist, or it was moved or deleted.', notFound, {notFound: true}),
  };
}

if (import.meta.main) {
  const output = await pages();
  for (const [path, html] of Object.entries({...output,...discovery()})) await Bun.write(path, html);
  console.log(`Rendered ${Object.keys(output).length} HTML files.`);
}
