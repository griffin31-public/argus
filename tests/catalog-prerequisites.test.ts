import { describe, expect, test } from "bun:test";
import { loadYamlReports } from "../src/plugins/yaml-reports";
import { loadYamlAutomations } from "../src/plugins/yaml-automations";
import { automationToCatalogItem, reportToCatalogItem } from "../src/lib/catalog-items";

/**
 * Licence prerequisites are declared in YAML (`prerequisites:`) and reach the catalog,
 * so an admin sees "Requires Microsoft Entra ID P1" before scheduling a report that
 * would otherwise return 403s or empty data.
 */

const reports = loadYamlReports();
const automations = loadYamlAutomations();

const reportById = new Map(reports.entries.map((e) => [e.plugin.id, e.plugin]));
const automationById = new Map(automations.entries.map((e) => [e.definition.id, e.definition]));

describe("licence prerequisites", () => {
  test("every built-in YAML still loads", () => {
    expect(reports.quarantined).toEqual([]);
    expect(automations.quarantined).toEqual([]);
  });

  test("a report's prerequisites reach its catalog item", () => {
    const def = reportById.get("risky-users")!;
    expect(def.prerequisites?.length).toBeGreaterThan(0);
    expect(reportToCatalogItem(def as never).prerequisites).toEqual(def.prerequisites!);
  });

  test("an automation's prerequisites reach its catalog item", () => {
    const def = automationById.get("high-risk-user-containment")!;
    expect(def.prerequisites?.length).toBeGreaterThan(0);
    const item = automationToCatalogItem({ ...def, pairedReportId: def.pairedReportId ?? null } as never);
    expect(item.prerequisites).toEqual(def.prerequisites!);
  });

  test("items without prerequisites get an empty list, not undefined", () => {
    const def = reportById.get("license-utilization")!;
    expect(reportToCatalogItem(def as never).prerequisites).toEqual([]);
  });

  // Items whose Graph data only exists with a paid licence must say so.
  const needsLicence: Record<string, RegExp> = {
    "risky-users": /P2/,
    "risk-detections": /P1|P2/,
    "risky-service-principals": /Workload ID/,
    "sp-risk-detections": /Workload ID/,
    "conditional-access-failures": /P1/,
    "sign-in-anomalies": /P1/,
    "sp-sign-ins": /P1/,
    "dormant-licensed-users": /P1/,
    "inactive-guest-users": /P1/,
    "mfa-registration": /P1/,
    "phone-mfa-reliance": /P1/,
    "provisioning-summary": /P1/,
    "device-compliance": /Intune/,
  };
  for (const [id, re] of Object.entries(needsLicence)) {
    test(`report ${id} declares ${re.source}`, () => {
      expect((reportById.get(id)?.prerequisites ?? []).join(" | ")).toMatch(re);
    });
  }

  const automationNeeds: Record<string, RegExp> = {
    "high-risk-user-containment": /P2/,
    "risky-workload-identity-containment": /Workload ID/,
    "inactive-user-disable": /P1/,
    "stale-b2b-guest-cleanup": /P1/,
    "break-glass-ca-exclusion-guardrail": /P1/,
    "ca-baseline-and-named-location-guardrail": /P1/,
    "stale-device-hygiene": /Intune/,
    "unsupported-os-lifecycle": /Intune/,
  };
  for (const [id, re] of Object.entries(automationNeeds)) {
    test(`automation ${id} declares ${re.source}`, () => {
      expect((automationById.get(id)?.prerequisites ?? []).join(" | ")).toMatch(re);
    });
  }
});
