/**
 * Architecture ratchet guard (v0.9.1+ → v1.0.0).
 *
 * Enforces three invariants across `src/` with zero extra dependencies:
 *  1. No new circular dependency cycles (Tarjan SCCs).
 *  2. No new cross-Piece back-edges (`ORDER[from] < ORDER[to]`).
 *  3. No new runtime value imports of `@/services/*` or `@/db/*` inside `"use client"` files.
 *
 * Existing baseline debt is allowlisted below and shrinks toward 0 as refactoring PRs land.
 * When a tracked violation is fixed, remove its entry here to lock in the improvement.
 *
 * Run: `bun run arch:check`
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import ts from "typescript";

const ROOT = process.cwd();
const SRC_DIR = resolve(ROOT, "src");

type PieceId = "P1" | "P2" | "P3" | "P4" | "P5" | "P6" | "P7";

const ORDER: Record<PieceId, number> = {
  P1: 1, // core-kernel
  P2: 2, // data-store
  P3: 3, // plugin-compiler
  P4: 4, // m365-graph
  P5: 5, // domain-engines
  P6: 6, // runtime-ops
  P7: 7, // web-edge-ui
};

function pieceOf(relPath: string): PieceId {
  if (
    relPath.startsWith("src/config/") ||
    (relPath.startsWith("src/lib/") &&
      relPath !== "src/lib/drift-human.ts" &&
      !relPath.startsWith("src/lib/openapi/")) ||
    relPath === "src/services/vault/crypto.ts" ||
    relPath.startsWith("src/services/tls/")
  ) {
    return "P1";
  }
  if (relPath.startsWith("src/db/") || relPath === "src/services/vault/vault.ts") {
    return "P2";
  }
  if (relPath.startsWith("src/plugins/")) {
    return "P3";
  }
  if (relPath.startsWith("src/services/graph/")) {
    return "P4";
  }
  if (
    relPath.startsWith("src/services/reports/") ||
    relPath.startsWith("src/services/report-engine/") ||
    relPath.startsWith("src/services/automations/") ||
    relPath.startsWith("src/services/drift/") ||
    relPath === "src/lib/drift-human.ts" ||
    relPath.startsWith("src/services/ai/") ||
    relPath.startsWith("src/services/agents/") ||
    relPath.startsWith("src/services/dispatch/") ||
    relPath.startsWith("src/services/alerts/") ||
    relPath.startsWith("src/services/bounce/") ||
    relPath.startsWith("src/services/community/")
  ) {
    return "P5";
  }
  if (relPath.startsWith("src/services/")) {
    return "P6";
  }
  return "P7";
}

// Baseline SCCs from the v0.9.0 audit (sorted file lists joined by " <-> "). Shrink to empty by PR-14.
const KNOWN_SCCS = new Set<string>([
  "src/plugins/declarative.ts <-> src/plugins/yaml-reports.ts",
  "src/services/report-engine/community-email.ts <-> src/services/report-engine/default-template.ts",
  "src/lib/drift-human.ts <-> src/services/drift/baseline.ts <-> src/services/drift/overview.ts",
  "src/services/ai/connections.ts <-> src/services/ai/model.ts",
  "src/services/run-queue.ts <-> src/services/scheduler.ts <-> src/services/worker.ts",
]);

// Baseline cross-Piece back-edges (ORDER[from] < ORDER[to]) from the v0.9.0 audit. Shrink to empty by PR-14.
const KNOWN_BACK_EDGES = new Set<string>([
  "src/db/dao/integrations.ts -> src/services/graph/entra-apps.ts",
  "src/db/dao/maintenance-windows.ts -> src/services/report-engine/maintenance.ts",
  "src/db/dao/webhooks.ts -> src/services/dispatch/webhook.ts",
  "src/db/migrate.ts -> src/services/db-backup.ts",
  "src/db/schema.ts -> src/services/update/releases.ts",
  "src/lib/catalog-drafts.ts -> src/services/reports/types.ts",
  "src/lib/catalog-items.ts -> src/services/automations/types.ts",
  "src/lib/catalog-items.ts -> src/services/reports/types.ts",
  "src/lib/starter-pack.ts -> src/db/schema.ts",
  "src/plugins/community.ts -> src/services/reports/types.ts",
  "src/plugins/community.ts -> src/services/update/releases.ts",
  "src/plugins/declarative.ts -> src/services/reports/types.ts",
  "src/plugins/security.ts -> src/services/reports/types.ts",
  "src/plugins/yaml-automations.ts -> src/services/automations/target-types.ts",
  "src/plugins/yaml-automations.ts -> src/services/automations/types.ts",
  "src/plugins/yaml-automations.ts -> src/services/reports/types.ts",
  "src/plugins/yaml-reports.ts -> src/services/graph/client.ts",
  "src/plugins/yaml-reports.ts -> src/services/reports/types.ts",
  "src/services/agents/deliver.ts -> src/services/job-readiness.ts",
  "src/services/agents/service.ts -> src/services/run-queue.ts",
  "src/services/agents/service.ts -> src/services/scheduler.ts",
  "src/services/automations/editor-props.ts -> src/components/automations/policy-editor.tsx",
  "src/services/automations/engine.ts -> src/services/job-readiness.ts",
  "src/services/automations/integration-info.ts -> src/components/automations-client.tsx",
  "src/services/community/draft-move.ts -> src/services/scheduler.ts",
  "src/services/dispatch/incidents.ts -> src/services/job-readiness.ts",
  "src/services/graph/agents-client.ts -> src/services/reports/registry.ts",
  "src/services/graph/automation-client.ts -> src/services/automations/registry.ts",
  "src/services/graph/automation-provisioner.ts -> src/services/drift/baseline.ts",
  "src/services/graph/capabilities.ts -> src/services/reports/registry.ts",
  "src/services/graph/entra-app-client.ts -> src/services/automations/types.ts",
  "src/services/graph/mail-scope.ts -> src/services/bounce/watcher.ts",
  "src/services/graph/mailboxes.ts -> src/services/dispatch/email.ts",
  "src/services/graph/mailboxes.ts -> src/services/report-engine/template.ts",
  "src/services/graph/provisioner.ts -> src/services/bounce/watcher.ts",
  "src/services/graph/provisioner.ts -> src/services/drift/baseline.ts",
  "src/services/reports/registry.ts -> src/services/update/releases.ts",
  "src/services/tls/certificate.ts -> src/services/graph/cert.ts",
]);

// Baseline value imports from @/services/* or @/db/* in "use client" modules (all pure constants/helpers).
const KNOWN_CLIENT_VALUE_IMPORTS = new Set<string>([
  "src/app/settings/integrations/_components/dedicated-integration.tsx -> src/services/graph/entra-apps.ts",
  "src/app/settings/page.tsx -> src/services/report-engine/argus-logo.ts",
  "src/components/ai/ai-settings-panel.tsx -> src/services/ai/providers.ts",
  "src/components/update-panel.tsx -> src/services/update/releases.ts",
]);

function walkTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkTsFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(relative(ROOT, full).replaceAll("\\", "/"));
    }
  }
  return out;
}

function resolveLocal(fromRel: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) {
    base = resolve(SRC_DIR, spec.slice(2));
  } else if (spec.startsWith(".")) {
    base = resolve(ROOT, dirname(fromRel), spec);
  } else {
    return null;
  }
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    base.replace(/\.js$/, ".ts"),
    base.replace(/\.js$/, ".tsx"),
    resolve(base, "index.ts"),
    resolve(base, "index.tsx"),
  ];
  for (const c of candidates) {
    if (existsSync(c) && statSync(c).isFile()) {
      const rel = relative(ROOT, c).replaceAll("\\", "/");
      return rel.startsWith("src/") ? rel : null;
    }
  }
  return null;
}

function isUseClientFile(sf: ts.SourceFile): boolean {
  const first = sf.statements[0];
  return (
    !!first &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === "use client"
  );
}

function isTypeOnlyImport(stmt: ts.ImportDeclaration): boolean {
  const clause = stmt.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  if (clause.name) return false;
  if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
    return (
      clause.namedBindings.elements.length > 0 &&
      clause.namedBindings.elements.every((el) => el.isTypeOnly)
    );
  }
  return false;
}

const files = walkTsFiles(SRC_DIR).sort();
const fileSet = new Set(files);
const graph = new Map<string, Set<string>>();
const backEdges = new Set<string>();
const clientLeaks = new Set<string>();

for (const rel of files) {
  const deps = new Set<string>();
  graph.set(rel, deps);

  const src = readFileSync(resolve(ROOT, rel), "utf8");
  const sf = ts.createSourceFile(
    rel,
    src,
    ts.ScriptTarget.Latest,
    true,
    rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const useClient = isUseClientFile(sf);
  const fromPiece = pieceOf(rel);

  const recordEdge = (spec: string, valueImport: boolean) => {
    const target = resolveLocal(rel, spec);
    if (!target || !fileSet.has(target)) return;
    deps.add(target);
    const edgeKey = `${rel} -> ${target}`;
    const toPiece = pieceOf(target);
    if (ORDER[fromPiece] < ORDER[toPiece]) {
      backEdges.add(edgeKey);
    }
    if (
      useClient &&
      valueImport &&
      (target.startsWith("src/services/") || target.startsWith("src/db/"))
    ) {
      clientLeaks.add(edgeKey);
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      recordEdge(node.moduleSpecifier.text, !isTypeOnlyImport(node));
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      recordEdge(node.moduleSpecifier.text, !node.isTypeOnly);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      recordEdge(node.arguments[0].text, true);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

// Tarjan SCC detection
let nextIndex = 0;
const indices = new Map<string, number>();
const lowlinks = new Map<string, number>();
const onStack = new Set<string>();
const stack: string[] = [];
const sccs = new Set<string>();

function strongConnect(v: string): void {
  indices.set(v, nextIndex);
  lowlinks.set(v, nextIndex);
  nextIndex++;
  stack.push(v);
  onStack.add(v);

  for (const w of graph.get(v) ?? []) {
    if (!indices.has(w)) {
      strongConnect(w);
      lowlinks.set(v, Math.min(lowlinks.get(v)!, lowlinks.get(w)!));
    } else if (onStack.has(w)) {
      lowlinks.set(v, Math.min(lowlinks.get(v)!, indices.get(w)!));
    }
  }

  if (lowlinks.get(v) === indices.get(v)) {
    const comp: string[] = [];
    let w: string;
    do {
      w = stack.pop()!;
      onStack.delete(w);
      comp.push(w);
    } while (w !== v);
    if (comp.length > 1) {
      sccs.add(comp.sort().join(" <-> "));
    }
  }
}

for (const v of files) {
  if (!indices.has(v)) strongConnect(v);
}

// Ratchet comparisons
const newSccs = [...sccs].filter((s) => !KNOWN_SCCS.has(s));
const resolvedSccs = [...KNOWN_SCCS].filter((s) => !sccs.has(s));

const newBackEdges = [...backEdges].filter((e) => !KNOWN_BACK_EDGES.has(e)).sort();
const resolvedBackEdges = [...KNOWN_BACK_EDGES].filter((e) => !backEdges.has(e)).sort();

const newClientLeaks = [...clientLeaks].filter((e) => !KNOWN_CLIENT_VALUE_IMPORTS.has(e)).sort();
const resolvedClientLeaks = [...KNOWN_CLIENT_VALUE_IMPORTS].filter((e) => !clientLeaks.has(e)).sort();

const hasErrors = newSccs.length > 0 || newBackEdges.length > 0 || newClientLeaks.length > 0;

if (hasErrors) {
  console.error("[arch:check] FAILED — new architecture violations detected:");
  if (newSccs.length > 0) {
    console.error("\n  New circular dependencies (SCCs):");
    for (const s of newSccs) console.error(`    - ${s}`);
  }
  if (newBackEdges.length > 0) {
    console.error("\n  New cross-Piece back-edges (must obey P1 ← P2 ← P3 ← P4 ← P5 ← P6 ← P7):");
    for (const e of newBackEdges) {
      const [from, to] = e.split(" -> ");
      console.error(`    - ${e} (${pieceOf(from)} → ${pieceOf(to)})`);
    }
  }
  if (newClientLeaks.length > 0) {
    console.error('\n  New runtime @/services/* or @/db/* imports in "use client" files:');
    for (const e of newClientLeaks) console.error(`    - ${e}`);
  }
  process.exit(1);
}

console.log(
  `[arch:check] OK — ${files.length} files, 0 new SCCs (${sccs.size} tracked), ` +
    `0 new back-edges (${backEdges.size} tracked), 0 new client leaks (${clientLeaks.size} tracked)`,
);

if (resolvedSccs.length || resolvedBackEdges.length || resolvedClientLeaks.length) {
  console.log("[arch:check] Ratchet progress — you can remove these resolved entries from scripts/check-architecture.ts:");
  for (const s of resolvedSccs) console.log(`  [SCC] ${s}`);
  for (const e of resolvedBackEdges) console.log(`  [EDGE] ${e}`);
  for (const e of resolvedClientLeaks) console.log(`  [CLIENT] ${e}`);
}
