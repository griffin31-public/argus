import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { getEnv } from "@/config/env";
import { EMAIL_RULES, mergeEmailRules, parseEmailTheme } from "./markdown";

/**
 * The email theme: an optional email-theme.css next to the database (data/ in
 * Docker), with the same plain tag selectors as EMAIL_CSS plus `email` for the box
 * around the message. Its declarations are added after the defaults, so a theme only
 * needs the styles it changes. Unsafe declarations and other selectors are dropped.
 *
 * Server-only (reads a file); the browser preview in the template editor shows the
 * default style.
 */
export const EMAIL_THEME_FILE = "email-theme.css";

/** Where the theme file goes, or null when the database is in memory. */
export function emailThemePath(): string | null {
  const db = getEnv().ARGUS_DB_PATH;
  if (db === ":memory:") return null;
  return join(dirname(resolve(db)), EMAIL_THEME_FILE);
}

let cached: { path: string; mtimeMs: number; rules: Map<string, string> } | null = null;

/** The email style to use: the defaults plus the theme file, if there is one. Re-read when the file changes. */
export function loadEmailRules(): Map<string, string> {
  const path = emailThemePath();
  if (!path) return EMAIL_RULES;
  let mtimeMs: number;
  try {
    mtimeMs = statSync(path).mtimeMs;
  } catch {
    return EMAIL_RULES; // no theme file
  }
  if (cached && cached.path === path && cached.mtimeMs === mtimeMs) return cached.rules;
  try {
    const rules = mergeEmailRules(EMAIL_RULES, parseEmailTheme(readFileSync(path, "utf8")));
    cached = { path, mtimeMs, rules };
    return rules;
  } catch (err) {
    console.warn(`[argus] Could not read the email theme ${path}, using the default style: ${(err as Error).message}`);
    return EMAIL_RULES;
  }
}
