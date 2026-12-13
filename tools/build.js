import {pages, discovery} from './pages.js';
for (const [path, text] of Object.entries(discovery())) {
  if (await Bun.file(path).text() !== text) throw Error(`Outdated ${path}: run bun run generate`);
}
import {assets} from './site.js';
import {validate} from './validate.js';

const output = await pages();
const {internal,external} = validate(output);
const css = await Bun.file('css/site.css').text();
for (const [,path] of css.matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
  if (!path.startsWith('/') || !assets.includes(path.slice(1))) throw Error(`Missing CSS asset ${path}`);
}
for (const path of assets) {
  const file = Bun.file(path);
  if (!await file.exists() || !file.size) throw Error(`Missing or empty: ${path}`);
}
for (const [file,html] of Object.entries(output)) {
  if (await Bun.file(file).text() !== html) throw Error(`Outdated ${file}: run bun run generate`);
  await Bun.write(`dist/${file}`,html);
}
for (const path of assets) await Bun.write(`dist/${path}`,Bun.file(path));
console.log(`dist/ · ${Object.keys(output).length} pages, ${assets.length} assets, ${internal} internal links, 0 broken links or missing assets. ${external} unique external links (static checks only).`);
