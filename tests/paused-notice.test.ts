import { describe, expect, test } from "bun:test";
import { pausedNotice } from "../src/lib/paused-notice";

describe("pausedNotice", () => {
  test("known codes get the fixed text; anything else gets nothing", () => {
    expect(pausedNotice("no_recipients")).toMatch(/^Saved as paused — No one would receive/);
    expect(pausedNotice("<script>")).toBeUndefined();
    expect(pausedNotice("toString")).toBeUndefined();
    expect(pausedNotice(null)).toBeUndefined();
  });
});
