import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseNdr, failedRecipients } from "../src/services/bounce/ndr-parser";

const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", "ndr", name), "utf8");

describe("parseNdr", () => {
  test("Exchange Online 5.7.708 bounce: recipient, status, unfolded diagnostic and the x-argus-id of the original", () => {
    const ndr = parseNdr(fixture("exo-5-7-708.eml"))!;
    expect(ndr.argusId).toBe("7d1e2f30-5a6b-4c7d-8e9f-0a1b2c3d4e5f");
    expect(ndr.recipients).toEqual([
      {
        address: "someone@fabrikam.example",
        action: "failed",
        status: "5.7.708",
        diagnostic:
          "550 5.7.708 Service unavailable. Access denied, traffic not accepted from this IP. For more information please go to http://go.microsoft.com/fwlink/?LinkId=526653 AS(7910)",
      },
    ]);
    expect(failedRecipients(ndr).map((r) => r.status)).toEqual(["5.7.708"]);
  });

  test("real Exchange Online bounce (2026-12-06, redacted): Exchange keeps x-argus-id in the returned original headers", () => {
    const ndr = parseNdr(fixture("exo-5-7-708-real.eml"))!;
    expect(ndr.argusId).toBe("eeeeeeee-1111-4222-8333-ffffffffffff");
    expect(failedRecipients(ndr)).toEqual([
      {
        address: "someone@fabrikam.example",
        action: "failed",
        status: "5.7.708",
        diagnostic:
          "550 5.7.708 Service unavailable. Access denied, traffic not accepted from this IP. For more information please go to http://go.microsoft.com/fwlink/?LinkId=526653 AS(7910)",
      },
    ]);
  });

  test("base64 delivery-status with two recipients: only the failed one counts; header name case does not matter", () => {
    const ndr = parseNdr(fixture("base64-two-recipients.eml"))!;
    expect(ndr.argusId).toBe("11111111-2222-4333-8444-555555555555");
    expect(ndr.recipients.map((r) => [r.address, r.action])).toEqual([
      ["a@fabrikam.example", "failed"],
      ["b@fabrikam.example", "delivered"],
    ]);
    expect(failedRecipients(ndr)).toEqual([
      { address: "a@fabrikam.example", action: "failed", status: "5.1.1", diagnostic: "550 5.1.1 RESOLVER.ADR.RecipNotFound; not found" },
    ]);
  });

  test("a delay notice is a report but not a bounce", () => {
    const ndr = parseNdr(fixture("delayed.eml"))!;
    expect(ndr.recipients[0]).toMatchObject({ action: "delayed", status: "4.4.7" });
    expect(failedRecipients(ndr)).toEqual([]);
    expect(ndr.argusId).toBeNull();
  });

  test("an out-of-office reply is not a delivery report", () => {
    expect(parseNdr(fixture("out-of-office.eml"))).toBeNull();
  });

  test("garbage and empty input never throw", () => {
    expect(parseNdr("")).toBeNull();
    expect(parseNdr("Content-Type: multipart/report; report-type=delivery-status\n\nno boundary")).toBeNull();
  });
});
