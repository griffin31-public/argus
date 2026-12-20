import {execFileSync} from 'node:child_process';

/** @param {...string} args */
const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trim();
const ref = git('rev-parse','--verify','--end-of-options',`${process.argv[2] || 'origin/dev'}^{commit}`);
const reports = [];
const automations = [];
const ids = new Set();
const files = git('ls-tree','-r','--name-only',ref,'community-reports','reports','automations');
for (const path of files.split('\n').filter(name=>/^[^/]+\/[^/]+\.yaml$/.test(name))) {
  const data = /** @type {{id:string,title:string,summary:string,category:string,permissions:string[],license?:string,prerequisites?:string[],schedule:string,riskLevel?:string,metrics?:string[],severity?:string,author?:string,product?:string,service?:string,params?:{label:string}[]}} */ (Bun.YAML.parse(git('show',`${ref}:${path}`)));
  const {id,title,summary,category,permissions,license,prerequisites,schedule,riskLevel,metrics,severity,author} = data;
  if (!/^[a-z0-9-]+$/.test(id) || !path.endsWith(`/${id}.yaml`) || ids.has(id) || !title || !summary || !Array.isArray(permissions)) throw Error(path);
  ids.add(id);
  const item = {id,path,title,summary,category,service:data.product || data.service,permissions,license,prerequisites,schedule,riskLevel,metrics,severity,author};
  if (path.startsWith('community-reports/')) {
    const md = git('show',`${ref}:community-reports/${id}.md`);
    const sections = Object.fromEntries(md.split(/^## +/m).slice(1).map(block=>{
      const [heading,...body] = block.split('\n');
      return [heading.trim(),body.join('\n').trim()];
    }));
    if (!author || !sections['What it finds'] || !sections['Why it matters'] || !sections['How to fix']) throw Error(`Incomplete guide: ${id}`);
    reports.push({...item,guide:sections});
  } else if (path.startsWith('automations/')) {
    automations.push({...item,checks:(data.params || []).map(param=>param.label).filter(Boolean)});
  } else reports.push(item);
}
if (!reports.length || !automations.length) throw Error('Empty catalog');
await Bun.write('tools/catalog.json',JSON.stringify({ref,reports,automations},null,2)+'\n');
console.log(ref,reports.length,'reports,',automations.length,'automations');