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

// The words the app uses for the same facts, so a reader who comes from its catalog recognises them.
const sources = {'graph-v1':'Microsoft Graph v1.0','graph-beta':'Microsoft Graph beta','usage-csv':'Microsoft 365 usage reports (CSV)'};
const risks = {high:'High: big changes',medium:'Medium: some changes',low:'Low: small changes'};
// Permissions that let an app give itself more access (TIER0_PERMISSIONS in src/lib/tier0-permissions.ts).
const takeover = ['Application.ReadWrite.All','AppRoleAssignment.ReadWrite.All','RoleManagement.ReadWrite.Directory','Directory.ReadWrite.All'];

/** @typedef {{key: string, label: string, type: string, description: string, required?: boolean, defaultValue?: unknown, options?: {value: string, label: string}[]}} Param */

/** @param {Param} param */
function defaultOf({defaultValue:value,options,required}) {
  if (Array.isArray(value) && value.length) {
    const list = chips(value.map(String));
    if (value.length>4) return `<details><summary>Show the ${value.length} default values</summary>${list}</details>`;
    return `<span>Default</span> ${list}`;
  }
  if (typeof value==='boolean') return `<span>Default</span> ${value ? 'On' : 'Off'}`;
  if (value===undefined || value===null || value==='' || Array.isArray(value)) return `<span>Default</span> ${required ? 'None, you must set it' : 'Empty'}`;
  return `<span>Default</span> ${esc(options?.find(o=>o.value===value)?.label || String(value))}`;
}

/** @param {Param[]} params */
const settings = params => `<section class="settings"><h2>Settings</h2>${params.map(param=>`
        <div class="setting"><h3>${esc(param.label)}</h3><p>${esc(param.description)}</p>
          ${param.options ? `<p>Choices: ${param.options.map(o=>esc(o.label)).join(' · ')}</p>` : ''}
          <div class="default">${defaultOf(param)}</div></div>`).join('')}
      </section>`;

/** @param {string[]} protects */
function protection(protects) {
  const list = '<a href="/automations#limits">Settings → Protected accounts</a>';
  if (protects.includes('breakGlass')) return `<p>Uses the emergency (break-glass) entries of ${list} when its own break-glass setting is empty.</p>`;
  if (protects.length) return `<p>Never changes the ${protects.includes('users') ? 'users and groups' : 'apps'} on ${list}.</p>`;
  return '';
}

function topicPages() {
  return Object.fromEntries(topics.map(t=>{
    const {item,extra,explanation} = t;
    const report = t.kind==='reports';
    const guide = 'guide' in item ? item.guide : null;
    const automation = 'params' in item ? item : null;
    // Reports and the automations based on them link to each other, as in the app.
    const paired = topics.filter(v=>automation ? v.id===automation.pairedReport : 'pairedReport' in v.item && v.item.pairedReport===t.id);
    const related = extra && !paired.some(v=>v.id===extra.related) && topics.find(v=>v.id===extra.related);
    const metrics = 'metrics' in item ? item.metrics : null;
    const strong = report ? [] : item.permissions.filter(p=>takeover.includes(p));
    const facts = [ ['Name in Argus',t.title===item.title ? null : item.title],['Service',item.service],['Category',item.category.replaceAll('-',' ')],
      ['severity' in item?'Severity':'Risk level','severity' in item?item.severity:automation?risks[/** @type {keyof typeof risks} */ (automation.riskLevel)]:null],
      ['Licence and prerequisites',('license' in item && item.license) || ('prerequisites' in item && item.prerequisites?.join(' · ')) || 'No specific licence listed'],
      ['Recommended schedule',item.schedule],
      ['Recommended mode',automation && (automation.recommendedMode==='enforce' ? 'Enforce, after an audit' : 'Audit')],
      ['Data source',sources[/** @type {keyof typeof sources} */ (item.dataSource)]],
      ['Compares with last run','comparesRuns' in item ? item.comparesRuns ? 'Yes, emails what changed' : 'No, a snapshot each time' : null],
      ['Status','maturity' in item && item.maturity==='preview' ? 'Preview' : null],
      ['Version',item.version] ];
    const body = `<main id="main" class="reference"><article class="wrap prose">
      <a class="back" href="/catalog#item-${item.id}">← Back to catalog</a>
      <p class="byline"><span class="badge">${guide?'Community report':report?'Official report':'Automation'}</span>${'author' in item?' by '+esc(item.author):''}</p>
      <h1>${esc(t.title)}</h1><p class="lede">${esc(explanation?.question || t.summary)}</p>
      ${guide ? `<section class="reason"><h2>Why it matters</h2>${markdown(guide['Why it matters'])}</section>
        <section class="steps-list"><h2>What to do</h2>${markdown(guide['How to fix'])}</section>
        <h2>What it finds</h2>${markdown(guide['What it finds'])}` : `
        ${explanation ? `<section class="reason"><h2>Why it matters</h2><p>${esc(explanation.why)}</p></section>
        <section class="steps-list"><h2>What to do</h2><ol>${explanation.steps.map(step=>`<li>${esc(step)}</li>`).join('')}</ol></section>
        <h2>What it finds</h2><p>${esc(item.summary)}</p>` : ''}
        ${!report && extra?`<h2>What it does</h2><p>${esc(item.summary)}</p>`:''}
        ${extra?`<p>${esc(extra.rule)}</p>`:''}
        ${report && extra?`<h2>Reading the results</h2><p>${esc(extra.result)}</p>`:''}`}
      ${'hiddenNames' in item && item.hiddenNames?`<h2>If names look scrambled</h2><p>Microsoft hides user, group and site names in usage reports by default. To see real names, open the Microsoft 365 admin center, go to <strong>Settings → Org settings → Services → Reports</strong> and clear the option that conceals user, group and site names in all reports.</p>`:''}
      ${automation?`<h2>Before enforcement</h2>${extra?`<p>${esc(extra.result)}</p>`:''}
        <p>Audit first. Review the proposed changes before you enforce this policy.</p>${protection(automation.protects)}
        ${strong.length?`<p class="caution"><strong>High-privilege permission.</strong> This automation needs ${strong.map(p=>`<code>${esc(p)}</code>`).join(', ')}. With it, the automation app can give itself or anyone more access. Protect the app like a Global Administrator: use certificate credentials only, a Conditional Access policy for the app and alerts on its sign-ins.</p>`:''}
        ${automation.params.length?settings(automation.params):''}`:''}
      <section class="facts"><h2>${report?'Report':'Automation'} details</h2>
        <dl>${facts.filter(([,v])=>v).map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}<dt>ID</dt><dd class="id"><code>${item.id}</code></dd></dl>
        ${metrics?.length ? `<h3>What it tracks</h3><ul>${metrics.map(d=>`<li>${esc(d)}</li>`).join('')}</ul>`:''}
        <h3>Microsoft Graph permissions</h3>${chips(item.permissions)}
        <p>${report?'Read-only: never changes anything in your tenant.':'Granted to the separate automation app, which can make changes.'}</p>
      </section>
      ${extra?`<h2>Set up in Argus</h2><p>${esc(extra.setup)}</p>`:''}<p><a href="/security#${report?'permissions':'automation'}">Review ${report?'reporting':'automation'} permissions</a></p>
      <p><a class="btn primary" href="${report?'/reporting#starter':'/automations#audit'}">${report?'Schedule this report':'Run an audit first'}</a></p>
      ${paired.length?`<h2>${report?'Can be automated':'Based on this report'}</h2><ul>${paired.map(v=>`<li><a href="${v.path}">${esc(v.title)}</a></li>`).join('')}</ul>`:''}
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
