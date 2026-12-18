import { requireRole } from "@/services/auth/identity";
import { automationPoliciesDao, automationRunsDao } from "@/db/dao/automations";
import { getAutomation } from "@/services/automations/registry";
import {
  addOrReplaceAutomationPolicy,
  removeAutomationPolicy,
} from "@/services/scheduler";
import { assertValidSchedule, automationPolicyUpdateSchema, parseBody } from "@/lib/validation";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { missingAutomationMessage } from "@/lib/removed-catalog";
import {
  ENFORCE_CONFIRM_FIELD,
  actorFrom,
  assertEnforceAllowed,
  recordEnforceDecision,
} from "@/services/automations/safety";
import { ok, fail } from "@/lib/api";
import { auditDao } from "@/db/dao/audit";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/automations/:id — policy detail + catalog metadata + recent runs. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const policy = automationPoliciesDao.findById(id);
    if (!policy) throw new NotFoundError(`Automation policy ${id} not found`);
    const def = getAutomation(policy.automationType);
    const runs = automationRunsDao.forPolicy(id, 30);
    return ok({
      policy,
      definition: def
        ? {
            id: def.id,
            name: def.name,
            category: def.category,
            riskLevel: def.riskLevel,
            description: def.description,
            requiredPermissions: def.requiredPermissions,
            paramSchema: def.paramSchema,
          }
        : null,
      runs,
    });
  } catch (err) {
    return fail(err);
  }
}

/** PUT /api/automations/:id — update policy settings (mode, params, schedule, status, maxActionsPerRun). */
export async function PUT(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const current = automationPoliciesDao.findById(id);
    if (!current) {
      throw new NotFoundError(`Automation policy ${id} not found`);
    }
    const raw = (await req.clone().json().catch(() => ({}))) as Record<string, unknown>;
    const patch = await parseBody(req, automationPolicyUpdateSchema);
    assertValidSchedule(current, patch);
    if (patch.automationType !== undefined && patch.automationType !== current.automationType) {
      if (!getAutomation(patch.automationType)) throw new ValidationError(missingAutomationMessage(patch.automationType), { automationType: "Unknown automation" });
    }
    // A policy whose automation is not in the catalog (deleted, or from another install) stays paused.
    const nextType = patch.automationType ?? current.automationType;
    if (patch.status === "active" && !getAutomation(nextType)) {
      throw new ValidationError(missingAutomationMessage(nextType), { status: "Automation not in the catalog" });
    }
    const actor = actorFrom(req);
    const paramsChanged = patch.params !== undefined && JSON.stringify(patch.params) !== JSON.stringify(current.params);
    // Another automation, or a higher cap on changes per run, is a new configuration too:
    // it needs its own audit before it may change the tenant.
    const typeChanged = patch.automationType !== undefined && patch.automationType !== current.automationType;
    const capRaised = patch.maxActionsPerRun !== undefined && patch.maxActionsPerRun > current.maxActionsPerRun;
    const configChanged = paramsChanged || typeChanged || capRaised;

    let notice: string | undefined;
    if (patch.mode === "enforce" && current.mode !== "enforce") {
      requireRole(req, "admin", "switch an automation to Enforce");
      if (configChanged) {
        throw new ValidationError("Save the new settings and run an audit before enabling enforce.");
      }
      assertEnforceAllowed(current, raw[ENFORCE_CONFIRM_FIELD]);
      recordEnforceDecision("automation.enforce_enabled", actor, { policyId: id, policyName: current.name });
    } else if (configChanged && (patch.mode ?? current.mode) === "enforce") {
      // A new configuration is always previewed before it changes anything.
      patch.mode = "audit";
      notice = "Settings changed, so this automation is back in audit mode. Run an audit, then enable enforce again.";
      recordEnforceDecision("automation.enforce_disabled", actor, {
        policyId: id,
        reason: typeChanged ? "automation changed" : capRaised ? "max changes per run raised" : "params changed",
      });
    } else if (patch.mode === "audit" && current.mode === "enforce") {
      recordEnforceDecision("automation.enforce_disabled", actor, { policyId: id, policyName: current.name });
    }

    const updated = automationPoliciesDao.update(id, patch);
    addOrReplaceAutomationPolicy(id);
    return ok({ ...updated, ...(notice ? { notice } : {}) });
  } catch (err) {
    return fail(err);
  }
}

export { PUT as PATCH };

/**
 * DELETE /api/automations/:id — remove the policy and its schedule. Its runs and changes
 * stay (Activity, run pages, rollback), so the row is only marked deleted.
 */
export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const policy = automationPoliciesDao.findById(id);
    if (!policy) {
      throw new NotFoundError(`Automation policy ${id} not found`);
    }
    removeAutomationPolicy(id);
    automationPoliciesDao.delete(id);
    auditDao.record({
      action: "automation.delete",
      provider: "microsoft365-automation",
      outcome: "success",
      detail: { policyId: id, policyName: policy.name, automationType: policy.automationType, mode: policy.mode, actor: actorFrom(req) },
    });
    return ok({ deleted: id });
  } catch (err) {
    return fail(err);
  }
}
