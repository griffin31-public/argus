import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { GRAPH_ROUTES, GRAPH_WRITE_ROUTES, type GraphApiFields } from "@/plugins/graph-schema/routes";

/**
 * `bun run graph:fields`: reads the Graph type files from `@microsoft/microsoft-graph-types`
 * (v1.0) and `@microsoft/microsoft-graph-types-beta`, and writes, for every type in
 * `src/plugins/graph-schema/routes.ts`, its fields (own and inherited) and the kind of value
 * each takes to `graph-fields.generated.json`. Run it after a package bump or after adding
 * a route.
 *
 * A field's kind is `string`, `boolean`, `number`, `array`, `object` (another Graph type),
 * `any`, or `enum:<Name>` with the allowed values under `enums`.
 */
const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "src", "plugins", "graph-schema", "graph-fields.generated.json");
const PACKAGES = { "v1.0": "microsoft-graph-types", beta: "microsoft-graph-types-beta" } as const;

interface TypeInfo {
  fields: Map<string, ts.TypeNode | undefined>;
  bases: string[];
  ns: string;
}

/** Sorts entries by key in code-unit order, so the JSON stays stable across machines. */
const byKey = ([a]: [string, unknown], [b]: [string, unknown]) => (a < b ? -1 : a > b ? 1 : 0);

function readApi(pkg: string, names: string[], required: boolean): GraphApiFields {
  const dts = join(ROOT, "node_modules", "@microsoft", pkg, "microsoft-graph.d.ts");
  if (!existsSync(dts)) throw new Error(`${dts} is missing: run bun install`);
  const source = ts.createSourceFile(dts, readFileSync(dts, "utf8"), ts.ScriptTarget.Latest, false);
  const interfaces = new Map<string, TypeInfo>();
  const aliases = new Map<string, { node: ts.TypeNode; ns: string }>();
  const qualify = (text: string, ns: string) => {
    const bare = text.replace(/^microsoftgraph(beta)?\./, "");
    return bare.includes(".") || !ns ? bare : `${ns}.${bare}`;
  };

  function visit(node: ts.Node, ns: string) {
    if (ts.isModuleDeclaration(node) && node.body) {
      const name = ns ? `${ns}.${node.name.getText(source)}` : node.name.getText(source);
      // `namespace Partners.Billing` nests module declarations: recurse with the longer name.
      if (ts.isModuleDeclaration(node.body)) return visit(node.body, name);
      if (ts.isModuleBlock(node.body)) node.body.statements.forEach((s) => visit(s, name));
      return;
    }
    if (ts.isInterfaceDeclaration(node)) {
      const name = ns ? `${ns}.${node.name.text}` : node.name.text;
      const fields = new Map<string, ts.TypeNode | undefined>();
      for (const m of node.members.filter(ts.isPropertySignature)) {
        const field = m.name.getText(source).replace(/^["']|["']$/g, "");
        if (!field.startsWith("@odata")) fields.set(field, m.type);
      }
      const bases = (node.heritageClauses ?? []).flatMap((h) => h.types.map((t) => qualify(t.expression.getText(source), ns)));
      interfaces.set(name, { fields, bases, ns });
    }
    if (ts.isTypeAliasDeclaration(node)) aliases.set(ns ? `${ns}.${node.name.text}` : node.name.text, { node: node.type, ns });
  }
  source.statements.forEach((s) => visit(s, ""));

  /** A name as written inside namespace `ns`: the namespaced type if there is one, else the top-level one. */
  const lookup = <T>(map: Map<string, T>, text: string, ns: string): [string, T] | undefined => {
    const bare = text.replace(/^microsoftgraph(beta)?\./, "");
    for (const name of [qualify(bare, ns), bare, bare.split(".").pop() ?? bare]) {
      const hit = map.get(name);
      if (hit) return [name, hit];
    }
    return undefined;
  };

  const enums: Record<string, string[]> = {};
  function kindOf(node: ts.TypeNode | undefined, ns: string): string {
    if (!node) return "any";
    if (ts.isParenthesizedTypeNode(node)) return kindOf(node.type, ns);
    if (ts.isArrayTypeNode(node)) return "array";
    if (ts.isUnionTypeNode(node)) {
      const parts = node.types.filter((t) => !(ts.isLiteralTypeNode(t) && t.literal.kind === ts.SyntaxKind.NullKeyword));
      if (parts.length === 1) return kindOf(parts[0], ns);
      if (parts.every((t) => ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal))) return "string";
      return "any";
    }
    if (ts.isLiteralTypeNode(node)) return ts.isStringLiteral(node.literal) ? "string" : "any";
    switch (node.kind) {
      case ts.SyntaxKind.StringKeyword:
        return "string";
      case ts.SyntaxKind.BooleanKeyword:
        return "boolean";
      case ts.SyntaxKind.NumberKeyword:
        return "number";
    }
    if (ts.isTypeReferenceNode(node)) {
      const ref = node.typeName.getText(source);
      if (ref === "NullableOption" && node.typeArguments?.[0]) return kindOf(node.typeArguments[0], ns);
      const alias = lookup(aliases, ref, ns);
      if (alias) {
        const [name, { node: target, ns: aliasNs }] = alias;
        if (ts.isUnionTypeNode(target) && target.types.every((t) => ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal))) {
          enums[name] = target.types.map((t) => ((t as ts.LiteralTypeNode).literal as ts.StringLiteral).text);
          return `enum:${name}`;
        }
        return kindOf(target, aliasNs);
      }
      if (lookup(interfaces, ref, ns)) return "object";
    }
    return "any";
  }

  function allFields(name: string, seen = new Set<string>()): [string, string][] {
    if (seen.has(name)) return [];
    seen.add(name);
    const hit = lookup(interfaces, name, "");
    if (!hit) throw new Error(`Graph type ${name} is not in ${pkg}`);
    const [, it] = hit;
    return [...[...it.fields].map(([f, node]): [string, string] => [f, kindOf(node, it.ns)]), ...it.bases.flatMap((b) => allFields(b, seen))];
  }

  const types: GraphApiFields["types"] = {};
  for (const name of names) {
    if (!required && !lookup(interfaces, name, "")) continue;
    // Own fields first: a type's own field wins over an inherited one with the same name.
    const fields: Record<string, string> = {};
    for (const [f, kind] of allFields(name)) if (!(f in fields)) fields[f] = kind;
    types[name] = Object.fromEntries(Object.entries(fields).sort(byKey));
  }
  const used = new Set(Object.values(types).flatMap((t) => Object.values(t).filter((k) => k.startsWith("enum:")).map((k) => k.slice(5))));
  return { types, enums: Object.fromEntries(Object.entries(enums).filter(([n]) => used.has(n)).sort(byKey)) };
}

const names = [...new Set([...GRAPH_ROUTES, ...GRAPH_WRITE_ROUTES].flatMap((r) => r.types ?? []))].sort();
const out = {
  "v1.0": readApi(PACKAGES["v1.0"], names, true),
  // Beta types for reads with `api: beta`; a type that beta lacks is left out.
  beta: readApi(PACKAGES.beta, names, false),
};
writeFileSync(OUT, `${JSON.stringify(out, null, 2)}\n`);
console.log(`[graph:fields] ${Object.keys(out["v1.0"].types).length} v1.0 and ${Object.keys(out.beta.types).length} beta Graph types written to ${OUT}`);
