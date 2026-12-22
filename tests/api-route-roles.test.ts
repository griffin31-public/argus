import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";
import { requiredRole } from "../src/lib/auth/roles";

/**
 * Checks the role table against the route files on disk. A GET route that isn't in
 * `RULES` falls back to viewer, so a new route can expose admin data without any test
 * failing. Here every route a viewer can call has to be listed by hand.
 */
const API_DIR = join(import.meta.dir, "../src/app/api");
const METHOD_EXPORT = /export\s+(?:async\s+)?(?:function|const)\s+(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\b/g;

const routes = [...new Glob("**/route.ts").scanSync(API_DIR)].sort().map((file) => {
  const pattern = `/api/${file.replace(/\/route\.ts$/, "")}`;
  const methods = [...readFileSync(join(API_DIR, file), "utf8").matchAll(METHOD_EXPORT)].map((m) => m[1]!);
  return { pattern, methods };
});
/** Role for a route, with every [param] replaced by a sample value. */
const roleOf = (method: string, pattern: string) => requiredRole(method, pattern.replace(/\[[^\]]+\]/g, "sample-1"));

/** Add a route here only if everything it returns is fine for a read-only user to see. */
const VIEWER_READS: readonly string[] = [
  "/api/activity",
  "/api/agents",
  "/api/agents/[id]",
  "/api/agents/proposals",
  "/api/agents/runs/[runId]",
  "/api/ai",
  "/api/ai/connections",
  "/api/alerts",
  "/api/alerts/[id]",
  "/api/alerts/incidents",
  "/api/auth/me",
  "/api/auth/setup",
  "/api/automations",
  "/api/automations/[id]",
  "/api/automations/[id]/editor",
  "/api/automations/catalog",
  "/api/automations/runs/[runId]",
  "/api/baselines/[jobId]",
  "/api/catalog",
  "/api/catalog/drafts",
  "/api/drift",
  "/api/drift/packs/[id]/snapshot",
  "/api/executions/[id]",
  "/api/executions/[id]/download",
  "/api/executions/[id]/preview",
  "/api/health",
  "/api/integrations",
  "/api/integrations/[provider]/capabilities",
  "/api/integrations/[provider]/required-permissions",
  "/api/jobs",
  "/api/jobs/[id]",
  "/api/jobs/[id]/executions",
  "/api/jobs/[id]/schedule-preview",
  "/api/logs",
  "/api/maintenance-windows",
  "/api/maintenance-windows/[id]",
  "/api/runs",
  "/api/settings",
  "/api/settings/permissions",
  "/api/system/update",
  "/api/v1/openapi.json",
];

/** Each signed-in user manages their own session and password. */
const OWN_ACCOUNT_WRITES: readonly string[] = [
  "POST /api/auth/login",
  "POST /api/auth/logout",
  "POST /api/auth/password",
  "POST /api/auth/sessions/revoke",
];

describe("roles for every API route", () => {
  test("each route file exports at least one method", () => {
    expect(routes.length).toBeGreaterThan(0);
    expect(routes.filter((r) => r.methods.length === 0).map((r) => r.pattern)).toEqual([]);
  });

  test("viewers can read only the listed routes", () => {
    const open = routes.filter((r) => r.methods.includes("GET") && roleOf("GET", r.pattern) === "viewer").map((r) => r.pattern);
    expect(open.sort()).toEqual([...VIEWER_READS].sort());
  });

  test("every write needs an admin, except a user's own session and password", () => {
    const open = routes.flatMap((r) =>
      r.methods.filter((m) => m !== "GET" && roleOf(m, r.pattern) === "viewer").map((m) => `${m} ${r.pattern}`),
    );
    expect(open.sort()).toEqual([...OWN_ACCOUNT_WRITES]);
  });
});
