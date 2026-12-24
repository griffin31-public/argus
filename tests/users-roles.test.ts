import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { NextRequest } from "next/server";

const MASTER = "a".repeat(64);
const dir = mkdtempSync(join(tmpdir(), "argus-roles-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = MASTER;
delete process.env.ARGUS_AUTH_MODE;

const { runMigrations } = await import("../src/db/migrate");
const { closeDb, getRawDb } = await import("../src/db/client");
const { usersDao } = await import("../src/db/dao/users");
const { auditDao } = await import("../src/db/dao/audit");
const { requiredRole, hasRole } = await import("../src/lib/auth/roles");
const { SESSION_COOKIE, createSessionToken } = await import("../src/lib/auth/access");
const users = await import("../src/services/auth/users");
const accounts = await import("../src/services/auth/accounts");
const { requireRole } = await import("../src/services/auth/identity");
const { proxy } = await import("../src/proxy");
const usersRoute = await import("../src/app/api/users/route");
const settingsRoute = await import("../src/app/api/settings/route");
const meRoute = await import("../src/app/api/auth/me/route");
const alertsRoute = await import("../src/app/api/alerts/route");
const alertRoute = await import("../src/app/api/alerts/[id]/route");
const updateRoute = await import("../src/app/api/system/update/route");
const integrationsRoute = await import("../src/app/api/integrations/route");
const { settingsDao } = await import("../src/db/dao/settings");
const { vaultService } = await import("../src/services/vault/vault");
const { formatEvent } = await import("../src/db/dao/activity-logs");

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  getRawDb().run("DELETE FROM users");
  accounts.resetAuthState();
});

const PW = "correct horse battery";

async function local(username: string, role: "admin" | "viewer") {
  return usersDao.create(username, await accounts.hashPassword(PW), { role });
}

async function asUser(username: string, url: string, method = "GET", extraHeaders: Record<string, string> = {}) {
  const { token } = await createSessionToken(MASTER, username);
  return proxy(new NextRequest(`http://localhost:8100${url}`, { method, headers: { cookie: `${SESSION_COOKIE}=${token}`, ...extraHeaders } }));
}

describe("role policy table", () => {
  test("reads need viewer; writes, secrets and users need admin", () => {
    expect(requiredRole("GET", "/api/jobs")).toBe("viewer");
    expect(requiredRole("POST", "/api/jobs")).toBe("admin");
    expect(requiredRole("PUT", "/api/automations/x")).toBe("admin");
    expect(requiredRole("GET", "/api/users")).toBe("admin");
    expect(requiredRole("GET", "/api/vault")).toBe("admin");
    expect(requiredRole("GET", "/api/backup")).toBe("admin");
    expect(requiredRole("GET", "/api/integrations/microsoft365/authorize")).toBe("admin");
    expect(requiredRole("GET", "/api/integrations/microsoft365/consent-url")).toBe("admin");
    expect(requiredRole("GET", "/api/integrations/microsoft365/mailboxes")).toBe("admin");
    expect(requiredRole("GET", "/api/integrations/microsoft365/audit")).toBe("admin");
    expect(requiredRole("GET", "/api/integrations/microsoft365-automation/audit")).toBe("admin");
    expect(requiredRole("GET", "/api/integrations")).toBe("viewer");
    expect(requiredRole("PUT", "/api/settings")).toBe("admin");
    expect(requiredRole("POST", "/api/automations/actions/a1/rollback")).toBe("admin");
    expect(requiredRole("POST", "/api/recipient-groups")).toBe("admin");
    expect(requiredRole("POST", "/api/auth/password")).toBe("viewer");
  });

  test("rank helpers", () => {
    expect(hasRole("admin", "viewer")).toBe(true);
    expect(hasRole("admin", "admin")).toBe(true);
    expect(hasRole("viewer", "admin")).toBe(false);
  });
});

