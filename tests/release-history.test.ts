import {expect,test} from "bun:test";
const history=[
 ["v0.5.0","b83497dfcda633e49e8ed2a753ceb5c9b754a2f6",21],
 ["v0.6.0","5e0b20d239e2dc5872e3a7b8187c6ba666c396cd",31],
 ["v0.6.1","008fda93f1824302ca634a121969bc582d039935",32],
 ["v0.6.3","bd2b449c43b6bc31df9c933b50f6df952cf41f6b",32],
 ["v0.7.0","dcbedaa8ce994b18449929b83f4b6b7436cbaa27",40],
 ["v0.7.1","432d90cf87a20354953a14ed9b7ea335f5da8935",40]
] as const;
function git(...a:string[]){const p=Bun.spawnSync(["git",...a]);expect(p.exitCode).toBe(0);return p.stdout.toString().trim()}
for(const [tag,sha,count] of history)test(`archive identity ${tag}`,()=>{
  expect(git("rev-parse",`refs/tags/${tag}^{commit}`)).toBe(sha);
  expect(JSON.parse(git("show",`${sha}:package.json`)).version).toBe(tag.slice(1));
  expect(git("ls-tree","-r","--name-only",sha,"--","drizzle").split("\n").filter(p=>/^drizzle\/\d+_.+\.sql$/.test(p))).toHaveLength(count);
});

test("bridge requires canonical target metadata and exact stock pair",async()=>{
  expect(await Bun.file("src/services/update/compatibility.ts").exists()).toBe(true);
  const {eligible,managed}=await import("../src/services/update/compatibility");
  const route={from:"v1.0.0",to:"v1.2.0",layout:"stock-bind-v2"} as const;
  expect(managed(route.from,route.to)).toBe(false);
  expect(managed(route.from,route.to,[route])).toBe(true);
  expect(managed("v1.0.1",route.to,[route])).toBe(false);
  for(const value of [[],[null],{},[{...route,layout:"volume"}],[route,{}]]){
    expect(await eligible(async()=>Response.json(value),"a".repeat(40),route.from,route.to)).toBe(false);
  }
  for(const resp of [new Response(null,{status:404}),new Response("{")])expect(await eligible(async()=>resp,"a".repeat(40),route.from,route.to)).toBe(false);
  const paths:string[]=[];
  expect(await eligible(async path=>{paths.push(path);return Response.json([route]);},"a".repeat(40),route.from,route.to)).toBe(true);
  expect(paths).toEqual([`contents/release/upgrade-paths.json?ref=${"a".repeat(40)}`]);
});
