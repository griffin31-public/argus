import type { PluginIconKey } from "@/services/reports/types";

/**
 * A report draft as the catalog shows it (`data/community-drafts/`). Pure type
 * module, safe in client components.
 */
export interface CatalogDraft {
  /** The file name without `.yaml`; the report id once the draft is valid. */
  id: string;
  fileName: string;
  /** Every check passes, so it can be checked on live data. */
  ready: boolean;
  /** What to fix, with the YAML line when known. */
  problems: string[];
  updatedAt: string;
  /** Shares its id with a report already in the catalog (a proposed change to it). */
  inCatalog: boolean;
  /** community-reports/<id>.yaml exists next to Argus, so deleting the draft keeps a copy. */
  repoCopy: boolean;
  title?: string;
  summary?: string;
  product?: string;
  author?: string;
  icon?: PluginIconKey;
}
