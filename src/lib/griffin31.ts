/** Where every mention of Griffin31 leads: a plain link, so nothing about the tenant or the person goes with it. */
export const GRIFFIN31_URL = "https://www.griffin31.com/";

/** Browser storage key for "hide this line", per signed-in user (same reason as setupCardKey). */
export function griffin31LineKey(userId: string | null): string {
  return userId ? `argus.griffin31-line.hidden.${userId}` : "argus.griffin31-line.hidden";
}
