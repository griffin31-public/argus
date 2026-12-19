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
  /** The pull request it was submitted in (`<id>.pr`), once the contributor's agent opened one. */
  submittedPr?: string;
  /** The catalog has this report at the draft's version or newer: "Move to catalog" is offered. */
  inCatalogNow: boolean;
  /** Jobs that run this draft from its file (`draft:<id>`). */
  jobs?: { id: string; name: string }[];
}

/**
 * A job can run a draft straight from its file: its report id is `draft:<id>`.
 * Argus reads the draft again on every run, so editing the file changes the job.
 */
export const DRAFT_REPORT_PREFIX = "draft:";

/** The report id a job uses to run draft `<id>`. */
export function draftReportType(id: string): string {
  return `${DRAFT_REPORT_PREFIX}${id}`;
}

/** The draft id in a `draft:<id>` report id, or null for any other report. */
export function draftIdOf(reportType: string): string | null {
  return reportType.startsWith(DRAFT_REPORT_PREFIX) ? reportType.slice(DRAFT_REPORT_PREFIX.length) || null : null;
}

/** The prompt that has the contributor's own coding agent open the pull request. Argus never touches GitHub. */
export function submitPromptText(draft: Pick<CatalogDraft, "id" | "fileName">, folder: string): string {
  const md = draft.fileName.replace(/\.ya?ml$/i, ".md");
  return [
    `Submit my Argus report draft "${draft.id}" as a community report.`,
    "",
    `The draft is ${folder}/${draft.fileName} and ${folder}/${md}, in my Argus folder.`,
    "Use the argus-community-report skill from the Argus repository (github.com/griffin31-public/argus, .claude/skills/argus-community-report/SKILL.md) and follow its Submit step:",
    "- Submit from my fork of that repository, even if I can push to it: copy (don't move) both files into community-reports/ on a new branch from its dev branch, and push the branch to my fork. Keep the draft where it is.",
    "- Set author to my GitHub login.",
    `- Run bun run report:test ${draft.id} and bun run plugin:validate, and fix anything they report.`,
    "- Ask me the pull request questions you don't have my answers to yet, and show me the pull request text before you open it.",
    "- Open the pull request to dev on griffin31-public/argus from my fork, and send me the link.",
    `- Write the pull request link, alone on one line, to ${folder}/${draft.id}.pr so Argus shows the draft as submitted.`,
  ].join("\n");
}
