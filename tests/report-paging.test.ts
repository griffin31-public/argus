import { expect, test, describe } from "bun:test";
import type { GraphTransport } from "../src/services/graph/client";
import { requireReport } from "../src/services/reports/registry";

const riskDetectionsReport = requireReport("risk-detections");
const riskyServicePrincipalsReport = requireReport("risky-service-principals");
const riskyUsersReport = requireReport("risky-users");
const spRiskDetectionsReport = requireReport("sp-risk-detections");

/** Records every path the report asks the transport for. */
function recordingTransport(): { transport: GraphTransport; paths: string[] } {
  const paths: string[] = [];
  return {
    paths,
    transport: {
      get: async (path: string) => {
        paths.push(path);
        return { value: [], latencyMs: 1 };
      },
    },
  };
}

describe("Identity Protection reports cap $top at 500 (not 999 → 400)", () => {
  const cases = [
    { name: "riskyUsers", report: riskyUsersReport, endpoint: "/identityProtection/riskyUsers" },
    { name: "riskyServicePrincipals", report: riskyServicePrincipalsReport, endpoint: "/identityProtection/riskyServicePrincipals" },
    { name: "riskDetections", report: riskDetectionsReport, endpoint: "/identityProtection/riskDetections" },
    // The workload risk event API documents no $top: it pages with the default size.
    { name: "spRiskDetections", report: spRiskDetectionsReport, endpoint: "/identityProtection/servicePrincipalRiskDetections", noTop: true },
  ];

  for (const c of cases) {
    test(`${c.name} ${c.noTop ? "sends no $top" : "requests $top=500"}`, async () => {
      const { transport, paths } = recordingTransport();
      await c.report.fetch(transport, {});
      const p = paths.find((x) => x.includes(c.endpoint))!;
      if (c.noTop) expect(p).not.toContain("$top=");
      else expect(p).toContain("$top=500");
      expect(p).not.toContain("$top=999");
    });
  }
});
