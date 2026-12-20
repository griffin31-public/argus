import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { outboundFetch, pinnedUrl, usesEnvProxy } from "../src/lib/outbound-fetch";

// These tests check where requests really go, so no proxy from the environment.
const savedProxy: Record<string, string | undefined> = {};
for (const k of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy"]) {
  savedProxy[k] = process.env[k];
  delete process.env[k];
}

/** DNS that answers from a table and counts how often each name is asked. */
function dns(table: Record<string, string[]>) {
  const asked: string[] = [];
  const lookup = async (h: string) => {
    asked.push(h);
    if (!table[h]) throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
    return table[h];
  };
  return { lookup, asked };
}

let dir = "";
let cert = "";
let tlsServer: ReturnType<typeof Bun.serve> | null = null;
let httpServer: ReturnType<typeof Bun.serve> | null = null;
const seen: Array<{ host: string | null; path: string }> = [];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "argus-pin-"));
  // A certificate for hooks.example.test only: the request must present that name (SNI) and check it.
  const gen = Bun.spawnSync([
    "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"),
    "-subj", "/CN=hooks.example.test", "-addext", "subjectAltName=DNS:hooks.example.test",
  ]);
  expect(gen.exitCode).toBe(0);
  cert = readFileSync(join(dir, "c.pem"), "utf8");
  const handler = (req: Request) => {
    seen.push({ host: req.headers.get("host"), path: new URL(req.url).pathname });
    return new Response("ok");
  };
  tlsServer = Bun.serve({ hostname: "127.0.0.1", port: 0, tls: { cert, key: readFileSync(join(dir, "k.pem"), "utf8") }, fetch: handler });
  httpServer = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: handler });
});

afterAll(() => {
  tlsServer?.stop(true);
  httpServer?.stop(true);
  rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of Object.entries(savedProxy)) if (v !== undefined) process.env[k] = v;
});

describe("outboundFetch: the request goes to the address that was checked", () => {
  test("looks the name up once and connects to that address, keeping Host and the TLS name", async () => {
    // The name only exists in this fake DNS, so a second, real lookup could never reach the server.
    const { lookup, asked } = dns({ "hooks.example.test": ["127.0.0.1"] });
    const url = `https://hooks.example.test:${tlsServer!.port}/hook`;
    // model-server allows loopback, which lets the test server stand in for a public one.
    const res = await outboundFetch(url, { method: "POST", body: "{}", tls: { ca: cert } } as RequestInit, "model-server", { lookup });
    expect(res.status).toBe(200);
    expect(asked).toEqual(["hooks.example.test"]);
    expect(seen.at(-1)).toEqual({ host: `hooks.example.test:${tlsServer!.port}`, path: "/hook" });
  });

  test("the certificate is still checked against the name, not the address", async () => {
    const { lookup } = dns({ "other.example.test": ["127.0.0.1"] });
    await expect(
      outboundFetch(`https://other.example.test:${tlsServer!.port}/`, { tls: { ca: cert } } as RequestInit, "model-server", { lookup }),
    ).rejects.toThrow(/ALTNAME/i);
  });

  test("a name that answers with an inside address is refused before anything is sent", async () => {
    const before = seen.length;
    const { lookup } = dns({ "rebind.example.test": ["127.0.0.1"] });
    await expect(outboundFetch(`http://rebind.example.test:${httpServer!.port}/x`, {}, "public", { lookup })).rejects.toThrow(/not allowed/);
    // One public and one private answer is refused too.
    const mixed = dns({ "mixed.example.test": ["52.1.2.3", "169.254.169.254"] });
    await expect(outboundFetch("https://mixed.example.test/x", {}, "public", { lookup: mixed.lookup })).rejects.toThrow(/not allowed/);
    expect(seen.length).toBe(before);
  });

  test("a name that does not resolve is refused when sending", async () => {
    const { lookup } = dns({});
    await expect(outboundFetch("https://gone.example.test/x", {}, "public", { lookup })).rejects.toThrow(/does not resolve/);
  });

  test("an injected fetch sees the pinned URL and the original Host", async () => {
    const calls: Array<{ url: string; host: string | null; serverName?: string }> = [];
    const fetchImpl = async (u: string | URL, init?: RequestInit) => {
      calls.push({ url: String(u), host: new Headers(init?.headers).get("host"), serverName: (init as { tls?: { serverName?: string } }).tls?.serverName });
      return new Response(null, { status: 204 });
    };
    const v6 = dns({ "v6.example.test": ["2606:4700::1111"] });
    await outboundFetch("https://v6.example.test/a?b=1", { headers: { "x-test": "1" } }, "public", { lookup: v6.lookup, fetchImpl });
    expect(calls[0]).toEqual({ url: "https://[2606:4700::1111]/a?b=1", host: "v6.example.test", serverName: "v6.example.test" });
  });

  test("IP addresses and allowlisted hosts are sent as typed", async () => {
    const calls: string[] = [];
    const fetchImpl = async (u: string | URL) => {
      calls.push(String(u));
      return new Response(null);
    };
    const { lookup, asked } = dns({});
    await outboundFetch("https://52.1.2.3/x", {}, "public", { lookup, fetchImpl });
    process.env.ARGUS_ALLOWED_PRIVATE_HOSTS = "n8n.lan";
    try {
      await outboundFetch("https://n8n.lan/hook", {}, "public", { lookup, fetchImpl });
    } finally {
      delete process.env.ARGUS_ALLOWED_PRIVATE_HOSTS;
    }
    expect(calls).toEqual(["https://52.1.2.3/x", "https://n8n.lan/hook"]);
    expect(asked).toEqual([]);
  });
});

describe("proxy and URL helpers", () => {
  test("a proxy from the environment applies unless NO_PROXY covers the host", () => {
    process.env.HTTPS_PROXY = "http://proxy.corp:3128";
    process.env.NO_PROXY = "localhost,.internal.corp";
    try {
      expect(usesEnvProxy(new URL("https://hooks.slack.com/x"))).toBe(true);
      expect(usesEnvProxy(new URL("https://api.internal.corp/x"))).toBe(false);
      expect(usesEnvProxy(new URL("http://hooks.slack.com/x"))).toBe(false);
    } finally {
      delete process.env.HTTPS_PROXY;
      delete process.env.NO_PROXY;
    }
  });

  test("pinnedUrl keeps port, path and query", () => {
    expect(pinnedUrl(new URL("https://a.example:8443/p/q?x=1#f"), "52.1.2.3").toString()).toBe("https://52.1.2.3:8443/p/q?x=1#f");
  });
});
