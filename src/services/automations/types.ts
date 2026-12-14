import type { PluginIconKey, RecommendedSchedule } from "@/services/reports/types";
import type { AutomationRollbackSpec } from "@/db/schema";

export type AutomationCategory =
  | "conditional-access"
  | "identity"
  | "security"
  | "licensing"
  | "governance"
  | "devices";

export type AutomationRiskLevel = "low" | "medium" | "high";

export interface AutomationParamField {
  key: string;
  label: string;
  type: "string" | "number" | "boolean" | "string_list" | "select";
  description: string;
  required?: boolean;
  defaultValue?: unknown;
  placeholder?: string;
  options?: Array<{ value: string; label: string }>;
  /** One-click "Create" in the UI: Argus creates (or reuses by name) this cloud security group and fills its id. */
  provision?: { kind: "securityGroup"; displayName: string; description: string };
}

/**
 * Isolated Read-Write Graph transport backed exclusively by the `microsoft365-automation`
 * Entra App Registration (`auto_*` vault credentials). Never shares tokens with Reporting.
 */
export interface AutomationGraphTransport {
  get<T = unknown>(path: string): Promise<{ value: T[]; latencyMs: number; truncated?: boolean }>;
  getOne<T = unknown>(path: string): Promise<{ data: T; latencyMs: number }>;
  post<T = unknown>(path: string, body?: unknown, beforeWrite?: () => void): Promise<{ data: T; latencyMs: number }>;
  patch<T = unknown>(path: string, body: unknown, beforeWrite?: () => void): Promise<{ data: T; latencyMs: number }>;
  delete(path: string, beforeWrite?: () => void): Promise<{ latencyMs: number }>;
}

export const LEGACY_ENTRA_DEVICE_DELETE_ACTION = "delete_stale_entra_device";

/**
 * apply() failed after at least one of its writes reached Graph. The tenant has
 * changed, so the engine records what landed and keeps the rollback available.
 */
export class PartialApplyError extends Error {
  readonly completedWrites: string[];
  readonly failedWrite: string;

  constructor(completedWrites: string[], failedWrite: string, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`Partially applied: ${completedWrites.join(", ")} succeeded; ${failedWrite} failed: ${reason}`, { cause });
    this.name = "PartialApplyError";
    this.completedWrites = completedWrites;
    this.failedWrite = failedWrite;
  }
}

/** A failed action whose first write(s) reached Graph before a later one failed: it can still be rolled back. */
export function isPartiallyApplied(action: { status: string; afterState: unknown }): boolean {
  return action.status === "failed" && (action.afterState as { partial?: unknown } | null)?.partial === true;
}

export interface PlannedAutomationAction {
  targetType: string;
  targetId: string;
  targetLabel: string;
  actionType: string;
  reason: string;
  beforeState: Record<string, unknown>;
  /** Report this finding without applying a change, even in Enforce. */
  reportOnly?: boolean;
  /**
   * The change cannot be undone by Argus (no rollbackPayload). Required on every planned
   * tenant change without a rollbackPayload (automation contract); stored on the action row
   * so the plan and the UI warn before Enforce.
   */
  irreversible?: boolean;
  /** Expected state after remediation (populated during plan for What-If preview, refined during apply). */
  plannedAfterState?: Record<string, unknown>;
  /** Optional declarative Graph mutation payload if `applyAction` wants metadata, or rollback spec. */
  rollbackPayload?: AutomationRollbackSpec | null;
  /** Arbitrary internal metadata passed from `plan()` to `apply()`. */
  meta?: Record<string, unknown>;
}

/** What an automation keeps off the tenant-wide protected accounts list (Settings → Automations). */
export type ProtectsKind = "users" | "apps" | "breakGlass";

/** The protected accounts list, resolved against the tenant before a plan. */
export interface ProtectedAccounts {
  /** "report": a protected target shows as a skipped, report-only line. "skip": it only counts in the summary. */
  mode: "report" | "skip";
  /** Lower-cased object IDs and UPNs of protected users, their groups' members and the groups themselves. */
  users: string[];
  /** Lower-cased appIds and the service principal / app registration object IDs of protected apps. */
  apps: string[];
  /** Break-glass user entries as typed (UPN or object ID). */
  breakGlassUsers: string[];
  /** Object IDs of break-glass users. */
  breakGlassUserIds: string[];
  /** Object IDs of break-glass groups. */
  breakGlassGroupIds: string[];
}

export interface AutomationPlanContext {
  protected?: ProtectedAccounts;
}

export interface AutomationPlanResult {
  evaluatedCount: number;
  summary: string;
  actions: PlannedAutomationAction[];
}

export interface AutomationApplyResult {
  afterState: Record<string, unknown>;
  rollbackPayload?: AutomationRollbackSpec | null;
  note?: string;
}

export interface AutomationDefinition {
  apiVersion: "argus.automation/v1";
  id: string;
  version: string;
  name: string;
  category: AutomationCategory;
  riskLevel: AutomationRiskLevel;
  description: string;
  /** Exact Microsoft Graph Application permissions needed (read + write). */
  requiredPermissions: string[];
  recommendedSchedule: RecommendedSchedule;
  recommendedMode: "audit" | "enforce";
  service: string;
  icon: PluginIconKey;
  dataSource: "graph-v1" | "graph-beta";
  tags: string[];
  /** Licences or services the tenant needs (e.g. "Microsoft Entra ID P1"). */
  prerequisites?: string[];
  /** Paired read-only report id in `/catalog`, if applicable. */
  pairedReportId?: string;
  /**
   * Retired from the catalog: still registered and resolvable so saved policies keep
   * running (and can be rolled back), but never offered for a new policy (catalog,
   * solution packs, policy create, AI suggestions). See `listCatalogAutomations()`.
   */
  hidden?: boolean;
  paramSchema: AutomationParamField[];
  /** What it keeps off the protected accounts list in Settings (resolved before each plan). */
  protects?: ProtectsKind[];
  /**
   * Read-only discovery phase (`Audit / What-If` AND pre-flight for `Enforce`).
   * MUST NOT mutate tenant state — only calls `transport.get` / `transport.getOne`.
   */
  plan(
    transport: AutomationGraphTransport,
    params: Record<string, unknown>,
    context?: AutomationPlanContext,
  ): Promise<AutomationPlanResult>;
  /**
   * Live remediation phase for a single planned action (only invoked in `enforce` mode
   * when circuit breaker passes). Returns `afterState` + optional `rollbackPayload`.
   */
  apply(
    transport: AutomationGraphTransport,
    action: PlannedAutomationAction,
    params: Record<string, unknown>,
  ): Promise<AutomationApplyResult>;
}
