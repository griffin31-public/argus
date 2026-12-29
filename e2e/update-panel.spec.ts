import { expect, test, type Page } from "@playwright/test";

const OLD_COMMIT = "a".repeat(40);
const NEW_COMMIT = "b".repeat(40);

test("sidebar shows Security badge and Update panel renders release highlights and upgrade gate", async ({ page }) => {
  const baseView = {
    build: {
      version: "v0.7.0",
      commit: OLD_COMMIT,
      shortCommit: "aaaaaaa",
      date: "2026-12-13T10:00:00.000Z",
      branch: "main",
    },
    admin: true,
    check: {
      allowed: true,
      enabled: true,
      last: {
        checkedAt: "2026-12-14T08:00:00.000Z",
        commit: OLD_COMMIT,
        state: "available",
        latestVersion: "v0.7.2",
        notesHash: "c".repeat(64),
        latestDate: "2026-12-18T10:00:00.000Z",
        latestCommit: NEW_COMMIT,
        releaseUrl: "https://github.com/griffin31-public/argus/releases/tag/v0.7.2",
        releasesAhead: 2,
        hasSecurity: true,
        migrations: 1,
        upgradeNotes: "**Upgrading to v0.7.2:** Check alert retention.",
        highlights: [
          {
            category: "security",
            items: [{ text: "Tighten proxy header validation", version: "v0.7.1" }],
          },
          {
            category: "features",
            items: [{ text: "Weekly digest summary option", version: "v0.7.2" }],
          },
        ],
      },
    },
    updater: { installed: true },
    status: null,
    requested: false,
    canUpdate: true,
  };

  let postedBody: Record<string, unknown> | null = null;
  await page.route("**/api/system/update", async (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      postedBody = JSON.parse(req.postData() ?? "{}") as Record<string, unknown>;
      await route.fulfill({
        json: {
          success: true,
          data: { ...baseView, requested: true, canUpdate: false, block: "running" },
        },
      });
      return;
    }
    await route.fulfill({ json: { success: true, data: baseView } });
  });

  await page.goto("/dashboard");
  await expect(page.getByTestId("update-line")).toContainText("v0.7.0");
  await expect(page.getByTestId("update-badge")).toContainText("Security update");

  await page.getByTestId("update-line").click();
  await expect(page.getByTestId("update-panel")).toBeVisible();
  await expect(page.getByTestId("update-panel")).toContainText("Running v0.7.0");
  await expect(page.getByTestId("update-panel")).toContainText("Stable releases");
  await expect(page.getByTestId("update-security-notice")).toBeVisible();
  await expect(page.getByTestId("update-facts")).toContainText("v0.7.2");
  await expect(page.getByTestId("update-facts")).toContainText("1 security fix");
  await expect(page.getByTestId("update-highlights")).toHaveCount(0);

  await page.getByTestId("update-details-toggle").click();
  await expect(page.getByTestId("update-highlights")).toContainText("Security");
  await expect(page.getByTestId("update-highlights")).toContainText("Feature");
  await expect(page.getByTestId("update-highlights")).toContainText("Tighten proxy header validation");
  await expect(page.getByTestId("update-highlights")).toContainText("v0.7.1");

  await expect(page.getByTestId("update-now")).toBeDisabled();
  await page.getByTestId("update-notes-read").check();
  await expect(page.getByTestId("update-now")).toBeEnabled();

  await page.getByTestId("update-now").click();
  await expect.poll(() => postedBody).toEqual({
    action: "update",
    notesRead: true,
    expectedCommit: NEW_COMMIT,
    expectedVersion: "v0.7.2",
    expectedNotesHash: "c".repeat(64),
  });
});

test("up-to-date install shows version without badge and explains no newer stable release", async ({ page }) => {
  await page.route("**/api/system/update", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          build: {
            version: "v0.7.0",
            commit: OLD_COMMIT,
            shortCommit: "aaaaaaa",
            date: "2026-12-13T10:00:00.000Z",
            branch: "main",
          },
          admin: true,
          check: {
            allowed: true,
            enabled: true,
            last: {
              checkedAt: "2026-12-14T08:00:00.000Z",
              commit: OLD_COMMIT,
              state: "up-to-date",
              latestVersion: "v0.7.0",
            },
          },
          updater: { installed: true },
          status: null,
          requested: false,
          canUpdate: false,
          block: "up-to-date",
        },
      },
    }),
  );

  await page.goto("/dashboard");
  await expect(page.getByTestId("update-line")).toContainText("v0.7.0");
  await expect(page.getByTestId("update-badge")).toHaveCount(0);

  await page.getByTestId("update-line").click();
  await expect(page.getByTestId("update-panel")).toContainText("No newer stable release on GitHub.");
  await expect(page.getByTestId("update-now")).toHaveCount(0);
});

