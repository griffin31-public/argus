import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { communityReportSchema, materializeFixture, type CommunityReportSpec } from "@/plugins/community";
import type { GraphTransport } from "@/services/graph/client";
import { explainCommunityRows, runLiveCheck, ruleResult, LIVE_CHECK_ROW_LIMIT, PREVIEW_REASON, LiveCheckTimeoutError } from "@/services/community/live-check";

const NOW = new Date("2026-12-16T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

function load(id: string): CommunityReportSpec {
  const raw = Bun.YAML.parse(readFileSync(join(process.cwd(), "community-reports", `${id}.yaml`), "utf8"));
  return communityReportSchema.parse(raw);
}

function fakeTransport(value: Record<string, unknown>[], truncated = false): GraphTransport & { paths: string[] } {
  const paths: string[] = [];
  return {
    paths,
    async get<T>(path: string) {
      paths.push(path);
      return { value: value as T[], truncated } as never;
    },
  };
}

describe("explainCommunityRows", () => {
  test("sorts rows into included, excluded and uncertain, and agrees with a real run", () => {
    const spec = load("guests-invited-last-7-days");
    const rows = [
      { id: "1", displayName: "New guest", mail: "a@example.test", createdDateTime: daysAgo(2) },
      { id: "2", displayName: "Old guest", mail: "b@example.test", createdDateTime: daysAgo(30) },
      { id: "3", displayName: "No date", mail: "c@example.test" },
    ];
    const result = explainCommunityRows(spec, rows, NOW);
    expect(result.counts).toEqual({ total: 3, included: 1, excluded: 1, uncertain: 1 });
    expect(result.reportCount).toBe(1);
    expect(result.rows.map((r) => r.status)).toEqual(["uncertain", "included", "excluded"]);
    expect(result.rows[0].missing).toEqual(["createdDateTime"]);
    expect(result.rows[1].cells.Guest).toBe("New guest");
    expect(result.columns).toEqual(["Guest", "mail", "Created", "Invitation state", "id"]);
    // Empty cells read the same as in a real run.
    expect(result.rows[1].cells["Invitation state"]).toBe("—");
  });

  test("the bundled fixture explains without disagreeing with summarize", () => {
    const spec = load("users-without-manager");
    const result = explainCommunityRows(spec, materializeFixture(spec, NOW), NOW);
    expect(result.counts.total).toBe(3);
    expect(result.counts.included).toBe(result.reportCount);
  });

  test("renders the email a real run would send, for the screen only", () => {
    const spec = load("users-without-manager");
    const result = explainCommunityRows(spec, materializeFixture(spec, NOW), NOW, { organizationName: "Contoso" });
    expect(result.email.subject).toContain(spec.title);
    expect(result.email.subject).toContain("Contoso");
    expect(result.email.html).toContain(PREVIEW_REASON);
    expect(result.email.html).toContain(`${result.reportCount} item(s) detected.`);
  });

  test("says whether the report's rule would send the email on a first run", () => {
    const spec = load("users-without-manager");
    const result = explainCommunityRows(spec, materializeFixture(spec, NOW), NOW);
    expect(result.rule.send).toBe(result.reportCount > 0);
    const withRule = (rule: CommunityReportSpec["rule"]) => ({ ...spec, rule });
    expect(ruleResult(withRule({ when: "count_gt", threshold: 10 }), 11)).toEqual({
      when: "count_gt",
      send: true,
      text: "Sends when there are more than 10 rows. 11 rows: the email would go out.",
    });
    expect(ruleResult(withRule({ when: "count_gt", threshold: 0 }), 0).send).toBe(false);
    expect(ruleResult(withRule({ when: "new_items" }), 0).text).toContain("Argus would stay silent");
    expect(ruleResult(withRule({ when: "new_items" }), 3).send).toBe(true);
    expect(ruleResult(withRule({ when: "count_changed" }), 0).send).toBe(true);
    expect(ruleResult(withRule({ when: "always" }), 0).send).toBe(true);
  });

  test("returns at most the row limit, but counts every row", () => {
    const spec = load("users-without-manager");
    const many = Array.from({ length: LIVE_CHECK_ROW_LIMIT + 5 }, (_, i) => ({ id: String(i), displayName: `U${i}` }));
    const result = explainCommunityRows(spec, many, NOW);
    expect(result.counts.total).toBe(LIVE_CHECK_ROW_LIMIT + 5);
    expect(result.rowsShown).toBe(LIVE_CHECK_ROW_LIMIT);
  });
});

describe("runLiveCheck", () => {
  test("reads only the report's own Graph request and reports truncation", async () => {
    const spec = load("users-without-manager");
    const transport = fakeTransport([{ id: "1", displayName: "A" }], true);
    const result = await runLiveCheck(spec, transport, { now: NOW });
    expect(transport.paths).toHaveLength(1);
    expect(transport.paths[0]).toStartWith("/users?");
    expect(result.request).toBe(transport.paths[0]);
    expect(result.truncated).toBe(true);
    expect(result.counts.included).toBe(1);
  });

  test("gives up after the timeout", async () => {
    const spec = load("users-without-manager");
    const slow: GraphTransport = { get: () => new Promise(() => {}) };
    await expect(runLiveCheck(spec, slow, { now: NOW, timeoutMs: 20 })).rejects.toBeInstanceOf(LiveCheckTimeoutError);
  });
});
