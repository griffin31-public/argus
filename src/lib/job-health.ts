/**
 * Client-side sparkline helper. Colours the last N execution outcomes.
 * Pure function — computed in the browser from the dashboard payload.
 */

/** Tailwind background class for a single execution outcome dot in the sparkline. */
export function sparkColor(status: string): string {
  switch (status) {
    case "success":
      return "bg-success";
    case "suppressed":
    case "warning":
    case "drift":
    case "interrupted":
      return "bg-warning";
    case "failed":
    case "halted":
      return "bg-danger";
    default:
      return "bg-fg-muted/40";
  }
}