test("clicking Update now when GitHub says up-to-date clears the error banner instead of showing both", async ({ page }) => {
  const build = {
    version: "v0.7.0",
    commit: OLD_COMMIT,
    shortCommit: "aaaaaaa",
    date: "2026-12-13T10:00:00.000Z",
    branch: "main",
  };
  const availableView = {
    build,
    admin: true,
    check: {
      allowed: true,
      enabled: true,
      last: {
        checkedAt: "2026-12-14T08:00:00.000Z",
        commit: OLD_COMMIT,
        state: "available",
        latestVersion: "v0.7.1",
        latestCommit: NEW_COMMIT,
      },
    },
    updater: { installed: true },
    status: null,
    requested: false,
    canUpdate: true,
  };
  const upToDateView = {
    build,
    admin: true,
    check: {
      allowed: true,
      enabled: true,
      last: {
        checkedAt: "2026-12-14T08:05:00.000Z",
        commit: OLD_COMMIT,
        state: "up-to-date",
        latestVersion: "v0.7.0",
      },
    },
    updater: { installed: true },
    status: null,
    requested: false,
    canUpdate: false,
    block: "up-to-date",
  };

  let upToDate = false;
  await page.route("**/api/system/update", async (route) => {
    if (route.request().method() === "POST") {
      upToDate = true;
      await route.fulfill({
        status: 409,
        json: { success: false, error: { code: "CONFLICT", message: "Argus is up to date." } },
      });
      return;
    }
    await route.fulfill({ json: { success: true, data: upToDate ? upToDateView : availableView } });
  });

  await page.goto("/dashboard");
  await page.getByTestId("update-line").click();
  await page.getByTestId("update-now").click();

  await expect(page.getByTestId("update-panel")).toContainText("No newer stable release on GitHub.");
  await expect(page.getByTestId("update-panel")).not.toContainText("Couldn't do that");
});

for (const [block, text, command] of [
  ["manual-bridge", "This update can't be installed from Argus.", "Manual bridge"],
  ["request-stale", "The update request expired or isn't valid.", "./install.sh doctor"],
  ["branch", "This server runs from your own branch (dev)", "./install.sh doctor"],
  ["custom", "This server runs a changed copy of Argus", "./install.sh doctor"],
  ["no-updater", "Argus can't update itself yet.", "./install.sh updater on"],
  ["truncated", "upgrade notes are incomplete"],
] as const) {
  test(`discovery still works but ${block} never offers an update`, async ({page}) => {
    await page.route("**/api/system/update", async route => {
      await route.fulfill({json:{success:true,data:{
        build:{version:"v0.7.0",commit:OLD_COMMIT,shortCommit:"aaaaaaa",branch:block==="branch"?"dev":"v0.7.0",date:null},
        admin:true,check:{allowed:true,enabled:true,last:{state:"available",commit:OLD_COMMIT,latestCommit:NEW_COMMIT,latestVersion:"v0.7.1",checkedAt:new Date().toISOString()}},
        updater:{installed:true},status:null,requested:false,canUpdate:false,block,
      }}});
    });
    await page.goto("/dashboard");
    await page.getByTestId("update-line").click();
    await expect(page.getByTestId("update-panel")).toContainText(text);
    const panel = page.getByTestId("update-panel");
    if (block !== "branch") await expect(panel).toContainText("Stable releases");
    if (command) {
      await expect(panel.getByTestId("update-command")).toContainText(command);
      await expect(panel.getByRole("button", {name:"Copy", exact:true})).toBeVisible();
    } else await expect(panel.getByTestId("update-command")).toHaveCount(0);
    await expect(page.getByTestId("update-now")).toHaveCount(0);
    await expect(page.getByTestId("update-notes-read")).toHaveCount(0);
  });
}

