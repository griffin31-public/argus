import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Color themes are plain CSS files in public/themes/<id>.css. Each file starts with
 * a comment naming the theme and sets the color tokens (see globals.css) under
 * html:not(.dark)[data-theme="<id>"] and html.dark[data-theme="<id>"].
 * Drop a file in that folder to add a theme. The default theme lives in globals.css.
 */
export interface ThemeOption {
  id: string;
  name: string;
}

export const THEME_ID = /^[a-z0-9-]+$/;
const THEMES_DIR = join(process.cwd(), "public", "themes");

/** Themes found in public/themes, sorted by name. Unreadable or misnamed files are skipped. */
export function listThemes(dir: string = THEMES_DIR): ThemeOption[] {
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".css"));
  } catch {
    return [];
  }
  return files
    .map((f) => f.slice(0, -4))
    .filter((id) => THEME_ID.test(id))
    .map((id) => {
      const head = readFileSync(join(dir, `${id}.css`), "utf8").slice(0, 200);
      const name = head.match(/\/\*\s*Argus theme:\s*(.+?)\s*\*\//)?.[1] ?? id;
      return { id, name };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
