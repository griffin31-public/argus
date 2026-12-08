import { describe, expect, test } from "bun:test";
import { checkMailScope, probeMailScope, type MailScopeGraph } from "../src/services/graph/mail-scope";

/** Fake Graph: `readable` lists the mailboxes the app may read; everything else is 403. */
function graph(readable: string[], users: Array<{ mail: string; licensed?: boolean }>): MailScopeGraph {
  return {
    api(path: string) {
      const req = {
        top: () => req, select: () => req, filter: () => req,
        async get() {
          if (path === "/users") return { value: users.map((u) => ({ mail: u.mail, assignedLicenses: u.licensed === false ? [] : [{}] })) };
          const box = decodeURIComponent(/\/users\/([^/]+)\//.exec(path)![1]);
          if (readable.includes(box)) return { value: [] };
          throw Object.assign(new Error("denied"), { statusCode: 403 });
        },
      };
      return req;
    },
  };
}

const users = [{ mail: "argus@contoso.com" }, { mail: "printer@contoso.com", licensed: false }, { mail: "admin@contoso.com" }];

describe("checkMailScope", () => {
  test("scoped: reads its sender, refused on another licensed mailbox (unlicensed ones are skipped as probes)", async () => {
    const r = await checkMailScope({ graph: graph(["argus@contoso.com"], users), senders: ["argus@contoso.com"], sendTenantWide: false });
    expect(r).toEqual({
      state: "scoped",
      senders: [{ address: "argus@contoso.com", readable: true }],
      probe: { address: "admin@contoso.com", readable: false },
      sendTenantWide: false,
    });
  });

  test("pending: the scope is not active yet, the sender can't be read", async () => {
    const r = await checkMailScope({ graph: graph([], users), senders: ["argus@contoso.com"], sendTenantWide: true });
    expect(r.state).toBe("pending");
    expect(r.sendTenantWide).toBe(true);
  });

  test("too-broad: another mailbox is readable (tenant-wide Mail.Read is granted somewhere)", async () => {
    const r = await checkMailScope({ graph: graph(["argus@contoso.com", "admin@contoso.com"], users), senders: ["argus@contoso.com"], sendTenantWide: false });
    expect(r.state).toBe("too-broad");
  });

  test("several senders: every one must be readable", async () => {
    const r = await checkMailScope({ graph: graph(["argus@contoso.com"], [...users, { mail: "reports@contoso.com" }]), senders: ["argus@contoso.com", "reports@contoso.com"], sendTenantWide: false });
    expect(r.state).toBe("pending");
    expect(r.senders).toEqual([{ address: "argus@contoso.com", readable: true }, { address: "reports@contoso.com", readable: false }]);
  });
});

describe("probeMailScope", () => {
  test("a network failure becomes a readable error instead of a thrown 500", async () => {
    const down: MailScopeGraph = {
      api() {
        const req = { top: () => req, select: () => req, filter: () => req, get: async () => { throw new Error("connect ECONNREFUSED 127.0.0.1:9"); } };
        return req;
      },
    };
    const r = await probeMailScope({ graph: down, senders: ["argus@contoso.com"], sendTenantWide: false });
    expect(r.scope).toBeNull();
    expect(r.scopeError).toMatch(/Couldn't check the mail scope.*ECONNREFUSED/);
  });
});