describe("what a viewer can read", () => {
  /** The route's answer when the request goes through the proxy as `user`. */
  async function readAs(user: string, path: string, route: { GET: (req: Request) => Promise<Response> }) {
    const passed = await asUser(user, path);
    expect(passed.headers.get("x-middleware-next")).toBe("1");
    const role = passed.headers.get("x-middleware-request-x-argus-role") ?? "";
    return (await route.GET(new Request(`http://localhost${path}`, { headers: { "x-argus-role": role } }))).json();
  }

  test("the protected accounts are only in an admin's settings", async () => {
    await local("vera", "viewer");
    await local("ada", "admin");
    settingsDao.update({ timezone: "Europe/London", protectedPrincipals: [{ kind: "user", value: "bg@contoso.com", breakGlass: true }], protectedMode: "skip" });

    const viewer = await readAs("vera", "/api/settings", settingsRoute);
    expect(viewer.data.timezone).toBe("Europe/London");
    expect(viewer.data).not.toHaveProperty("protectedPrincipals");
    expect(viewer.data).not.toHaveProperty("protectedMode");
    expect(JSON.stringify(viewer)).not.toContain("bg@contoso.com");

    const admin = await readAs("ada", "/api/settings", settingsRoute);
    expect(admin.data.protectedPrincipals).toEqual([{ kind: "user", value: "bg@contoso.com", breakGlass: true }]);
    expect(admin.data.protectedMode).toBe("skip");

    settingsDao.update({ protectedPrincipals: [], protectedMode: "report" });
  });

  test("integrations say whether each one is set up, without the credentials", async () => {
    await local("vera", "viewer");
    const configured = async () => {
      const body = await readAs("vera", "/api/integrations", integrationsRoute as never);
      expect(JSON.stringify(body)).not.toContain("s3cret-value");
      return Object.fromEntries((body.data as { provider: string; configured: boolean }[]).map((i) => [i.provider, i.configured]));
    };
    expect(await configured()).toMatchObject({ microsoft365: false, "microsoft365-automation": false, "microsoft365-drift": false });

    const id = "11111111-2222-3333-4444-555555555555";
    for (const [k, v] of Object.entries({ tenantId: id, clientId: id, mailbox: "argus@contoso.com", clientSecret: "s3cret-value" })) vaultService.set(k, v);
    expect(await configured()).toMatchObject({ microsoft365: true, "microsoft365-automation": false });
    for (const [k, v] of Object.entries({ auto_clientId: id, auto_clientSecret: "s3cret-value" })) vaultService.set(k, v);
    expect(await configured()).toMatchObject({ microsoft365: true, "microsoft365-automation": true });
  });
});

describe("proxy role enforcement", () => {
  test("viewer reads, but writes get 403 with a clear message", async () => {
    await local("vera", "viewer");
    const read = await asUser("vera", "/api/jobs");
    expect(read.headers.get("x-middleware-next")).toBe("1");
    expect(read.headers.get("x-middleware-request-x-argus-role")).toBe("viewer");
    const write = await asUser("vera", "/api/jobs", "POST");
    expect(write.status).toBe(403);
    const body = await write.json();
    expect(body.error.code).toBe("ForbiddenError");
    expect(body.error.message).toContain("Viewer");
  });

  test("viewer cannot touch secrets or users; admin writes jobs", async () => {
    await local("vera", "viewer");
    expect((await asUser("vera", "/api/vault", "PUT")).status).toBe(403);
    expect((await asUser("vera", "/api/users")).status).toBe(403);
    expect((await asUser("vera", "/api/integrations/microsoft365/mailboxes")).status).toBe(403);
    expect((await asUser("vera", "/api/integrations/microsoft365/audit")).status).toBe(403);
    await local("ada", "admin");
    expect((await asUser("ada", "/api/jobs", "POST")).headers.get("x-middleware-next")).toBe("1");
    expect((await asUser("ada", "/api/integrations/microsoft365/mailboxes")).headers.get("x-middleware-next")).toBe("1");
    expect((await asUser("ada", "/api/integrations/microsoft365/audit")).headers.get("x-middleware-next")).toBe("1");
  });

  test("admin passes; client-sent identity/role headers are replaced", async () => {
    await local("ada", "admin");
    const res = await asUser("ada", "/api/users", "GET", { "x-argus-user": "spoofed", "x-argus-role": "viewer" });
    expect(res.headers.get("x-middleware-request-x-argus-user")).toBe("ada");
    expect(res.headers.get("x-middleware-request-x-argus-role")).toBe("admin");
  });

  test("disabled or deleted accounts are signed out at once", async () => {
    const u = await local("dina", "viewer");
    usersDao.update(u.id, { disabledAt: new Date().toISOString() });
    expect((await asUser("dina", "/api/jobs")).status).toBe(401);
    const page = await asUser("dina", "/dashboard");
    expect(page.status).toBe(307);
    expect(page.headers.get("set-cookie") ?? "").toContain(`${SESSION_COOKIE}=;`);
    expect((await asUser("ghost", "/api/jobs")).status).toBe(401);
  });

  test("anonymous: 401 for API, redirect for pages, health and sign-in stay public", async () => {
    expect((await proxy(new NextRequest("http://localhost:8100/api/jobs"))).status).toBe(401);
    const page = await proxy(new NextRequest("http://localhost:8100/jobs/abc?tab=runs"));
    expect(new URL(page.headers.get("location") ?? "").searchParams.get("next")).toBe("/jobs/abc?tab=runs");
    for (const p of ["/api/health", "/api/auth/setup", "/api/auth/login"]) {
      expect((await proxy(new NextRequest(`http://localhost:8100${p}`))).headers.get("x-middleware-next")).toBe("1");
    }
    // Removed: email reset and Microsoft sign-in are no longer public (or routes at all).
    for (const p of ["/api/auth/forgot", "/api/auth/providers", "/api/auth/microsoft/start", "/api/auth/microsoft/callback"]) {
      expect((await proxy(new NextRequest(`http://localhost:8100${p}`))).status).toBe(401);
    }
  });
});

