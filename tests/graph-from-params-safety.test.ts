import { describe, expect, test } from "bun:test";
import { buildGraphPathFromParams } from "../src/plugins/tools/graph-request";
import { isGraphNextLink } from "../src/services/graph/client";

/**
 * `graphFromParams` sends text typed on a job to the reporting Graph client.
 * Only a relative Graph path may get through; anything else fails the run.
 */

const spec = { path: "endpoint", filter: "filter", select: "select", missing: "need endpoint" };
const build = (endpoint: string, extra: Record<string, unknown> = {}) => buildGraphPathFromParams(spec, { endpoint, ...extra });

describe("graph path from job parameters", () => {
  test("accepts relative v1.0 and beta paths", () => {
    expect(build("/users?$top=5")).toBe("/users?$top=5");
    expect(build("/beta/auditLogs/signIns", { filter: "status/errorCode ne 0" })).toBe("/beta/auditLogs/signIns?$filter=status/errorCode ne 0");
  });

  for (const bad of [
    "https://evil.example/collect",
    "//evil.example/collect",
    "users",
    "/users/../../x",
    "/users/%2e%2e/x",
    "/users\\..\\x",
    "/v1.0/users",
    "/users#frag",
  ]) {
    test(`refuses ${JSON.stringify(bad)}`, () => {
      expect(() => build(bad)).toThrow(/relative Microsoft Graph path/);
    });
  }

  test("refuses $filter or $select text that smuggles extra query options", () => {
    expect(() => build("/users", { filter: "x eq 1&$expand=manager" })).toThrow(/filter/);
    expect(() => build("/users", { select: "id,mail&$top=999" })).toThrow(/select/);
  });
});

describe("Graph paging", () => {
  test("only follows nextLinks on Microsoft Graph", () => {
    expect(isGraphNextLink("https://graph.microsoft.com/v1.0/users?$skiptoken=abc")).toBe(true);
    expect(isGraphNextLink("https://graph.microsoft.com/beta/users?$skiptoken=abc")).toBe(true);
    expect(isGraphNextLink("https://evil.example/v1.0/users")).toBe(false);
    expect(isGraphNextLink("https://graph.microsoft.com.evil.example/v1.0/users")).toBe(false);
    expect(isGraphNextLink("http://graph.microsoft.com/v1.0/users")).toBe(false);
  });
});