test("a GitHub refusal says so and when to try again, not that the server needs a manual update", async ({ page }) => {
  const retryAt = new Date(Date.now() + 20 * 60_000).toISOString();
  const error = "GitHub is limiting requests from this network";
  let hasLog = false;
  await page.route("**/api/system/update", (route) =>
    route.fulfill({ json: { success: true, data: {
      build: { version: "v0.7.0", commit: OLD_COMMIT, shortCommit: "aaaaaaa", branch: "main", date: null },
      admin: true,
      check: { allowed: true, enabled: true, last: { state: "unreachable", failed: { at: new Date().toISOString(), error, retryAt }, commit: OLD_COMMIT, checkedAt: new Date().toISOString() } },
      updater: { installed: true },
      status: { state: "failed", step: 1, steps: 5, message: `${error}. Nothing was changed.`, retryAt },
      hasLog,
      requested: false,
      canUpdate: false,
      block: "unreachable",
    } } }),
  );
  await page.goto("/dashboard");
  await page.getByTestId("update-line").click();
  const panel = page.getByTestId("update-panel");
  await expect(panel).toContainText(/network\. Nothing was changed\. Try again after \d\d:\d\d\./);
  await expect(panel).toContainText(/network\. Try again after \d\d:\d\d\./);
  await expect(panel).not.toContainText("INSTALL.md");
  await expect(panel.getByRole("link", { name: "Download the log" })).toHaveCount(0);
  await expect(page.getByTestId("update-now")).toHaveCount(0);
  // The link is there only when the last update left a log.
  hasLog = true;
  await page.reload();
  await page.getByTestId("update-line").click();
  await expect(panel.getByRole("link", { name: "Download the log" })).toBeVisible();
});

test("a failed check keeps the last good answer on screen, without Update now", async ({ page }) => {
  await page.route("**/api/system/update", (route) =>
    route.fulfill({ json: { success: true, data: {
      build: { version: "v0.7.0", commit: OLD_COMMIT, shortCommit: "aaaaaaa", branch: "main", date: null },
      admin: true,
      check: { allowed: true, enabled: true, last: {
        state: "available", commit: OLD_COMMIT, latestCommit: NEW_COMMIT, latestVersion: "v0.7.1", releasesAhead: 1,
        checkedAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
        highlights: [{ category: "fixes", items: [{ text: "A fix worth having", version: "v0.7.1" }] }],
        failed: { at: new Date().toISOString(), error: "Couldn't reach github.com from this server" },
      } },
      updater: { installed: true }, status: null, hasLog: false, requested: false, canUpdate: false, block: "unreachable",
    } } }),
  );
  await page.goto("/dashboard");
  await page.getByTestId("update-line").click();
  const panel = page.getByTestId("update-panel");
  await expect(panel).toContainText("Couldn't reach github.com from this server. Try again later.");
  await expect(panel).toContainText("v0.7.1");
  await expect(panel).toContainText("1 bug fix");
  await expect(panel).toContainText(/Checked 3 ?h/);
  await expect(page.getByTestId("update-now")).toHaveCount(0);
});

