import { expect, test } from "@playwright/test";

test.describe("Security Drift portal and triage UX", () => {
  test("Setup Wizard offers the plain-English Watch for security setting changes opt-in", async ({ page }) => {
    await page.route("**/api/onboarding/state", (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            hasApp: false,
            hasMailbox: false,
            hasJobs: false,
            tenant: "",
            mailbox: "",
          },
        },
      }),
    );

    await page.addInitScript(() => {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith("argus.setup-card.minimized")) localStorage.removeItem(k);
      }
      localStorage.setItem("argus.setup-card.welcomed", "1");
    });

    await page.goto("/dashboard");
    const getStarted = page.getByTestId("setup-get-started");
    if (await getStarted.isVisible().catch(() => false)) {
      await getStarted.click();
    }
    const checkbox = page.getByTestId("setup-include-drift");
    await expect(checkbox).toBeVisible();
    await expect(checkbox).not.toBeChecked();
    await checkbox.check();
    await expect(checkbox).toBeChecked();
  });

  test("Drift page renders plain-English changes, opens triage drawer with collapsed technical details, and switches to What's watched", async ({ page }) => {
    const sampleItem = {
      id: "drift-e2e-1",
      packId: "identity-core",
      kind: "changed",
      status: "open",
      label: "suspicious",
      area: "Sign-in rules",
      urgencyLabel: "Urgent",
      barTone: "danger",
      headline: "Sign-in rule turned off: MFA for partners",
      beforeHuman: "Enabled",
      nowHuman: "Turned off",
      actor: "alice@contoso.com",
      actorIp: "185.220.101.44",
      why: "Turning off a Conditional Access policy can leave sign-ins unprotected.",
      firstSeenAt: "2026-12-15T10:00:00.000Z",
      lastSeenAt: "2026-12-15T10:00:00.000Z",
      resolvedBy: null as string | null,
      resolvedAt: null as string | null,
      technical: {
        resourceType: "microsoft.entra.conditionalaccesspolicy",
        resourceName: "AADConditionalAccessPolicy-MFA for partners",
        resourceKey: "ca:1",
        diffs: [{ property: "State", expected: "enabled", current: "disabled" }],
        auditEvent: "Update conditional access policy",
      },
    };

    const overview = {
      configured: true,
      appChoice: "reporting",
      provisionedWithReporting: true,
      lastCheckedAt: "2026-12-15T10:00:00.000Z",
      counts: { open: 1, accepted: 0, ignored: 0, reverted: 0, all: 1 },
      packs: [
        {
          id: "identity-core",
          name: "Identity core",
          description: "Conditional Access, sign-in methods, tenant security, admin roles.",
          workload: "entra",
          workloadLabel: "Entra ID",
          setupNote: null,
          severity: "high",
          enabled: true,
          monitorId: "mon-1",
          baseline: {
            version: 1,
            resourceCount: 158,
            approvedBy: "admin",
            approvedAt: "2026-12-15T09:00:00.000Z",
          },
          watched: {
            groups: [
              { id: "signin-rules", title: "Sign-in & MFA rules", description: "Watches your 3 Conditional Access policies and 4 trusted locations", cadence: "Every 6h", countLabel: "7 rules" },
            ],
            roleDefinitionsCount: 143,
          },
          watchTypes: ["microsoft.entra.conditionalaccesspolicy"],
          snapshot: null,
        },
      ],
      items: [sampleItem],
    };

    await page.route("**/api/drift", (route) => route.fulfill({ json: { success: true, data: overview } }));
    await page.route("**/api/drift/items/drift-e2e-1", async (route) => {
      overview.items[0] = { ...sampleItem, status: "ignored", resolvedBy: "admin", resolvedAt: "2026-12-15T10:05:00.000Z" };
      overview.counts = { open: 0, accepted: 0, ignored: 1, reverted: 0, all: 1 };
      await route.fulfill({ json: { success: true, data: { item: overview.items[0], baselineVersion: null } } });
    });

    await page.goto("/drift");
    await expect(page.getByTestId("drift-workspace")).toBeVisible();
    await expect(page.getByTestId("drift-manage-jobs")).toHaveAttribute("href", "/jobs?tab=drift");

    await page.route("**/api/drift/check", (route) => route.fulfill({ json: { success: true, data: { checkedPacks: 1, openCount: 1 } } }));
    await page.getByTestId("drift-check-now").click();

    await expect(page.getByTestId("drift-item-row")).toContainText("Sign-in rule turned off: MFA for partners");
    await page.getByTestId("drift-item-row").click();
    const drawer = page.getByTestId("drift-detail-drawer");
    await expect(drawer).toBeVisible();
    await expect(page.getByTestId("drift-tech-box")).toHaveCount(0);
    // The Griffin31 line stays hidden after its X, also after a reload.
    await expect(page.getByTestId("griffin31-drift-line")).toContainText("Not sure this setting is right?");
    await expect(page.getByTestId("griffin31-drift-line").getByRole("link")).toHaveAttribute("href", "https://www.griffin31.com/");
    await page.getByTestId("griffin31-drift-line-hide").click();
    await expect(page.getByTestId("griffin31-drift-line")).toHaveCount(0);
    await page.reload();
    await page.getByTestId("drift-item-row").click();
    await expect(page.getByTestId("drift-tech-toggle")).toBeVisible();
    await expect(page.getByTestId("griffin31-drift-line")).toHaveCount(0);

    await page.getByTestId("drift-tech-toggle").click();
    await expect(page.getByTestId("drift-tech-box")).toContainText("microsoft.entra.conditionalaccesspolicy");

    await page.getByTestId("drift-action-ignore").click();
    await expect(page.getByTestId("drift-tab-open")).toContainText("Needs review (0)");
  });

  test("Jobs hosts Drift monitors tab and opens What's watched + baseline actions in SidePanel", async ({ page }) => {
    const overview = {
      configured: true,
      appChoice: "reporting",
      provisionedWithReporting: true,
      lastCheckedAt: "2026-12-15T10:00:00.000Z",
      counts: { open: 1, accepted: 0, ignored: 0, reverted: 0, all: 1 },
      packs: [
        {
          id: "identity-core",
          name: "Identity core",
          description: "Conditional Access, sign-in methods, tenant security, admin roles.",
          workload: "entra",
          workloadLabel: "Entra ID",
          setupNote: null,
          severity: "high",
          enabled: true,
          monitorId: "mon-1",
          baseline: {
            version: 1,
            resourceCount: 165,
            approvedBy: "admin",
            approvedAt: "2026-12-15T09:00:00.000Z",
          },
          watched: {
            groups: [
              {
                id: "signin-rules",
                title: "Sign-in & MFA rules",
                description: "Watches your 3 Conditional Access policies and 4 trusted locations",
                cadence: "Every 30m · 6h (Microsoft)",
                countLabel: "7 rules",
              },
            ],
            roleDefinitionsCount: 143,
          },
          watchTypes: ["microsoft.entra.conditionalaccesspolicy"],
          snapshot: null,
        },
      ],
      items: [{ id: "d1", packId: "identity-core", status: "open" }],
    };

    await page.route("**/api/drift", (route) => route.fulfill({ json: { success: true, data: overview } }));
    await page.goto("/jobs?tab=drift");
    await expect(page.getByTestId("jobs-tab-drift")).toBeVisible();
    const row = page.getByTestId("drift-job-row-identity-core");
    await expect(row).toBeVisible();
    await expect(row).toContainText("Every 30m · 6h (Microsoft)");

    await row.click();
    const drawer = page.getByTestId("drift-monitor-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId("drift-drawer-update-baseline")).toBeVisible();
    await expect(drawer.getByTestId("drift-drawer-toggle")).toHaveText("Pause");
    await expect(drawer).toContainText("Plus 143 built-in Entra role definitions");
    await expect(drawer.getByTestId("drift-drawer-open-inbox")).toHaveAttribute("href", "/drift");
  });

  test("Catalog surfaces Drift packs tab and detail drawer with collapsed technical details", async ({ page }) => {
    await page.goto("/catalog");
    await expect(page.getByTestId("catalog-drift-packs")).toBeVisible();
    await expect(page.getByTestId("catalog-drift-card-identity-core")).toBeVisible();

    await page.getByTestId("catalog-type-drift").click();
    await expect(page).toHaveURL(/\/catalog\?type=drift/);
    for (const id of [
      "identity-core",
      "intune-endpoint-security",
      "exchange-mail-security",
      "teams-governance",
      "defender-purview-compliance",
      "purview-retention",
    ]) {
      await expect(page.getByTestId(`catalog-drift-card-${id}`)).toBeVisible();
    }
    await expect(page.locator('[data-testid^="catalog-card-"]')).toHaveCount(0);

    await page.getByTestId("catalog-drift-card-identity-core").click();
    const drawer = page.getByTestId("catalog-drift-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("Conditional Access");
    await expect(page.getByTestId("catalog-drift-setup-note")).toHaveCount(0);
    await expect(page.getByTestId("catalog-drift-tech-box")).toHaveCount(0);
    await page.getByTestId("catalog-drift-tech-toggle").click();
    await expect(page.getByTestId("catalog-drift-tech-box")).toContainText("microsoft.entra.conditionalaccesspolicy");
    await page.keyboard.press("Escape");

    await page.getByTestId("catalog-drift-card-exchange-mail-security").click();
    await expect(page.getByTestId("catalog-drift-setup-note")).toContainText("Exchange.ManageAsApp");
  });

  test("Searching Everything in the Catalog finds drift packs, and other filters still hide them", async ({ page }) => {
    await page.goto("/catalog");
    const packs = page.getByTestId("catalog-drift-packs");
    const nothing = page.getByText("Nothing in the catalog matches");
    await expect(packs).toBeVisible();

    await page.getByTestId("catalog-search").fill("Teams governance");
    await expect(page.getByTestId("catalog-drift-card-teams-governance")).toBeVisible();
    await expect(page.locator('[data-testid^="catalog-drift-card-"]')).toHaveCount(1);
    await expect(nothing).toHaveCount(0);

    // Packs have no category, so a category hides them, also during a search.
    await page.getByTestId("catalog-category").selectOption("security");
    await expect(packs).toHaveCount(0);
    await expect(nothing).toBeVisible();
    await page.getByTestId("catalog-search").fill("");
    await expect(page.locator('[data-testid^="catalog-card-"]').first()).toBeVisible();
    await expect(packs).toHaveCount(0);
    await page.getByTestId("catalog-category").selectOption("all");
    await expect(packs).toBeVisible();

    await page.getByTestId("catalog-search").fill("zzz-no-such-pack-xyz");
    await expect(nothing).toBeVisible();
    await expect(packs).toHaveCount(0);

    // The Reports tab lists reports only.
    await page.getByTestId("catalog-search").fill("Teams governance");
    await page.getByTestId("catalog-type-report").click();
    await expect(packs).toHaveCount(0);
    await expect(nothing).toBeVisible();
  });

  test("A Catalog search stays on while a drift pack is learning", async ({ page }) => {
    // The page gets this from the server, which has no Drift app in E2E.
    await page.route("**/catalog", async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: (await res.text()).replaceAll('\\"configured\\":false', '\\"configured\\":true') });
    });
    const snapshot = { packId: "identity-core", jobId: "s1", status: "running", startedAt: new Date().toISOString(), autoApprove: true };
    await page.route("**/api/drift/packs/identity-core/enable", (route) =>
      route.fulfill({ json: { success: true, data: { status: "bootstrapping", snapshot } } }),
    );
    let polls = 0;
    await page.route("**/api/drift", async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      Object.assign(body.data.packs.find((p: { id: string }) => p.id === "identity-core"), { enabled: true, snapshot });
      await route.fulfill({ response: res, json: body });
      polls++;
    });

    await page.goto("/catalog");
    await page.getByTestId("catalog-search").fill("Identity core");
    const cards = page.locator('[data-testid^="catalog-drift-card-"]');
    await expect(cards).toHaveCount(1);
    await page.getByTestId("catalog-drift-enable-identity-core").click();
    await page.getByTestId("catalog-drift-drawer-enable").click();
    await expect(cards).toContainText("Learning…");

    // Polling loads every pack. The second poll starts after the first one was shown.
    await expect.poll(() => polls, { timeout: 15_000 }).toBeGreaterThan(1);
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("Learning…");
  });

  test("Purview retention pack can't turn on until an admin gives the role", async ({ page }) => {
    await page.goto("/catalog?type=drift");
    const card = page.getByTestId("catalog-drift-card-purview-retention");
    await expect(card).toBeVisible();
    await expect(page.getByTestId("catalog-drift-enable-purview-retention")).toHaveCount(0);

    await card.click();
    const optin = page.getByTestId("catalog-drift-role-optin");
    await expect(optin).toContainText("Needs the Compliance Administrator role");
    await expect(optin).toContainText("can also change compliance settings");
    // Drift isn't set up here, so there is nothing to give the role to yet.
    await expect(optin).toContainText("Set up Drift Monitoring first");
    await expect(page.getByTestId("catalog-drift-role-start")).toHaveCount(0);
    await expect(page.getByTestId("catalog-drift-drawer-enable")).toHaveCount(0);

    // Turning it on through the API is refused too, not only hidden in the UI.
    const res = await page.request.post("/api/drift/packs/purview-retention/enable");
    expect(res.status()).toBe(400);
    expect((await res.json()).error.message).toContain("Compliance Administrator");
  });

  for (const viewport of [{ width: 1280, height: 860 }, { width: 390, height: 844 }]) {
    test(`Retention pack gives the role after a warning, then can turn on (${viewport.width}px)`, async ({ page }) => {
      await page.setViewportSize(viewport);
      // The real pack list, as it looks once Drift is set up.
      let grantedAt: string | null = null;
      // The page gets this from the server, which has no Drift app in E2E.
      await page.route("**/catalog?type=drift", async (route) => {
        const res = await route.fetch();
        await route.fulfill({ response: res, body: (await res.text()).replaceAll('\\"configured\\":false', '\\"configured\\":true') });
      });
      await page.route("**/api/drift", async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        body.data.configured = true;
        for (const pack of body.data.packs) {
          if (pack.utcmRole) pack.utcmRole = { ...pack.utcmRole, granted: grantedAt !== null, grantedAt };
        }
        await route.fulfill({ response: res, json: body });
      });
      const session = {
        id: "role-e2e", mode: "role", authFlow: "device-code", phase: "awaiting_login",
        steps: [{ id: "login", label: "Sign in", status: "running" }],
        deviceCode: { userCode: "ROLE-CODE", verificationUri: "https://example.com/device", expiresAt: new Date(Date.now() + 600_000).toISOString(), intervalSec: 1 },
      };
      let deployBody: unknown = null;
      let signedIn = false;
      await page.route("**/api/integrations/microsoft365-drift/deploy/start", (route) => {
        deployBody = route.request().postDataJSON();
        return route.fulfill({ json: { success: true, data: session } });
      });
      await page.route(`**/api/integrations/microsoft365-drift/deploy/${session.id}`, (route) => {
        if (!signedIn) return route.fulfill({ json: { success: true, data: session } });
        grantedAt = "2026-12-23T10:00:00.000Z";
        return route.fulfill({ json: { success: true, data: { ...session, deviceCode: undefined, phase: "succeeded", steps: [{ id: "login", label: "Sign in", status: "done" }] } } });
      });

      await page.goto("/catalog?type=drift");
      await page.getByTestId("catalog-drift-card-purview-retention").click();
      const drawer = page.getByTestId("catalog-drift-drawer");
      await expect(drawer).toContainText("Retention policies");
      await expect(drawer).not.toContainText("Data Loss Prevention");

      await page.getByTestId("catalog-drift-role-start").click();
      await expect(page.getByTestId("catalog-drift-role-warning")).toContainText("DLP, retention and other compliance settings");
      await expect(page.getByTestId("catalog-drift-role-warning")).toContainText("Argus doesn't remove it");
      await drawer.getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByTestId("catalog-drift-role-warning")).toHaveCount(0);
      expect(deployBody).toBeNull();

      await page.getByTestId("catalog-drift-role-start").click();
      await page.getByTestId("catalog-drift-role-confirm").click();
      await expect.poll(() => deployBody).toEqual({ mode: "role", utcmExtraRoles: ["Compliance Administrator"] });
      await expect(page.getByTestId("catalog-drift-role-progress")).toContainText("ROLE-CODE");
      await expect(page.getByTestId("catalog-drift-drawer-enable")).toHaveCount(0);

      signedIn = true;
      await expect(page.getByTestId("catalog-drift-role-given")).toContainText("was given on 23 Dec 2026", { timeout: 15_000 });
      await expect(page.getByTestId("catalog-drift-role-optin")).toHaveCount(0);
      await expect(page.getByTestId("catalog-drift-drawer-enable")).toHaveText("Turn on");
      expect(await drawer.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    });
  }

  test("Drift panel never offers the extra role, and says how to remove one that was given", async ({ page }) => {
    const response = (data: unknown) => ({ json: { success: true, data } });
    await page.route("**/api/vault", (route) => route.fulfill(response({
      masterKeyPresent: true, configured: true, authMode: "certificate", entries: [],
      apps: { "microsoft365-drift": { configured: true, authMode: "certificate" } },
    })));
    await page.route("**/api/integrations", (route) => route.fulfill(response([
      { provider: "microsoft365", configured: true, status: "connected" },
      { provider: "microsoft365-drift", configured: true, status: "connected", config: { grantedScopes: ["ConfigurationMonitoring.ReadWrite.All"], missingScopes: [] } },
    ])));
    let extraRoles: unknown[] = [];
    await page.route("**/api/integrations/microsoft365-drift/app", (route) => route.fulfill(response({ app: "dedicated", extraRoles })));

    await page.goto("/settings/integrations?open=drift");
    const panel = page.getByTestId("drift-integration-detail");
    await expect(panel.getByTestId("drift-open-workspace")).toHaveAttribute("href", "/drift");
    await expect(panel).not.toContainText("Compliance Administrator");

    extraRoles = [{ name: "Compliance Administrator", grantedAt: "2026-12-23T10:00:00.000Z" }];
    await page.goto("/settings/integrations?open=drift");
    await expect(panel.getByTestId("integration-extra-role")).toContainText("given on 23 Dec 2026");
    await expect(panel.getByTestId("integration-extra-role").getByRole("link")).toHaveAttribute("href", /entra\.microsoft\.com/);
  });

  test("Catalog and Jobs surface plain-English license/permission failures instead of stuck Active/All clear", async ({ page }) => {
    const failedOverview = {
      configured: true,
      appChoice: "reporting",
      provisionedWithReporting: true,
      lastCheckedAt: "2026-12-15T10:00:00.000Z",
      counts: { open: 0, accepted: 0, ignored: 0, reverted: 0, all: 0 },
      packs: [
        {
          id: "defender-purview-compliance",
          name: "Purview compliance",
          description: "DLP, retention, sensitivity labels, protection alerts.",
          workload: "purview",
          workloadLabel: "Defender & Purview",
          setupNote: "Requires Exchange.ManageAsApp",
          severity: "high",
          enabled: false,
          monitorId: null,
          baseline: null,
          watched: {
            groups: [
              { id: "purview-dlp", title: "Data Loss Prevention (DLP)", description: "Watches DLP policies", cadence: "Every 6h (Microsoft)", countLabel: "Ready" },
            ],
            roleDefinitionsCount: 0,
          },
          watchTypes: ["microsoft.securityandcompliance.dlpcompliancepolicy"],
          snapshot: null,
          lastError: {
            reason: "license",
            badge: "Missing license",
            summary: "Your tenant doesn't appear to have the Microsoft 365 license required for Defender & Purview.",
            action: "Add an eligible Defender & Purview license in Microsoft 365, then retry.",
            technical: "Tenant does not have a valid Purview license.",
            at: "2026-12-15T10:05:00.000Z",
          },
        },
      ],
      items: [],
    };

    await page.route("**/api/drift", (route) => route.fulfill({ json: { success: true, data: failedOverview } }));
    await page.goto("/jobs?tab=drift");
    const row = page.getByTestId("drift-job-row-defender-purview-compliance");
    await expect(row).toBeVisible();
    await expect(row).toContainText("Missing license");
    await expect(row).toContainText("Needs setup");
    await expect(row).not.toContainText("All clear");

    await row.click();
    const drawer = page.getByTestId("drift-monitor-drawer");
    await expect(drawer.getByTestId("drift-drawer-error")).toContainText("license required for Defender & Purview");

    // Also verify Catalog shows Missing license + Retry + detail error after a failed enable
    await page.route("**/api/drift/packs/defender-purview-compliance/enable", (route) =>
      route.fulfill({
        status: 502,
        json: {
          success: false,
          error: { code: "GraphApiError", message: failedOverview.packs[0].lastError.summary },
        },
      }),
    );
    await page.goto("/catalog?type=drift");
    const enableBtn = page.getByTestId("catalog-drift-enable-defender-purview-compliance");
    if (await enableBtn.isVisible().catch(() => false)) {
      await enableBtn.click();
      const card = page.getByTestId("catalog-drift-card-defender-purview-compliance");
      await expect(card).toContainText("Missing license");
      await expect(enableBtn).toContainText("Retry");
      await card.click();
      await expect(page.getByTestId("catalog-drift-error")).toContainText("license required for Defender & Purview");
    }
  });

  test("a pack Microsoft refused to monitor never says Active, and can be tried again", async ({ page }) => {
    const pack = {
      id: "identity-core",
      name: "Identity core",
      description: "Conditional Access and sign-in settings.",
      workload: "entra",
      workloadLabel: "Entra ID",
      setupNote: null,
      severity: "high",
      enabled: true,
      monitorId: null as string | null,
      missingMonitor: true,
      baseline: { version: 1, resourceCount: 160, approvedBy: "admin", approvedAt: "2026-12-24T13:51:25.000Z" },
      watched: { groups: [], roleDefinitionsCount: 0 },
      watchTypes: [],
      snapshot: null,
      lastError: {
        reason: "limit",
        badge: "Daily limit reached",
        summary: "Microsoft isn't monitoring this pack, because it would go over your tenant's daily limit.",
        action: "Microsoft monitors up to 800 settings a day in this tenant.",
        technical: "Daily resource limit of 800 would be exceeded.",
        at: "2026-12-24T13:51:27.000Z",
      } as object | null,
    };
    const overview = {
      configured: true,
      appChoice: "dedicated",
      provisionedWithReporting: false,
      lastCheckedAt: "2026-12-24T14:00:00.000Z",
      counts: { open: 0, accepted: 0, ignored: 0, reverted: 0, all: 0 },
      packs: [pack],
      items: [],
    };
    await page.route("**/api/drift", (route) => route.fulfill({ json: { success: true, data: overview } }));

    await page.goto("/drift");
    await expect(page.getByTestId("drift-unmonitored")).toContainText("Microsoft isn't monitoring Identity core.");

    await page.goto("/jobs?tab=drift");
    const row = page.getByTestId("drift-job-row-identity-core");
    await expect(row).toContainText("Not monitored");
    await expect(row).toContainText("Daily limit reached");
    await expect(row).not.toContainText("Active");

    await row.click();
    const drawer = page.getByTestId("drift-monitor-drawer");
    await expect(drawer.getByTestId("drift-drawer-error")).toContainText("daily limit");
    await expect(drawer.getByText("Active", { exact: true })).toHaveCount(0);

    let sent: unknown;
    await page.route("**/api/drift/packs/identity-core/toggle", async (route) => {
      sent = route.request().postDataJSON();
      Object.assign(pack, { monitorId: "mon-1", missingMonitor: false, lastError: null });
      await route.fulfill({ json: { success: true, data: {} } });
    });
    await drawer.getByTestId("drift-drawer-retry-monitor").click();
    await expect(drawer.getByText("Active", { exact: true })).toBeVisible();
    await expect(drawer.getByTestId("drift-drawer-retry-monitor")).toHaveCount(0);
    expect(sent).toEqual({ enabled: true });
  });

  test("Turn on in the Catalog first warns that today's settings become normal", async ({ page }) => {
    // The page gets this from the server, which has no Drift app in E2E.
    await page.route("**/catalog?type=drift", async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: (await res.text()).replaceAll('\\"configured\\":false', '\\"configured\\":true') });
    });
    let enables = 0;
    await page.route("**/api/drift/packs/identity-core/enable", (route) => {
      enables++;
      const snapshot = { packId: "identity-core", jobId: "s1", status: "running", startedAt: new Date().toISOString(), autoApprove: true };
      return route.fulfill({ json: { success: true, data: { status: "bootstrapping", snapshot } } });
    });

    await page.goto("/catalog?type=drift");
    await page.getByTestId("catalog-drift-enable-identity-core").click();
    const warning = page.getByTestId("catalog-drift-baseline-warning");
    await expect(warning).toContainText("If one is already wrong, Argus won't tell you");
    expect(enables).toBe(0);

    // The Griffin31 line sits inside the warning. Its X hides only the line, also after a reload.
    const line = warning.getByTestId("griffin31-drift-line");
    await expect(line).toContainText("Not sure they're right? Griffin31 checks Microsoft 365 settings");
    await expect(line.getByRole("link")).toHaveAttribute("href", "https://www.griffin31.com/");
    await expect(line.getByRole("link")).toHaveAttribute("target", "_blank");
    await line.getByRole("button", { name: "Hide this line" }).click();
    await expect(line).toHaveCount(0);
    await expect(warning).toBeVisible();
    await page.reload();
    await page.getByTestId("catalog-drift-enable-identity-core").click();
    await expect(warning).toBeVisible();
    await expect(line).toHaveCount(0);

    // The next poll finds the starting settings saved. The panel shows it without a reload.
    await page.route("**/api/drift", async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      body.data.configured = true;
      Object.assign(body.data.packs.find((p: { id: string }) => p.id === "identity-core"), {
        enabled: true,
        monitorId: "mon-1",
        baseline: { version: 1, resourceCount: 1, approvedBy: "admin", approvedAt: new Date().toISOString() },
        snapshot: { packId: "identity-core", jobId: "s1", status: "approved", startedAt: new Date().toISOString(), autoApprove: true },
      });
      await route.fulfill({ response: res, json: body });
    });
    await page.getByTestId("catalog-drift-drawer-enable").click();
    await expect(warning).toHaveCount(0);
    expect(enables).toBe(1);
    await expect(page.getByTestId("catalog-drift-card-identity-core")).toContainText("Active in Jobs");
    await expect(page.getByTestId("catalog-drift-drawer-enable")).toHaveCount(0);
    await expect(warning).toHaveCount(0);
  });

  test("The learning bar keeps moving on the Drift page and in the monitor panel, and is still with reduced motion", async ({ page }) => {
    const snapshot = { packId: "identity-core", jobId: "s1", status: "running", startedAt: new Date().toISOString(), autoApprove: true };
    const pack = {
      id: "identity-core",
      name: "Identity core",
      description: "Conditional Access and sign-in settings.",
      workload: "entra",
      workloadLabel: "Entra ID",
      setupNote: null,
      severity: "high",
      enabled: true,
      monitorId: null,
      baseline: null,
      watched: { groups: [], roleDefinitionsCount: 0 },
      watchTypes: [],
      snapshot,
    };
    const overview = {
      configured: true, appChoice: "dedicated", provisionedWithReporting: false, lastCheckedAt: null,
      counts: { open: 0, accepted: 0, ignored: 0, reverted: 0, all: 0 }, packs: [pack], items: [],
    };
    await page.route("**/api/drift", (route) => route.fulfill({ json: { success: true, data: overview } }));
    await page.route("**/api/drift/packs/identity-core/snapshot", (route) => route.fulfill({ json: { success: true, data: snapshot } }));

    for (const place of ["page", "panel"]) {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto(place === "page" ? "/drift" : "/jobs?tab=drift");
      if (place === "panel") await page.getByTestId("drift-job-row-identity-core").click();
      const track = page
        .getByTestId(place === "page" ? "drift-learning-banner" : "drift-drawer-progress")
        .getByRole("progressbar", { name: "Learning your current setup" });
      await expect(track).toBeVisible();
      const bar = track.locator("div");
      const left = () => bar.evaluate((el) => el.getBoundingClientRect().left);
      // Still moving after the first full pass (1.6 s).
      await page.waitForTimeout(2000);
      const before = await left();
      await expect.poll(left).not.toBe(before);

      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(bar).toHaveCSS("animation-name", "none");
      // The new width applies a frame later, so wait for it.
      const trackBox = await track.boundingBox();
      await expect.poll(() => bar.boundingBox()).toEqual(trackBox);
    }
  });

  test("Replacing the saved settings warns before and at approval", async ({ page }) => {
    const pack = {
      id: "identity-core",
      name: "Identity core",
      description: "Conditional Access and sign-in settings.",
      workload: "entra",
      workloadLabel: "Entra ID",
      setupNote: null,
      severity: "high",
      enabled: true,
      monitorId: "mon-1",
      baseline: { version: 1, resourceCount: 1, approvedBy: "admin", approvedAt: "2026-12-24T13:51:25.000Z" },
      watched: { groups: [], roleDefinitionsCount: 0 },
      watchTypes: [],
      snapshot: null as object | null,
    };
    const overview = {
      configured: true, appChoice: "dedicated", provisionedWithReporting: false, lastCheckedAt: null,
      counts: { open: 0, accepted: 0, ignored: 0, reverted: 0, all: 0 }, packs: [pack], items: [],
    };
    await page.route("**/api/drift", (route) => route.fulfill({ json: { success: true, data: overview } }));
    await page.route("**/api/drift/packs/identity-core/snapshot", (route) => {
      pack.snapshot = {
        packId: "identity-core", jobId: "s1", status: "succeeded", startedAt: new Date().toISOString(), resourceCount: 1,
        groups: [{ id: "auth", title: "Security Defaults", count: 1, defaultOpen: true, items: [{ displayName: "Security Defaults", resourceType: "x" }] }],
      };
      return route.fulfill({ json: { success: true, data: pack.snapshot } });
    });

    await page.goto("/jobs?tab=drift");
    await page.getByTestId("drift-job-row-identity-core").click();
    await expect(page.getByTestId("drift-drawer-baseline-warning")).toContainText("including any that are already wrong");
    await page.getByTestId("drift-drawer-update-baseline").click();
    await page.getByTestId("drift-drawer-review-baseline").click();
    await expect(page.getByTestId("drift-approve-warning")).toContainText("including any that are already wrong");
    await expect(page.getByTestId("drift-approve-baseline")).toBeVisible();
  });

  test("Catalog links straight to the Drift panel while Drift isn't set up", async ({ page }) => {
    await page.goto("/catalog?type=drift");
    await expect(page.getByTestId("catalog-drift-card-identity-core").getByRole("link", { name: "Connect" })).toHaveAttribute("href", "/settings/integrations?open=drift");
    await page.getByTestId("catalog-drift-unconfigured").getByRole("link").click();
    await expect(page.getByTestId("drift-integration-detail")).toBeVisible();
  });
});
