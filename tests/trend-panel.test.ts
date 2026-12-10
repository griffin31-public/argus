import { describe, expect, test } from "bun:test";
import { trendDelta, trendDomain } from "../src/components/dashboard/trend-panel";

describe("trendDomain", () => {
  test("zooms in on a small move instead of starting at 0", () => {
    const { lo, hi } = trendDomain([83, 84, 87], "%");
    expect(lo).toBeGreaterThan(70);
    expect(lo).toBeLessThanOrEqual(83);
    expect(hi).toBeGreaterThanOrEqual(87);
  });

  test("keeps percentages within 0–100", () => {
    expect(trendDomain([98, 100], "%").hi).toBe(100);
    expect(trendDomain([0, 1], "%").lo).toBe(0);
  });

  test("a flat series still gets a range", () => {
    const { lo, hi } = trendDomain([5, 5, 5], "");
    expect(hi).toBeGreaterThan(lo);
    expect(lo).toBeLessThanOrEqual(5);
    expect(hi).toBeGreaterThanOrEqual(5);
  });
});

describe("trendDelta", () => {
  test("rising is good when up is good", () => {
    expect(trendDelta([83, 87], "up")).toEqual({ diff: 4, tone: "good" });
    expect(trendDelta([83, 87], "down").tone).toBe("bad");
    expect(trendDelta([5], "up").tone).toBe("flat");
  });
});
