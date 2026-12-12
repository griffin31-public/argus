// Docker HEALTHCHECK for the web container: exit 0 when /api/health answers.
// Checks the loopback app port, so it works with HTTPS on or off.
export {};
const port =
  process.env.ARGUS_TLS === "off"
    ? (process.env.PORT ?? "8100")
    : (process.env.ARGUS_INTERNAL_PORT ?? "8180");

try {
  const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
    signal: AbortSignal.timeout(4000),
  });
  process.exit(res.ok ? 0 : 1);
} catch {
  process.exit(1);
}
