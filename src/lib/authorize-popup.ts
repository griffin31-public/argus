/**
 * Open Microsoft sign-in for an Authorization Code setup step in a popup. If the
 * browser blocks it, continue in this tab: the callback returns to Settings → Integrations
 * and the setup keeps running on the server.
 */
export function openAuthorizeWindow(url: string): void {
  const w = window.open(url, "argus-authorize", "width=680,height=820");
  if (!w) window.location.assign(url);
}