describe("user management", () => {
  test("new users get a one-time password returned once to the admin, never stored in plain text", async () => {
    await local("ada", "admin");
    const res = await users.createUser({ username: "Dana", role: "viewer", displayName: " Dana Levi ", email: "Dana@Contoso.com" }, "ada");
    expect(res.user).toMatchObject({ username: "dana", displayName: "Dana Levi", email: "dana@contoso.com", mustChangePassword: true });
    expect(res.password).toHaveLength(14);
    expect(JSON.stringify(res.user)).not.toContain(res.password);
    expect(usersDao.findByUsername("dana")!.passwordHash).not.toContain(res.password);

    // The one-time password signs in once and forces a change.
    expect((await accounts.verifyLogin("dana", res.password)).mustChangePassword).toBe(true);
    // The sign-in already proved the one-time password, so choosing a new one doesn't ask for it again.
    await expect(accounts.changePassword("dana", undefined, res.password)).rejects.toThrow(/different/);
    await accounts.changePassword("dana", undefined, "dana's own password");
    expect(usersDao.findByUsername("dana")!.mustChangePassword).toBe(false);
    await expect(accounts.verifyLogin("dana", res.password)).rejects.toThrow(/incorrect/);

    // From then on, changing it needs the current password, and a wrong one says so.
    await expect(accounts.changePassword("dana", undefined, "another password 1")).rejects.toThrow(/current password/i);
    await expect(accounts.changePassword("dana", "wrong password!", "another password 1")).rejects.toThrow(/current password is incorrect/i);
    await accounts.changePassword("dana", "dana's own password", "another password 1");
    accounts.resetAuthState();

    // Reset gives a new one-time password, forces a change again and ends their sessions.
    const dana = usersDao.findByUsername("dana")!;
    const reset = await users.resetUserPassword(dana.id, "ada");
    expect(reset.password).toHaveLength(14);
    expect(reset.password).not.toBe(res.password);
    const after = usersDao.findById(dana.id)!;
    expect(after.mustChangePassword).toBe(true);
    expect(after.sessionsRevokedAt).not.toBeNull();
    await expect(accounts.verifyLogin("dana", "dana's own password")).rejects.toThrow(/incorrect/);
    expect((await accounts.verifyLogin("dana", reset.password)).username).toBe("dana");

    expect(users.updateUser(dana.id, { role: "admin" }, "ada").role).toBe("admin");
    const actions = auditDao.list(10).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["user.create", "user.role_change", "user.password_reset"]));
  });

  test("admins edit a user's name and email; email is optional and validated", async () => {
    await local("ada", "admin");
    const { user } = await users.createUser({ username: "eli", role: "viewer" }, "ada");
    expect(user.email).toBeNull();
    expect(users.updateUser(user.id, { email: "Eli@Contoso.com", displayName: "Eli" }, "ada")).toMatchObject({
      email: "eli@contoso.com",
      displayName: "Eli",
    });
    expect(users.updateUser(user.id, { email: "" }, "ada").email).toBeNull();
    expect(() => users.updateUser(user.id, { email: "not-an-email" }, "ada")).toThrow(/Invalid email/);
    expect(auditDao.list(5).some((a) => a.action === "user.email_change")).toBe(true);
  });

  test("the last active admin can't be demoted, disabled or removed", async () => {
    const ada = await local("ada", "admin");
    await local("bob", "viewer");
    expect(() => users.updateUser(ada.id, { role: "viewer" }, "bob")).toThrow(/at least one active admin/);
    expect(() => users.updateUser(ada.id, { disabled: true }, "bob")).toThrow(/at least one active admin/);
    expect(() => users.deleteUser(ada.id, "bob")).toThrow(/at least one active admin/);
    const second = await local("cy", "admin");
    expect(users.updateUser(ada.id, { role: "viewer" }, "cy").role).toBe("viewer");
    expect(() => users.updateUser(second.id, { disabled: true }, "bob")).toThrow(/at least one active admin/);
  });

  test("admins can't disable or remove themselves", async () => {
    const ada = await local("ada", "admin");
    await local("cy", "admin");
    expect(() => users.updateUser(ada.id, { disabled: true }, "ada")).toThrow(/your own account/);
    expect(() => users.deleteUser(ada.id, "ada")).toThrow(/your own account/);
  });

  test("duplicate and invalid usernames are rejected", async () => {
    await local("ada", "admin");
    await expect(users.createUser({ username: "ADA", role: "viewer" }, "x")).rejects.toThrow(/already exists/);
    await expect(users.createUser({ username: "a", role: "viewer" }, "x")).rejects.toThrow(/Invalid username/);
    await expect(users.createUser({ username: "zed", role: "viewer", email: "zed.com" }, "x")).rejects.toThrow(/Invalid email/);
  });

  test("disabled accounts can't sign in", async () => {
    const u = await local("dina", "viewer");
    usersDao.update(u.id, { disabledAt: new Date().toISOString() });
    await expect(accounts.verifyLogin("dina", PW)).rejects.toThrow(/incorrect/);
  });

  test("host recovery re-enables and promotes a local account", async () => {
    const u = await local("ada", "viewer");
    usersDao.update(u.id, { disabledAt: new Date().toISOString() });
    expect((await accounts.resetPassword("ada", "recovered password!")).created).toBe(false);
    const after = usersDao.findById(u.id)!;
    expect(after.role).toBe("admin");
    expect(after.disabledAt).toBeNull();
  });

  test("POST /api/users validates the role", async () => {
    const res = await usersRoute.POST(
      new Request("http://x/api/users", {
        method: "POST",
        headers: { "content-type": "application/json", "x-argus-user": "ada" },
        body: JSON.stringify({ username: "zed", role: "operator" }),
      }),
    );
    expect(res.status).toBe(400);
  });

  test("POST /api/users returns the one-time password once", async () => {
    await local("ada", "admin");
    const res = await usersRoute.POST(
      new Request("http://x/api/users", {
        method: "POST",
        headers: { "content-type": "application/json", "x-argus-user": "ada" },
        body: JSON.stringify({ username: "zed", role: "viewer" }),
      }),
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.user.username).toBe("zed");
    expect(body.data.user.passwordHash).toBeUndefined();
    expect(body.data.password).toHaveLength(14);
  });
});

