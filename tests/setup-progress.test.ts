import { describe, expect, test } from "bun:test";
import { setupCardKey, setupProgress, type SetupState } from "@/lib/setup-progress";

const base: SetupState = { integrationStatus: "disconnected", deployed: false, hasMailSend: false, defaultRecipients: [], jobsCount: 0 };

describe("setupProgress", () => {
  test("nothing done: 0 of 3, next is Connect", () => {
    expect(setupProgress(base)).toMatchObject({ doneCount: 0, firstOpen: 0, complete: false });
  });
  test("connected: opens on the test email even with a mailbox set", () => {
    expect(setupProgress({ ...base, integrationStatus: "connected", senderMailbox: "a@b.c" })).toMatchObject({ doneCount: 1, firstOpen: 1 });
  });
  test("mailbox without Mail.Send does not count", () => {
    expect(setupProgress({ ...base, deployed: true, senderMailbox: "a@b.c" }).done[1]).toBe(false);
  });
  test("all three done: complete", () => {
    expect(setupProgress({ ...base, deployed: true, senderMailbox: "a@b.c", hasMailSend: true, jobsCount: 2 })).toMatchObject({ doneCount: 3, complete: true });
  });
});

describe("setupCardKey", () => {
  test("a new install (new admin id) never sees an older install's Later", () => {
    expect(setupCardKey("minimized", "id-a")).not.toBe(setupCardKey("minimized", "id-b"));
    expect(setupCardKey("minimized", "id-a")).toBe("argus.setup-card.minimized.id-a");
  });
  test("identities without a user id (machine key) share one key", () => {
    expect(setupCardKey("welcomed", null)).toBe("argus.setup-card.welcomed");
  });
});
