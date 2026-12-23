/** The website's Catalog: every built-in and community item has a page there with all of its details. */
const CATALOG_DOCS_BASE = "https://argus.griffin31.com/catalog";

/** The public page of one report or automation. Custom reports and drafts have none. */
export function catalogDocsUrl(type: "report" | "automation", id: string): string {
  return `${CATALOG_DOCS_BASE}/${type}s/${encodeURIComponent(id)}`;
}
