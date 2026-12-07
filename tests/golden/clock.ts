/** Fixed "now" for golden tests, so date math in reports and automations never drifts. */
export const NOW = new Date("2026-06-15T12:00:00.000Z");
const DAY = 86_400_000;

/** ISO timestamp `n` days before NOW (negative = in the future). */
export function daysAgo(n: number): string {
  return new Date(NOW.getTime() - n * DAY).toISOString();
}

/** YYYY-MM-DD `n` days before NOW, as usage CSVs print it. */
export function dateAgo(n: number): string {
  return daysAgo(n).slice(0, 10);
}
