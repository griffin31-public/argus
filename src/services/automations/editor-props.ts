import { automationPoliciesDao, automationRunsDao } from "@/db/dao/automations";
import { recipientGroupsDao } from "@/db/dao/recipient-groups";
import { getAutomation } from "@/services/automations/registry";
import { lastAuditSinceChange } from "@/services/automations/safety";
import { automationRunHref } from "@/lib/work-items";
import type { PolicyEditorProps } from "@/components/automations/policy-editor";

const PRESETS = new Set(["hourly", "daily", "weekly", "business_days"]);

/** Everything the automation editor needs (edit page and side panel), or null when the policy is gone. */
export function policyEditorProps(id: string): (PolicyEditorProps & { title: string; typeName: string }) | null {
  const policy = automationPoliciesDao.findById(id);
  if (!policy) return null;
  const def = getAutomation(policy.automationType);
  const latest = automationRunsDao.latestByPolicyIds([policy.id]).get(policy.id);
  const schedule =
    policy.scheduleType === "manual"
      ? "manual"
      : policy.scheduleType === "cron"
        ? "cron"
        : PRESETS.has(policy.schedulePreset ?? "")
          ? policy.schedulePreset!
          : "daily";
  return {
    title: policy.name,
    typeName: def?.name ?? policy.automationType,
    policy: {
      id: policy.id,
      automationType: policy.automationType,
      mode: policy.mode,
      status: policy.status,
      cronExpression: policy.scheduleType === "cron" ? policy.cronExpression : null,
    },
    initial: {
      name: policy.name,
      schedule,
      notifyOn: policy.notifyOn,
      maxActions: policy.maxActionsPerRun,
      groupId: policy.recipientGroupIds[0] ?? "",
      params: policy.params,
    },
    paramSchema: def?.paramSchema ?? [],
    recipientGroups: recipientGroupsDao.findAll().map((g) => ({ id: g.id, name: g.name })),
    auditedSinceChange: Boolean(lastAuditSinceChange(policy)),
    lastRun: latest ? { href: automationRunHref(latest.id), label: latest.status.replace("_", " ") } : null,
  };
}
