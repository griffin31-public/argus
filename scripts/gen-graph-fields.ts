import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { GRAPH_ROUTES } from "@/plugins/graph-schema/routes";

/**
 * `bun run graph:fields`: reads the Graph type file from `@microsoft/microsoft-graph-types`
 * and writes, for every type in `src/plugins/graph-schema/routes.ts`, its field names
 * (own and inherited) to `graph-fields.generated.json`. Run it after a package bump or
 * after adding a route.
 */
const DTS = join(import.meta.dir, "..", "node_modules", "@microsoft", "microsoft-graph-types", "microsoft-graph.d.ts");
const OUT = join(import.meta.dir, "..", "src", "plugins", "graph-schema", "graph-fields.generated.json");

const source = ts.createSourceFile(DTS, readFileSync(DTS, "utf8"), ts.ScriptTarget.Latest, false);
const interfaces = new Map<string, { fields: string[]; bases: string[] }>();

function visit(node: ts.Node, ns: string) {
  if (ts.isModuleDeclaration(node) && node.body) {
    const name = ns ? `${ns}.${node.name.getText(source)}` : node.name.getText(source);
    let body: ts.Node | undefined = node.body;
    let full = name;
    // `namespace Partners.Billing` nests module declarations.
    while (body && ts.isModuleDeclaration(body)) {
      full = `${full}.${body.name.getText(source)}`;
      body = body.body;
    }
    if (body && ts.isModuleBlock(body)) body.statements.forEach((s) => visit(s, full));
    return;
  }
  if (ts.isInterfaceDeclaration(node)) {
    const name = ns ? `${ns}.${node.name.text}` : node.name.text;
    const fields = node.members
      .filter(ts.isPropertySignature)
      .map((m) => m.name.getText(source).replace(/^["']|["']$/g, ""))
      .filter((f) => !f.startsWith("@odata"));
    const bases = (node.heritageClauses ?? []).flatMap((h) =>
      h.types.map((t) => {
        const text = t.expression.getText(source).replace(/^microsoftgraph\./, "");
        return text.includes(".") || !ns ? text : `${ns}.${text}`;
      }),
    );
    interfaces.set(name, { fields, bases });
  }
}
source.statements.forEach((s) => visit(s, ""));

function allFields(name: string, seen = new Set<string>()): string[] {
  if (seen.has(name)) return [];
  seen.add(name);
  const it = interfaces.get(name) ?? interfaces.get(name.split(".").pop() ?? "");
  if (!it) throw new Error(`Graph type ${name} is not in microsoft-graph.d.ts`);
  return [...it.fields, ...it.bases.flatMap((b) => allFields(interfaces.has(b) ? b : (b.split(".").pop() ?? b), seen))];
}

const out: Record<string, string[]> = {};
for (const name of [...new Set(GRAPH_ROUTES.flatMap((r) => r.types))].sort()) {
  out[name] = [...new Set(allFields(name))].sort();
}
writeFileSync(OUT, `${JSON.stringify(out, null, 2)}\n`);
console.log(`[graph:fields] ${Object.keys(out).length} Graph types written to ${OUT}`);
