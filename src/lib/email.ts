/** Loose shape check: enough to tell an address from a plain username or reject junk. */
export function isEmailAddress(s: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(s);
}

/** Trim, lowercase, validate, and deduplicate email addresses in order. */
export function normalizeEmails(emails: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of emails) {
    const email = raw.trim().toLowerCase();
    if (!email || !isEmailAddress(email) || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}