describe("requireRole (Enforce guard)", () => {
  const req = (role: string) => new Request("http://x", { headers: { "x-argus-role": role } });
  test("viewers can't enforce, admins can", () => {
    expect(() => requireRole(req("viewer"), "admin", "switch an automation to Enforce")).toThrow(/Only Admins/);
    expect(() => requireRole(req("admin"), "admin", "x")).not.toThrow();
  });
});

describe("a request without a known role", () => {
  const ctx = { params: Promise.resolve({ id: "missing" }) };
  /** Every route that reads the role itself. */
  const routes: [string, (req: Request) => Promise<Response>][] = [
    ["GET /api/auth/me", (r) => meRoute.GET(r)],
    ["GET /api/settings", (r) => settingsRoute.GET(r)],
    ["GET /api/alerts", (r) => alertsRoute.GET(r)],
    ["GET /api/alerts/:id", (r) => alertRoute.GET(r, ctx)],
    ["GET /api/system/update", (r) => updateRoute.GET(r)],
    ["GET /api/system/update?log=1", (r) => updateRoute.GET(new Request(`${r.url}?log=1`, r))],
    ["POST /api/system/update", (r) => updateRoute.POST(new Request(r, { method: "POST", body: "{}" }))],
  ];
  const withRole = (role?: string) => new Request("http://localhost/x", { headers: role === undefined ? {} : { "x-argus-role": role } });
  const signInOff = async (run: () => Promise<void> | void) => {
    process.env.ARGUS_AUTH_MODE = "off";
    try {
      await run();
    } finally {
      delete process.env.ARGUS_AUTH_MODE;
    }
  };

  test.each(routes)("%s refuses it", async (_name, call) => {
    for (const role of [undefined, "", "Admin", "owner", "constructor"]) {
      const res = await call(withRole(role));
      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe("UnauthorizedError");
    }
  });

  test.each(routes)("%s accepts it when sign-in is turned off", async (_name, call) => {
    await signInOff(async () => {
      expect([401, 403]).not.toContain((await call(withRole())).status);
    });
  });

  test("the Enforce guard refuses it, unless sign-in is turned off", async () => {
    expect(() => requireRole(withRole(), "admin", "x")).toThrow("Sign in to Argus");
    expect(() => requireRole(withRole("owner"), "admin", "x")).toThrow("Sign in to Argus");
    await signInOff(() => {
      expect(() => requireRole(withRole(), "admin", "x")).not.toThrow();
      // A role that is there still counts, and an unknown one is still refused.
      expect(() => requireRole(withRole("viewer"), "admin", "x")).toThrow(/Only Admins/);
      expect(() => requireRole(withRole("owner"), "admin", "x")).toThrow("Sign in to Argus");
    });
  });

  test("routes read the role only through requestRole, which never guesses", () => {
    const api = path.join(import.meta.dir, "../src/app/api");
    const direct = [...new Bun.Glob("**/*.ts").scanSync(api)].filter((f) => /ROLE_HEADER|x-argus-role/.test(readFileSync(path.join(api, f), "utf8")));
    expect(direct).toEqual([]);
  });
});

