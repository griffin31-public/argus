import { describe, test, expect, beforeAll, afterAll, spyOn } from "bun:test";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MASTER = "c".repeat(64);
const dir = mkdtempSync(join(tmpdir(), "argus-auth-"));
const prev = { key: process.env.ARGUS_MASTER_KEY, db: process.env.ARGUS_DB_PATH, mode: process.env.ARGUS_AUTH_MODE };
const ADMIN_ENV = ["ARGUS_ADMIN_USERNAME", "ARGUS_ADMIN_PASSWORD", "ARGUS_ADMIN_PASSWORD_FILE", "ARGUS_CONTAINER_NAME", "ARGUS_COMPOSE_SERVICE"] as const;
for (const k of ADMIN_ENV) delete process.env[k];
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = MASTER;
delete process.env.ARGUS_AUTH_MODE;

const { runMigrations } = await import("../src/db/migrate");
const { closeDb, getRawDb } = await import("../src/db/client");
const { usersDao } = await import("../src/db/dao/users");
const { auditDao } = await import("../src/db/dao/audit");
const { endedSessionsDao } = await import("../src/db/dao/ended-sessions");
const accounts = await import("../src/services/auth/accounts");
const { ensureFirstAdmin, resetFirstAdminState } = await import("../src/services/auth/first-admin");
const setupRoute = await import("../src/app/api/auth/setup/route");
const loginRoute = await import("../src/app/api/auth/login/route");
const logoutRoute = await import("../src/app/api/auth/logout/route");
const passwordRoute = await import("../src/app/api/auth/password/route");
const meRoute = await import("../src/app/api/auth/me/route");
const { readSessionToken, readSession, readCookie, SESSION_COOKIE } = await import("../src/lib/auth/access");
const { resolveIdentity } = await import("../src/services/auth/identity");

