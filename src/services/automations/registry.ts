import type { AutomationDefinition } from "./types";
import type { QuarantinedPlugin } from "@/plugins/declarative";
import { loadYamlAutomations, type YamlAutomationEntry } from "@/plugins/yaml-automations";
import { ValidationError } from "@/lib/errors";

/** Catalog order of the built-in automations (`automations/*.yaml`). */
export const BUILTIN_AUTOMATION_ORDER: readonly string[] = [
  "break-glass-ca-exclusion-guardrail",
  "ca-baseline-and-named-location-guardrail",
  "high-risk-user-containment",
  "external-mailbox-forwarding-remediation",
  "risky-workload-identity-containment",
  "risky-oauth-consent-revocation",
  "privileged-role-drift-guard",
  "tenant-authorization-policy-guardrail",
  "disabled-user-license-group-reclaim",
  "dormant-user-license-reclaim",
  "stale-b2b-guest-cleanup",
  "ownerless-m365-group-remediation",
  "stale-device-hygiene",
  "leaver-offboarding",
  "inactive-user-disable",
  "disabled-user-cleanup",
  "joiner-mover-group-sync",
  "unsupported-os-lifecycle",
];

function rank(id: string): number {
  const i = BUILTIN_AUTOMATION_ORDER.indexOf(id);
  return i === -1 ? BUILTIN_AUTOMATION_ORDER.length : i;
}

let YAML_ENTRIES = new Map<string, YamlAutomationEntry>();
let QUARANTINED: QuarantinedPlugin[] = [];
export let BUILTIN_AUTOMATIONS: readonly AutomationDefinition[] = [];
let BY_ID = new Map<string, AutomationDefinition>();

/**
 * (Re)load `automations/*.yaml` (or `ARGUS_BUILTIN_AUTOMATIONS_DIR`). Runs once at
 * import; tests call it again after pointing the folder at fixtures.
 */
export function reloadAutomations(): void {
  const yamlLoad = loadYamlAutomations();
  YAML_ENTRIES = new Map<string, YamlAutomationEntry>(yamlLoad.entries.map((e) => [e.spec.id, e]));
  QUARANTINED = [...yamlLoad.quarantined];
  BUILTIN_AUTOMATIONS = [...YAML_ENTRIES.values()]
    .map((e) => e.definition)
    .sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
  BY_ID = new Map<string, AutomationDefinition>(BUILTIN_AUTOMATIONS.map((a) => [a.id, a]));
}
reloadAutomations();

/** YAML automation files that failed to load (they fail `plugin:validate`). */
export function getQuarantinedAutomations(): QuarantinedPlugin[] {
  return [...QUARANTINED];
}

/** Spec + file of a YAML automation. */
export function getYamlAutomationEntry(id: string): YamlAutomationEntry | undefined {
  return YAML_ENTRIES.get(id);
}

export interface AutomationSolutionPack {
  id: string;
  name: string;
  tagline: string;
  automationIds: string[];
}

export const AUTOMATION_SOLUTION_PACKS: readonly AutomationSolutionPack[] = [
  {
    id: "zero-trust-guardrails",
    name: "Zero-Trust & Lockout Guardrails",
    tagline: "Break-glass CA exclusions, mandatory CA baseline drift, privileged roles & CIS tenant hardening.",
    automationIds: [
      "break-glass-ca-exclusion-guardrail",
      "ca-baseline-and-named-location-guardrail",
      "privileged-role-drift-guard",
      "tenant-authorization-policy-guardrail",
    ],
  },
  {
    id: "secops-response",
    name: "Active Threat Containment",
    tagline: "Contain compromised users/service principals, neutralize BEC forwarding & OAuth phishing.",
    automationIds: [
      "high-risk-user-containment",
      "risky-workload-identity-containment",
      "external-mailbox-forwarding-remediation",
      "risky-oauth-consent-revocation",
    ],
  },
  {
    id: "lifecycle-finops",
    name: "Lifecycle Hygiene & FinOps Reclaim",
    tagline: "Reclaim disabled/dormant licenses and clean up stale B2B guests.",
    automationIds: [
      "disabled-user-license-group-reclaim",
      "dormant-user-license-reclaim",
      "stale-b2b-guest-cleanup",
    ],
  },
  {
    id: "user-device-lifecycle",
    name: "User & Device Lifecycle",
    tagline: "Joiner/mover group sync, leaver offboarding, inactive account disable/cleanup & end-of-support OS.",
    automationIds: [
      "joiner-mover-group-sync",
      "leaver-offboarding",
      "inactive-user-disable",
      "disabled-user-cleanup",
      "unsupported-os-lifecycle",
      "stale-device-hygiene",
    ],
  },
];

/**
 * Every registered automation, retired (`hidden`) ones included: consent scopes,
 * running and rolling back saved policies, contracts and goldens use this.
 */
export function listAutomations(): AutomationDefinition[] {
  return [...BUILTIN_AUTOMATIONS];
}

/**
 * Automations offered for NEW policies: everything registered except `hidden` retirees.
 * Saved policies keep resolving through `getAutomation`; only creation surfaces use this.
 */
export function listCatalogAutomations(): AutomationDefinition[] {
  return BUILTIN_AUTOMATIONS.filter((a) => !a.hidden);
}

/** Refuse a new policy for a retired (`hidden`) automation. */
export function assertAutomationOfferable(def: AutomationDefinition): void {
  if (def.hidden) {
    throw new ValidationError(
      `"${def.name}" was retired from the catalog — existing policies still run, but no new policy can be created from it.`,
      { automationType: "Retired automation" },
    );
  }
}

export function getAutomation(id: string): AutomationDefinition | undefined {
  return BY_ID.get(id);
}

export function defaultParamsForAutomation(def: AutomationDefinition): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of def.paramSchema) {
    if (field.defaultValue !== undefined) {
      out[field.key] = structuredClone(field.defaultValue);
    }
  }
  return out;
}
