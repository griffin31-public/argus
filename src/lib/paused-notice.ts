// Fixed texts keyed by blocker code, so a crafted link can't put arbitrary words on the page.
const PAUSED_NOTICE: Record<string, string> = {
  no_recipients:
    "Saved as paused — No one would receive this report: add recipients or a recipient group, or make the job compute-only.",
};

/** The "Saved as paused" line for a `?paused=<code>` link, or undefined for an unknown code. */
export function pausedNotice(code: string | null | undefined): string | undefined {
  return code && Object.hasOwn(PAUSED_NOTICE, code) ? PAUSED_NOTICE[code] : undefined;
}
