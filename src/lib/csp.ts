/**
 * Content Security Policy for Argus pages. Web Crypto only (the proxy imports it).
 *
 * Scripts run only with this request's nonce ('strict-dynamic' lets a nonce'd script load
 * the chunks it needs), so a script injected into a page does not run even if some text
 * slipped past escaping. Next.js reads the nonce from the request's CSP header and puts it
 * on its own scripts; the root layout passes it to the theme script. Pages are therefore
 * rendered per request, never prerendered.
 *
 * Styles allow 'unsafe-inline': React style attributes and the email previews need it, and
 * a style can't run code. Images may come from https (logos in email previews) and data: URLs.
 */

/** Request header the proxy sets so server components can read the nonce. */
export const NONCE_HEADER = "x-nonce";

export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

export function contentSecurityPolicy(nonce: string, opts: { dev?: boolean } = {}): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // React's dev build needs eval for stack traces; production never gets it.
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(opts.dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", ...(opts.dev ? ["ws:", "wss:"] : [])],
    "frame-src": ["'self'"],
    "frame-ancestors": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
  };
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");
}
