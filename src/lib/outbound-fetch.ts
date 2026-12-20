import { checkOutboundUrl, type LookupFn, type OutboundPolicy } from "@/lib/outbound-url";

/**
 * fetch() for URLs an admin typed (webhooks, AI model servers, Azure backup containers),
 * safe against DNS rebinding.
 *
 * Checking a host name and then calling fetch() looks the name up twice. A host whose DNS
 * answer changes between the two (first a public address, then 127.0.0.1 or the cloud
 * metadata address) would pass the check and still reach the inside. So the name is looked
 * up once, every address is checked, and the request is sent to the checked address. The
 * Host header and the TLS server name stay the original name, so virtual hosting and the
 * certificate check work as before.
 *
 * Not pinned: an IP address (checked as is), a host on ARGUS_ALLOWED_PRIVATE_HOSTS, and a
 * request that goes through an HTTP(S) proxy from the environment, where the proxy looks up
 * the name and decides where it may connect.
 */

export interface OutboundFetchOptions {
  /** Form field named in the error (url, baseUrl, containerUrl). */
  field?: string;
  /** DNS lookup (tests). */
  lookup?: LookupFn;
  /** The fetch that sends the request (tests). A Request input always goes to the global fetch. */
  fetchImpl?: (input: string | URL, init?: RequestInit) => Promise<Response>;
}

/** Bun's fetch option for the TLS server name (SNI and certificate check). */
type PinnedInit = RequestInit & { tls?: Record<string, unknown> & { serverName?: string } };

function noProxyMatches(host: string): boolean {
  const list = (process.env.NO_PROXY ?? process.env.no_proxy ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase().replace(/:\d+$/u, ""))
    .filter(Boolean);
  return list.some((entry) => {
    if (entry === "*") return true;
    const bare = entry.replace(/^\*?\./u, "");
    return host === bare || host.endsWith(`.${bare}`);
  });
}

/** True when the environment sends this URL through a proxy (Bun's fetch honours these variables). */
export function usesEnvProxy(url: URL): boolean {
  const proxy =
    url.protocol === "https:"
      ? process.env.HTTPS_PROXY ?? process.env.https_proxy
      : process.env.HTTP_PROXY ?? process.env.http_proxy;
  return Boolean(proxy) && !noProxyMatches(url.hostname.toLowerCase());
}

/** The same URL with its host name replaced by `address`. */
export function pinnedUrl(url: URL, address: string): URL {
  const out = new URL(url.toString());
  out.hostname = address.includes(":") ? `[${address}]` : address;
  return out;
}

/**
 * Check `input` under `policy` (see outbound-url.ts) and send the request to the address
 * that was checked. Throws the check's ValidationError when the URL is not allowed or the
 * name does not resolve.
 */
export async function outboundFetch(
  input: string | URL | Request,
  init: RequestInit = {},
  policy: OutboundPolicy,
  opts: OutboundFetchOptions = {},
): Promise<Response> {
  const send = (i: string | URL | Request, n: RequestInit) =>
    i instanceof Request || !opts.fetchImpl ? fetch(i, n) : opts.fetchImpl(i, n);
  const raw = input instanceof Request ? input.url : String(input);
  const { url, address } = await checkOutboundUrl(raw, policy, {
    field: opts.field,
    lookup: opts.lookup,
    unresolved: "refuse",
  });
  if (!address || usesEnvProxy(url)) return send(input, init);

  const target = pinnedUrl(url, address).toString();
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  new Headers(init.headers).forEach((v, k) => headers.set(k, v));
  headers.set("host", url.host);
  const given = init as PinnedInit;
  const pinned: PinnedInit = {
    ...given,
    headers,
    ...(url.protocol === "https:" ? { tls: { ...given.tls, serverName: url.hostname } } : {}),
  };
  return send(input instanceof Request ? new Request(target, input) : target, pinned);
}