describe("user events in Activity", () => {
  test("role changes read clearly and show who did it", () => {
    expect(formatEvent("user.role_change", "info", null, JSON.stringify({ username: "dana", actor: "ada", from: "Viewer", to: "Admin" }))).toBe(
      "Role changed: dana (Viewer → Admin) by ada",
    );
    expect(formatEvent("auth.login", "info", null, JSON.stringify({ username: "mia", method: "microsoft" }))).toBe(
      "Signed in with Microsoft: mia",
    );
  });
});

describe("one-time password gate", () => {
  test("until they choose a password, only the change-password page and its API work", async () => {
    const u = await local("olga", "viewer");
    usersDao.update(u.id, { mustChangePassword: true });
    const api = await asUser("olga", "/api/jobs");
    expect(api.status).toBe(403);
    expect((await api.json()).error.code).toBe("PasswordChangeRequired");
    const page = await asUser("olga", "/dashboard?x=1");
    expect(page.status).toBe(307);
    const loc = new URL(page.headers.get("location") ?? "");
    expect(loc.pathname).toBe("/change-password");
    expect(loc.searchParams.get("next")).toBe("/dashboard?x=1");
    for (const p of ["/change-password", "/api/auth/password", "/api/auth/me"]) {
      expect((await asUser("olga", p, p === "/api/auth/password" ? "POST" : "GET")).headers.get("x-middleware-next")).toBe("1");
    }
    usersDao.update(u.id, { mustChangePassword: false });
    expect((await asUser("olga", "/api/jobs")).headers.get("x-middleware-next")).toBe("1");
  });
});
