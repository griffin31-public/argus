/** Derive external origin behind a reverse proxy (X-Forwarded-Host/Proto), falling back to req.url. */
export function getPublicOrigin(req: Request): string {
  const fwdHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const fwdProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (fwdHost) {
    const proto = fwdProto || new URL(req.url).protocol.replace(":", "");
    return `${proto}://${fwdHost}`;
  }
  return new URL(req.url).origin;
}

/**
 * The client's address, for sign-in throttling. Inside the container the HTTPS front
 * replaces X-Forwarded-For with the real peer address; behind another reverse proxy
 * the right-most entry is the one that proxy added. Undefined when unknown.
 */
export function getClientIp(req: Request): string | undefined {
  const xff = req.headers.get("x-forwarded-for");
  const last = xff?.split(",").map((s) => s.trim()).filter(Boolean).at(-1);
  return last || req.headers.get("x-real-ip")?.trim() || undefined;
}

/**
 * Validate a configured public origin (ARGUS_PUBLIC_ORIGIN): HTTPS, no credentials,
 * path, query or fragment. Returns the normalized origin; throws on anything else.
 */
export function canonicalOrigin(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error("ARGUS_PUBLIC_ORIGIN must be an https:// origin, such as https://argus.example.com");
  }
  if (u.protocol !== "https:" || u.username || u.password || u.pathname !== "/" || u.search || u.hash || raw.includes("?") || raw.includes("#")) {
    throw new Error("ARGUS_PUBLIC_ORIGIN must be a bare https:// origin (no credentials, path, query or fragment)");
  }
  return u.origin;
}