beforeAll(() => {
  runMigrations();
  accounts.resetAuthState();
});
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
  for (const k of ADMIN_ENV) delete process.env[k];
  for (const [k, v] of [["ARGUS_MASTER_KEY", prev.key], ["ARGUS_DB_PATH", prev.db], ["ARGUS_AUTH_MODE", prev.mode]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://localhost:8100${url}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}
const cookieUser = async (res: Response) => {
  const raw = res.headers.get("set-cookie") ?? "";
  const token = decodeURIComponent(raw.split(";")[0]!.split("=")[1] ?? "");
  return readSessionToken(MASTER, token);
};

describe("first admin from the host", () => {
  const lines: string[] = [];
  const log = (l: string) => void lines.push(l);
  const reset = () => {
    getRawDb().run("DELETE FROM users");
    for (const k of ADMIN_ENV) delete process.env[k];
    lines.length = 0;
    // Each test starts like a new process.
    resetFirstAdminState();
  };

  test("no password set: generates one, prints it once to the log, and asks for a new one at first sign-in", async () => {
    reset();
    const r = await ensureFirstAdmin({ log });
    expect(r).toMatchObject({ created: true, username: "admin" });
    expect(r.generatedPassword).toHaveLength(14);
    expect(lines.join("\n")).toContain(`Admin password: ${r.generatedPassword}`);
    const u = usersDao.findByUsername("admin")!;
    expect(u).toMatchObject({ role: "admin", mustChangePassword: true });
    expect(u.passwordHash.startsWith("$argon2id$")).toBe(true);
    expect((await accounts.verifyLogin("admin", r.generatedPassword!)).username).toBe("admin");
    // Only once: an existing account means nothing more is created or printed.
    lines.length = 0;
    expect(await ensureFirstAdmin({ log })).toEqual({ created: false });
    expect(lines).toEqual([]);
    expect(usersDao.count()).toBe(1);
    accounts.resetAuthState();
  });

  test("a restart before anyone signed in prints a new generated password (the old log may be gone)", async () => {
    reset();
    const first = await ensureFirstAdmin({ log });
    // A new process (container recreated, so `docker logs` starts empty).
    resetFirstAdminState();
    lines.length = 0;
    const again = await ensureFirstAdmin({ log });
    expect(again).toMatchObject({ created: false, username: "admin" });
    expect(again.generatedPassword).toHaveLength(14);
    expect(again.generatedPassword).not.toBe(first.generatedPassword);
    expect(lines.join("\n")).toContain(`Admin password: ${again.generatedPassword}`);
    await expect(accounts.verifyLogin("admin", first.generatedPassword!)).rejects.toThrow(/incorrect/);
    expect((await accounts.verifyLogin("admin", again.generatedPassword!)).mustChangePassword).toBe(true);

    // Once someone has signed in, a restart prints nothing and changes nothing.
    resetFirstAdminState();
    lines.length = 0;
    expect(await ensureFirstAdmin({ log })).toEqual({ created: false });
    expect(lines).toEqual([]);
    accounts.resetAuthState();
  });

  test("a restart never replaces a password set with ARGUS_ADMIN_PASSWORD", async () => {
    reset();
    process.env.ARGUS_ADMIN_PASSWORD = "correct horse battery";
    await ensureFirstAdmin({ log });
    resetFirstAdminState();
    lines.length = 0;
    expect(await ensureFirstAdmin({ log })).toEqual({ created: false });
    expect(lines).toEqual([]);
    expect((await accounts.verifyLogin("admin", "correct horse battery")).username).toBe("admin");
    accounts.resetAuthState();
  });

  test("concurrent first calls create one admin", async () => {
    reset();
    const [a, b] = await Promise.all([ensureFirstAdmin({ log }), ensureFirstAdmin({ log })]);
    expect(usersDao.count()).toBe(1);
    expect(a.generatedPassword).toBe(b.generatedPassword!);
  });

  test("ARGUS_ADMIN_PASSWORD_FILE is read; never printed; both variables at once is an error", async () => {
    reset();
    process.env.ARGUS_ADMIN_USERNAME = "Root";
    process.env.ARGUS_ADMIN_PASSWORD_FILE = "/run/secrets/argus_admin_password";
    const r = await ensureFirstAdmin({ log, read: () => "from the secret file\n" });
    expect(r).toEqual({ created: true, username: "root" });
    expect(lines.join("\n")).not.toContain("from the secret file");
    // A configured password is also only for the first sign-in: the admin then chooses their own.
    expect(usersDao.findByUsername("root")!.mustChangePassword).toBe(true);
    expect((await accounts.verifyLogin("root", "from the secret file")).username).toBe("root");
    // A restart before anyone signs in keeps it: no new password is generated or printed.
    resetFirstAdminState();
    lines.length = 0;
    expect(await ensureFirstAdmin({ log, read: () => "from the secret file\n" })).toEqual({ created: false });
    expect(lines).toEqual([]);
    expect((await accounts.verifyLogin("root", "from the secret file")).username).toBe("root");

    reset();
    process.env.ARGUS_ADMIN_PASSWORD = "x".repeat(12);
    process.env.ARGUS_ADMIN_PASSWORD_FILE = "/run/secrets/p";
    await expect(ensureFirstAdmin({ log, read: () => "y".repeat(12) })).rejects.toThrow(/not both/);
    expect(usersDao.count()).toBe(0);
    accounts.resetAuthState();
  });

  test("an empty ARGUS_ADMIN_PASSWORD_FILE (install.sh always creates one) generates and prints a password", async () => {
    reset();
    process.env.ARGUS_ADMIN_PASSWORD_FILE = "/run/secrets/argus_admin_password";
    const r = await ensureFirstAdmin({ log, read: () => " \n" });
    expect(r).toMatchObject({ created: true, username: "admin" });
    expect(r.generatedPassword).toHaveLength(14);
    expect(lines.join("\n")).toContain(`Admin password: ${r.generatedPassword}`);
    expect(usersDao.findByUsername("admin")!.mustChangePassword).toBe(true);
    expect((await accounts.verifyLogin("admin", r.generatedPassword!)).username).toBe("admin");
    await expect(accounts.verifyLogin("admin", "")).rejects.toThrow();
    accounts.resetAuthState();
  });

  test("a too-short ARGUS_ADMIN_PASSWORD creates nothing", async () => {
    reset();
    process.env.ARGUS_ADMIN_PASSWORD = "short";
    await expect(ensureFirstAdmin({ log })).rejects.toThrow(/too short/);
    expect(usersDao.count()).toBe(0);
  });

  test("under Docker Compose, the commands go through the service, not a container name", async () => {
    reset();
    process.env.ARGUS_COMPOSE_SERVICE = "argus";
    await ensureFirstAdmin({ log });
    expect(lines.join("\n")).toContain("Lost it? Run in the Argus folder: docker compose exec argus bun run auth:reset-password admin");
    const b = await (await setupRoute.GET()).json();
    expect(b.data.logCommand).toBe("docker compose logs argus 2>&1 | grep Admin | tail -1");
  });

  test("a container started by name uses that name", async () => {
    reset();
    process.env.ARGUS_COMPOSE_SERVICE = "argus";
    process.env.ARGUS_CONTAINER_NAME = "argus-dev";
    await ensureFirstAdmin({ log });
    expect(lines.join("\n")).toContain("docker exec argus-dev bun run auth:reset-password admin");
    const b = await (await setupRoute.GET()).json();
    expect(b.data.logCommand).toBe("docker logs argus-dev 2>&1 | grep Admin | tail -1");
  });

  test("outside a container, the commands don't mention Docker", async () => {
    reset();
    await ensureFirstAdmin({ log });
    expect(lines.join("\n")).toContain("Lost it? Run in the Argus folder: bun run auth:reset-password admin");
    expect(lines.join("\n")).not.toContain("docker");
    const b = await (await setupRoute.GET()).json();
    expect(b.data.logCommand).toBeUndefined();
  });

  test("the image sets the Compose service, and Compose has a service with that name", () => {
    const service = /ARGUS_COMPOSE_SERVICE=(\S+)/u.exec(readFileSync("container/Dockerfile", "utf8"))?.[1];
    expect(service).toBe("argus");
    expect(readFileSync("docker-compose.yml", "utf8")).toMatch(new RegExp(`^  ${service}:$`, "mu"));
  });

  test("the sign-in page's setup check creates the admin from ARGUS_ADMIN_PASSWORD and says it's a first run", async () => {
    reset();
    process.env.ARGUS_ADMIN_USERNAME = "Admin";
    process.env.ARGUS_ADMIN_PASSWORD = "correct horse battery";
    const b = await (await setupRoute.GET()).json();
    // Until someone signs in, the page also gets the admin username to fill in.
    expect(b.data).toEqual({ firstRun: true, adminUsername: "admin" });
    const u = usersDao.findByUsername("admin")!;
    expect(u).toMatchObject({ role: "admin", mustChangePassword: true });
    expect(u.passwordHash).not.toContain("correct horse");

    // The variables only seed an empty database.
    process.env.ARGUS_ADMIN_PASSWORD = "a different password";
    await setupRoute.GET();
    expect(usersDao.count()).toBe(1);
    await expect(accounts.verifyLogin("admin", "a different password")).rejects.toThrow(/incorrect/);
    accounts.resetAuthState();
  });
});

describe("sign-in", () => {
  test("right password → HttpOnly session for that user; case-insensitive username", async () => {
    const res = await loginRoute.POST(post("/api/auth/login", { username: "ADMIN", password: "correct horse battery" }));
    expect(res.status).toBe(200);
    const cookie = (res.headers.get("set-cookie") ?? "").toLowerCase();
    expect(cookie).toContain(`${SESSION_COOKIE}=`);
    expect(cookie).toContain("httponly");
    expect(cookie).toContain("samesite=lax");
    expect(cookie).not.toContain("secure");
    expect(await cookieUser(res)).toBe("admin");
    expect(usersDao.findByUsername("admin")!.lastLoginAt).not.toBeNull();
    // Someone has signed in: the sign-in page stops showing the first-run hint.
    const after = (await (await setupRoute.GET()).json()).data;
    expect(after.firstRun).toBe(false);
    expect(after.adminUsername).toBeUndefined();
  });

  test("Secure cookie behind HTTPS", async () => {
    const res = await loginRoute.POST(
      post("/api/auth/login", { username: "admin", password: "correct horse battery" }, { "x-forwarded-proto": "https", "x-forwarded-host": "argus.lan" }),
    );
    expect((res.headers.get("set-cookie") ?? "").toLowerCase()).toContain("secure");
  });

  test("wrong password and unknown user get the same 401, no cookie, and are audited", async () => {
    const a = await loginRoute.POST(post("/api/auth/login", { username: "admin", password: "nope-nope-nope" }));
    const b = await loginRoute.POST(post("/api/auth/login", { username: "ghost", password: "nope-nope-nope" }));
    for (const r of [a, b]) {
      expect(r.status).toBe(401);
      expect(r.headers.get("set-cookie")).toBeNull();
    }
    expect((await a.json()).error.message).toBe((await b.json()).error.message);
    expect(auditDao.list().some((x) => x.action === "auth.login" && x.outcome === "error")).toBe(true);
  });

  test("slows one address after 3 failures, without locking the admin out elsewhere", async () => {
    accounts.resetAuthState();
    const from = (ip: string, password: string) =>
      loginRoute.POST(post("/api/auth/login", { username: "admin", password }, { "x-forwarded-for": ip }));
    for (let i = 0; i < 3; i++) await from("203.0.113.9", "wrong-password!");
    const slowed = await from("203.0.113.9", "correct horse battery");
    expect(slowed.status).toBe(401);
    expect((await slowed.json()).error.message).toMatch(/Too many failed attempts — try again in 1 second/);
    expect((await from("198.51.100.4", "correct horse battery")).status).toBe(200);
    accounts.resetAuthState();
  });
});

describe("account management", () => {
  test("me returns the proxy-provided identity", async () => {
    const b = await (await meRoute.GET(new Request("http://x", { headers: { "x-argus-user": "admin", "x-argus-role": "admin" } }))).json();
    expect(b.data.username).toBe("admin");
    expect(b.data.role).toBe("admin");
    expect(b.data.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  test("change password needs the current one; then only the new one works", async () => {
    const asAdmin = { "x-argus-user": "admin" };
    const bad = await passwordRoute.POST(post("/api/auth/password", { currentPassword: "wrong-password!", newPassword: "brand new password" }, asAdmin));
    expect(bad.status).toBe(401);
    const short = await passwordRoute.POST(post("/api/auth/password", { currentPassword: "correct horse battery", newPassword: "short" }, asAdmin));
    expect(short.status).toBe(400);
    const okRes = await passwordRoute.POST(post("/api/auth/password", { currentPassword: "correct horse battery", newPassword: "brand new password" }, asAdmin));
    expect(okRes.status).toBe(200);
    expect((await loginRoute.POST(post("/api/auth/login", { username: "admin", password: "correct horse battery" }))).status).toBe(401);
    expect((await loginRoute.POST(post("/api/auth/login", { username: "admin", password: "brand new password" }))).status).toBe(200);
  });

  test("the machine key identity cannot change a password", async () => {
    const res = await passwordRoute.POST(post("/api/auth/password", { currentPassword: "x", newPassword: "y".repeat(12) }, { "x-argus-user": "api-key" }));
    expect(res.status).toBe(401);
  });

  test("host reset creates or updates an account", async () => {
    expect(await accounts.resetPassword("ops", "recovered password 1")).toEqual({ created: true });
    expect(await accounts.resetPassword("admin", "recovered password 2")).toEqual({ created: false });
    expect((await loginRoute.POST(post("/api/auth/login", { username: "admin", password: "recovered password 2" }))).status).toBe(200);
  });

  test("a printed host reset is a one-time password: only a new password is asked", async () => {
    await accounts.resetPassword("ops", "printed once password", { oneTime: true });
    expect(usersDao.findByUsername("ops")!.mustChangePassword).toBe(true);
    const res = await passwordRoute.POST(post("/api/auth/password", { newPassword: "my own password 1" }, { "x-argus-user": "ops" }));
    expect(res.status).toBe(200);
    expect(usersDao.findByUsername("ops")!.mustChangePassword).toBe(false);
  });

  test("logout expires the cookie", async () => {
    const cookie = ((await logoutRoute.POST(post("/api/auth/logout", {}))).headers.get("set-cookie") ?? "").toLowerCase();
    expect(cookie).toContain(`${SESSION_COOKIE}=;`);
    expect(cookie).toContain("max-age=0");
  });

  test("logout ends the session on the server: the old cookie stops working", async () => {
    const login = await loginRoute.POST(post("/api/auth/login", { username: "admin", password: "recovered password 2" }));
    const token = decodeURIComponent((login.headers.get("set-cookie") ?? "").split(";")[0]!.split("=")[1] ?? "");
    const session = (await readSession(MASTER, token))!;
    expect(resolveIdentity(session.username, session.issuedAt)).not.toBeNull();

    await logoutRoute.POST(post("/api/auth/logout", {}, { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}` }));
    expect(resolveIdentity(session.username, session.issuedAt)).toBeNull();
    expect(auditDao.list(20).some((a) => a.action === "auth.logout" && a.detail.username === "admin")).toBe(true);
  });

  test("a malformed session cookie is no session, not an error", () => {
    expect(readCookie(`${SESSION_COOKIE}=%`, SESSION_COOKIE)).toBeUndefined();
  });

  test("logout returns a structured 500 response instead of throwing on unexpected errors", async () => {
    const login = await loginRoute.POST(post("/api/auth/login", { username: "admin", password: "recovered password 2" }));
    const token = decodeURIComponent((login.headers.get("set-cookie") ?? "").split(";")[0]!.split("=")[1] ?? "");
    const spy = spyOn(endedSessionsDao, "end").mockImplementation(() => {
      throw new Error("database is locked");
    });
    try {
      const res = await logoutRoute.POST(post("/api/auth/logout", {}, { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}` }));
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body).toEqual({
        success: false,
        error: { code: "InternalError", message: "An unexpected error occurred" },
      });
    } finally {
      spy.mockRestore();
    }
  });
});
