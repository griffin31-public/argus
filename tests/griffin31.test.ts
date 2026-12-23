import { describe, expect, test } from "bun:test";
import { GRIFFIN31_URL, griffin31LineKey } from "@/lib/griffin31";

describe("griffin31LineKey", () => {
  test("one user hiding the line doesn't hide it for another", () => {
    expect(griffin31LineKey("id-a")).toBe("argus.griffin31-line.hidden.id-a");
    expect(griffin31LineKey("id-a")).not.toBe(griffin31LineKey("id-b"));
  });
  test("identities without a user id (machine key) share one key", () => {
    expect(griffin31LineKey(null)).toBe("argus.griffin31-line.hidden");
  });
});

test("the link carries no query or fragment", () => {
  const url = new URL(GRIFFIN31_URL);
  expect([url.protocol, url.search, url.hash]).toEqual(["https:", "", ""]);
});
