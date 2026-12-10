const NAME = "argus-authorize";
const FEATURES = "width=680,height=820";

/**
 * Open Microsoft sign-in for an Authorization Code setup step in a popup. If the
 * browser blocks it, continue in this tab: the callback returns to Settings → Integrations
 * and the setup keeps running on the server. A reserved window (see authorizeWindow)
 * is reused, and the popup is always brought to the front: Grant uses the same window
 * name, so an earlier popup would otherwise load the sign-in behind Argus.
 */
export function openAuthorizeWindow(url: string, reserved?: Window | null): void {
  const w = reserved && !reserved.closed ? reserved : window.open(url, NAME, FEATURES);
  if (!w) {
    window.location.assign(url);
    return;
  }
  if (w === reserved) w.location.href = url;
  w.focus();
}

/**
 * Reserve the popup on the click itself, before any await: browsers block a popup
 * opened after a network round trip. Call done() when finished; it closes the blank
 * popup if no Microsoft sign-in was needed (Device Code, or an error).
 */
export function authorizeWindow(): { go: (url: string) => void; done: () => void } {
  const w = window.open("about:blank", NAME, FEATURES);
  let used = false;
  return {
    go(url) {
      used = true;
      openAuthorizeWindow(url, w);
    },
    done() {
      if (!used) w?.close();
    },
  };
}