/** A server whose answers the test changes, and every step the panel showed, also across reloads. */
async function updatingServer(page: Page, previous: Record<string, unknown>) {
  const server = {
    /** How many of the next requests get no answer. */
    silent: 0,
    view: {
      build: { version: "v0.7.0", commit: OLD_COMMIT, shortCommit: "aaaaaaa", branch: "main", date: null },
      admin: true,
      check: { allowed: true, enabled: true, last: { state: "available", commit: OLD_COMMIT, latestCommit: NEW_COMMIT, latestVersion: "v0.7.1", releasesAhead: 1, checkedAt: new Date().toISOString() } },
      updater: { installed: true }, status: previous, hasLog: false, requested: false, canUpdate: true,
    } as Record<string, unknown>,
    running(step: number) {
      this.view = { ...this.view, requested: false, canUpdate: false, block: "running", status: { state: "running", step, steps: 5, source: "portal", startedAt: "2026-12-20T10:00:00.000Z", to: NEW_COMMIT } };
    },
  };
  await page.route("**/api/system/update", (route) => {
    if (server.silent > 0) {
      server.silent--;
      return route.abort();
    }
    // Update now only writes a request: the last update's result stays until the updater starts.
    if (route.request().method() === "POST") server.view = { ...server.view, requested: true, canUpdate: false, block: "running" };
    return route.fulfill({ json: { success: true, data: server.view } });
  });
  await page.addInitScript(() => {
    const seen = JSON.parse(sessionStorage.getItem("steps") ?? "[]") as number[];
    new MutationObserver(() => {
      const now = [...document.querySelectorAll<HTMLElement>('[data-testid="update-steps"] > li')].findIndex((li) => li.dataset.state === "now") + 1;
      if (!now || seen.at(-1) === now) return;
      seen.push(now);
      sessionStorage.setItem("steps", JSON.stringify(seen));
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-state"] });
  });
  await page.clock.install();
  return server;
}

for (const [previous, end] of [
  [{ state: "succeeded", step: 5, steps: 5, source: "portal", to: OLD_COMMIT }, "succeeded"],
  [{ state: "failed", step: 3, steps: 5, source: "portal", message: "The one before failed." }, "rolled-back"],
] as const) {
  test(`after an update that ${previous.state}, the steps of the next one only move forward, until it ${end}`, async ({ page }) => {
    const server = await updatingServer(page, previous);
    const panel = page.getByTestId("update-panel");
    const now = panel.locator('[data-testid="update-steps"] > li[data-state="now"]');
    const open = () => page.getByTestId("update-line").click();
    const poll = (times = 1) => page.clock.runFor(times * 2000);

    await page.goto("/dashboard");
    await open();
    await page.getByTestId("update-now").click();
    await expect(now).toContainText("Check the release and this server");
    await expect(panel).toContainText("step 1 of 5");
    await expect(panel).not.toContainText("The one before failed.");
    await page.reload();
    await open();
    await expect(now).toContainText("Check the release and this server");

    server.running(2);
    await poll();
    await expect(now).toContainText("Download the new version");
    // One request that fails doesn't mean that Argus is restarting.
    server.silent = 1;
    await poll();
    await expect.poll(() => server.silent).toBe(0);
    await poll();
    await expect(now).toContainText("Download the new version");
    await page.reload();
    await open();
    await expect(now).toContainText("Download the new version");

    server.running(3);
    await poll();
    await expect(now).toContainText("Stop Argus and back up the database");
    server.silent = Infinity;
    await expect(async () => {
      await poll();
      await expect(panel).toContainText("Argus is offline while it starts.", { timeout: 200 });
    }).toPass();
    await expect(now).toContainText("Start the new version");
    // Closing and opening it again while Argus is offline doesn't take it back.
    await panel.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(panel).toHaveCount(0);
    await open();
    await expect(now).toContainText("Start the new version");

    server.running(5);
    server.silent = 0;
    await poll();
    await expect(now).toContainText("Check Argus is healthy");

    if (end === "succeeded") {
      server.view = {
        ...server.view,
        build: { version: "v0.7.1", commit: NEW_COMMIT, shortCommit: "bbbbbbb", branch: "main", date: null },
        status: { state: "succeeded", step: 5, steps: 5, source: "portal", to: NEW_COMMIT },
        block: "not-checked",
        check: { allowed: true, enabled: true, last: null },
      };
      await poll();
      // The page reloads on the new version, which closes the panel.
      await expect(panel).toHaveCount(0);
      await expect(page.getByTestId("update-line")).toContainText("v0.7.1");
      await expect(page.getByTestId("update-badge")).toHaveCount(0);
    } else {
      server.view = { ...server.view, status: { state: "rolled-back", step: 5, steps: 5, source: "portal", message: "The new version didn't start." }, canUpdate: true, block: undefined };
      await poll();
      await expect(page.getByTestId("update-failed")).toContainText("Argus went back to v0.7.0");
      await expect(page.getByTestId("update-failed")).toContainText("The new version didn't start.");
      await expect(page.getByTestId("update-steps")).toHaveCount(0);
      await expect(page.getByTestId("update-now")).toHaveText("Try again");
    }
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("steps")!))).toEqual([1, 2, 3, 4, 5]);
  });
}

test("real update endpoint and the panel agree on installed build and check policy", async ({page,request})=>{
  const response=await request.get("/api/system/update");
  expect(response.status()).toBe(200);
  const {data}=await response.json();
  expect(data.admin).toBe(true);
  await page.goto("/dashboard");
  await page.getByTestId("update-line").click();
  await expect(page.getByTestId("update-panel")).toBeVisible();
  if(data.build.version)await expect(page.getByTestId("update-panel")).toContainText(data.build.version);
  await expect(page.getByTestId("update-now")).toHaveCount(data.canUpdate?1:0);
  if(!data.check.allowed) await expect(page.getByTestId("update-check-switch")).toHaveCount(0);
  else await expect(page.getByTestId("update-check-switch")).toHaveJSProperty("checked",data.check.enabled);
});
