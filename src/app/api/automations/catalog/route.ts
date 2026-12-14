import {
  AUTOMATION_SOLUTION_PACKS,
  defaultParamsForAutomation,
  listAutomations,
} from "@/services/automations/registry";
import { automationPoliciesDao } from "@/db/dao/automations";
import { automationIntegrationInfo } from "@/services/automations/integration-info";
import { AUTOMATION_PROVIDER } from "@/services/graph/automation-client";
import { ok, fail } from "@/lib/api";

export const dynamic = "force-dynamic";

/**
 * GET /api/automations/catalog — list the built-in M365 automations, packs, and integration readiness.
 * A retired (`hidden`) automation is listed only while it still has policies, flagged `hidden: true`,
 * so those policies stay visible and manageable; no new policy can be created from it.
 */
export async function GET() {
  try {
    const policies = automationPoliciesDao.findAll();
    const policiesByType: Record<string, Array<{ id: string; name: string; mode: string; status: string }>> = {};
    for (const p of policies) {
      if (!policiesByType[p.automationType]) policiesByType[p.automationType] = [];
      policiesByType[p.automationType].push({
        id: p.id,
        name: p.name,
        mode: p.mode,
        status: p.status,
      });
    }

    const items = listAutomations()
      .filter((a) => !a.hidden || (policiesByType[a.id]?.length ?? 0) > 0)
      .map((a) => ({
        id: a.id,
        version: a.version,
        name: a.name,
        category: a.category,
        riskLevel: a.riskLevel,
        description: a.description,
        requiredPermissions: a.requiredPermissions,
        recommendedSchedule: a.recommendedSchedule,
        recommendedMode: a.recommendedMode,
        service: a.service,
        icon: a.icon,
        dataSource: a.dataSource,
        tags: a.tags,
        pairedReportId: a.pairedReportId ?? null,
        protects: a.protects ?? [],
        prerequisites: a.prerequisites ?? [],
        paramSchema: a.paramSchema,
        defaultParams: defaultParamsForAutomation(a),
        policies: policiesByType[a.id] ?? [],
        ...(a.hidden ? { hidden: true } : {}),
      }));

    return ok({
      items,
      packs: AUTOMATION_SOLUTION_PACKS,
      integration: { provider: AUTOMATION_PROVIDER, ...automationIntegrationInfo() },
    });
  } catch (err) {
    return fail(err);
  }
}
