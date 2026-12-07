import { z } from "zod";
import type { ReportPlugin } from "@/services/reports/types";
import { PLUGIN_API_VERSION } from "./sdk";

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{2,48}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/;
const READ_ONLY_SCOPE_RE = /^[A-Za-z][A-Za-z0-9]*\.Read(?:Basic)?\.[A-Za-z][A-Za-z0-9]*$/;
const PRIVILEGED_SCOPE_RE = /ReadWrite|Mail\.Send|RoleManagement|AccessAsUser|\.Manage|Write/i;

export const pluginManifestSchema = z.object({
  apiVersion: z.literal(PLUGIN_API_VERSION),
  id: z.string().regex(PLUGIN_ID_RE, "Plugin id must be 3-49 chars lowercase kebab-case"),
  version: z.string().regex(SEMVER_RE, "Plugin version must follow semver (e.g. 1.0.0)"),
  name: z.string().min(2).max(80),
  description: z.string().min(10).max(500),
  category: z.enum(["identity", "security", "infrastructure", "custom"]),
  requiredPermissions: z.array(z.string().min(1)),
  baselineSupport: z.boolean(),
  maturity: z.enum(["stable", "preview"]).optional(),
  tags: z.array(z.string().min(1).max(32)).optional(),
  recommendedSchedule: z.enum(["hourly", "daily", "weekly"]).optional(),
  recommendedGroup: z.string().min(1).max(80).optional(),
  usageConcealmentNote: z.boolean().optional(),
  service: z.string().min(2).max(48).optional(),
  icon: z
    .enum([
      "entra",
      "defender",
      "conditional-access",
      "purview",
      "intune",
      "exchange",
      "teams",
      "sharepoint",
      "onedrive",
      "licenses",
      "credentials",
      "groups",
      "graph",
    ])
    .optional(),
  dataSource: z.enum(["graph-v1", "graph-beta", "usage-csv"]).optional(),
  metrics: z.array(z.string().min(2).max(40)).max(5).optional(),
  author: z.string().min(2).max(48).optional(),
});

/**
 * Enforce read-only Graph permission boundaries for catalog report plugins.
 * Prevents a report plugin from escalating privileges with write/mail/role scopes.
 */
export function isAllowedReadOnlyPermission(scope: string, pluginId: string): boolean {
  if (scope === "(depends on endpoint)") {
    return pluginId === "manual-graph-query";
  }
  if (PRIVILEGED_SCOPE_RE.test(scope)) return false;
  return READ_ONLY_SCOPE_RE.test(scope);
}

export type PluginValidationResult =
  | { ok: true; plugin: ReportPlugin<object> }
  | { ok: false; errors: string[] };

/** Validate a report plugin object at build/CI time and on runtime registry load. */
export function validatePlugin(candidate: unknown, expectedFolderId?: string): PluginValidationResult {
  const errors: string[] = [];
  if (!candidate || typeof candidate !== "object") {
    return { ok: false, errors: ["Plugin export must be an object"] };
  }

  const parsed = pluginManifestSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push(`${issue.path.join(".") || "manifest"}: ${issue.message}`);
    }
  } else {
    if (expectedFolderId && parsed.data.id !== expectedFolderId) {
      errors.push(`id "${parsed.data.id}" must match folder name "${expectedFolderId}"`);
    }
    for (const scope of parsed.data.requiredPermissions) {
      if (!isAllowedReadOnlyPermission(scope, parsed.data.id)) {
        errors.push(`Forbidden or non-read-only Graph scope "${scope}"`);
      }
    }
  }

  const obj = candidate as { fetch?: unknown; summarize?: unknown; rowKey?: unknown };
  if (typeof obj.fetch !== "function") errors.push("fetch(transport, params) must be a function");
  if (typeof obj.summarize !== "function") errors.push("summarize(rows) must be a function");
  if (obj.rowKey !== undefined && typeof obj.rowKey !== "function") {
    errors.push("rowKey(row) must be a function when provided");
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, plugin: candidate as ReportPlugin<object> };
}
