import {home} from './home.js';
import {guides, guidePage} from './guides.js';
import {inventory, chips} from './catalog.js';
import {topics} from './topics.js';
import {esc} from './shell.js';
import {page, origin} from './shell.js';
import {routes} from './site.js';

import {docker} from './install-tabs.js';
const intro = (await Bun.file('tools/llms-base.txt').text()).replace('{{SOURCE}}', () => docker);
export function discovery() {
  const entries = [...routes.keys()].sort().map(path => `  <url><loc>${origin}${path}</loc></url>`);
  return {
    'llms.txt': intro.trimEnd()+'\n\n## Catalog guides\n\n'+topics.map(t=>`- [${t.title.replace(/[^ -~]/g,' ')}](${origin}${t.path})`).join('\n')+'\n',
    'robots.txt': `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`,
    'sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`,
  };
}
import {changelog} from './changelog.js';
import {notFound} from './not-found.js';

/** @param {string} text */
export function markdown(text) {
  const html = Bun.markdown.html(text.replaceAll('<','&lt;'));
  for (const [tag] of html.matchAll(/<[^>]+>/g)) {
    if (!/^<\/?(p|ul|li|ol|strong|em|code|pre|blockquote|br)>$/.test(tag) &&
        tag !== '</a>' && !/^<a href="(?:https:\/\/(?!github\.com\/)|\/(?!\/)|#)[^"<>]*">$/i.test(tag)) throw Error(`Unsupported report markup: ${tag}`);
  }
  return html;
}

function topicPages() {
  return Object.fromEntries(topics.map(t=>{
    const {item,extra,explanation} = t;
    const report = t.kind==='reports';
    const related = extra && topics.find(v=>v.id===extra.related);
    const guide = 'guide' in item ? item.guide : null;
    const details = 'metrics' in item ? item.metrics : 'checks' in item ? item.checks : [];
    const facts = [ ['Service',item.service],['Category',item.category],
      ['severity' in item?'Severity':'Risk level','severity' in item?item.severity:'riskLevel' in item?item.riskLevel:null],
      ['Licence and prerequisites',('license' in item && item.license) || ('prerequisites' in item && item.prerequisites?.join(' · ')) || 'No specific licence listed'],
      ['Default schedule',item.schedule] ];
    const body = `<main id="main" class="reference"><article class="wrap prose">
      <a class="back" href="/catalog#item-${item.id}">← Back to catalog</a>
      <p class="byline"><span class="badge">${guide?'Community report':report?'Official report':'Automation'}</span>${'author' in item?' by '+esc(item.author):''}</p>
      <h1>${esc(t.title)}</h1><p class="lede">${esc(explanation?.question || t.summary)}</p>
      ${guide ? `<section class="reason"><h2>Why it matters</h2>${markdown(guide['Why it matters'])}</section>
        <section class="steps-list"><h2>What to do</h2>${markdown(guide['How to fix'])}</section>
        <h2>What it finds</h2>${markdown(guide['What it finds'])}` : `
        ${explanation ? `<section class="reason"><h2>Why it matters</h2><p>${esc(explanation.why)}</p></section>
        <section class="steps-list"><h2>What to do</h2><ol>${explanation.steps.map(step=>`<li>${esc(step)}</li>`).join('')}</ol></section>
        <h2>What it finds</h2><p>${esc(item.summary)}</p>` : '<h2>What Argus checks</h2>'}
        ${extra?`<p>${esc(extra.rule)}</p>`:''}
        ${!report && details?.length?`<ul>${details.map(d=>`<li>${esc(d)}</li>`).join('')}</ul>`:''}
        ${extra?`<h2>${report?'Reading the results':'Before enforcement'}</h2><p>${esc(extra.result)}</p>`:''}`}
      <section class="facts"><h2>${report?'Report':'Automation'} details</h2>
        <dl>${facts.filter(([,v])=>v).map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
        ${report && details?.length ? `<h3>Metrics</h3><ul>${details.map(d=>`<li>${esc(d)}</li>`).join('')}</ul>`:''}
        <h3>Microsoft Graph permissions</h3>${chips(item.permissions)}
        <p>${report?'Read-only: never changes anything in your tenant.':'Audit first. Review the proposed changes before you enforce this policy.'}</p>
      </section>
      ${extra?`<h2>Set up in Argus</h2><p>${esc(extra.setup)}</p><p><a href="/security#${report?'permissions':'automation'}">Review ${report?'reporting':'automation'} permissions</a></p>`:''}
      <p><a class="btn primary" href="${report?'/reporting#starter':'/automations#audit'}">${report?'Schedule this report':'Run an audit first'}</a></p>
      ${related?`<h2>Related guide</h2><p><a href="${related.path}">${esc(related.title)}</a></p>`:''}
      ${guide?.Notes?`<h2>Notes</h2>${markdown(guide.Notes)}`:''}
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
    'changelog.html': page('/changelog', 'Argus release notes and upgrade guidance',
      'What changed in Argus and what to check before upgrading.', await changelog()),
    // Azure Static Web Apps serves 404.html for unknown paths (staticwebapp.config.json); so does the local preview.
    '404.html': page('/404', 'Page not found · Argus', 'This page doesn’t exist, or it was moved or deleted.', notFound, {notFound: true}),
  };
}

if (import.meta.main) {
  const output = await pages();
  for (const [path, html] of Object.entries({...output,...discovery()})) await Bun.write(path, html);
  console.log(`Rendered ${Object.keys(output).length} HTML files.`);
}
