import { getDb } from "@/db/client";
import { jobsDao } from "@/db/dao/jobs";
import { auditDao } from "@/db/dao/audit";
import { deleteCommunityDraft } from "@/plugins/community";
import { getCommunityDraft } from "@/services/reports/registry";
import { addOrReplaceJob } from "@/services/scheduler";
import { draftReportType } from "@/lib/catalog-drafts";
import { NotFoundError, ValidationError } from "@/lib/errors";

export interface DraftMoveResult {
  id: string;
  /** Jobs now running the catalog report, with their new names. */
  jobs: { id: string; name: string }[];
  /** Draft files removed from the drafts folder. */
  files: string[];
}

/**
 * "Move to catalog": once a submitted draft's report is in the catalog (merged
 * and installed, at the draft's version or newer), its jobs switch from
 * `draft:<id>` to `<id>`. A job keeps its id, so its runs, row history and
 * baselines stay with it. Then the draft's files are deleted.
 */
export function moveDraftToCatalog(id: string, actor: string): DraftMoveResult {
  const draft = getCommunityDraft(id);
  if (!draft) throw new NotFoundError(`No draft "${id}" in the drafts folder`);
  if (!draft.inCatalogNow) {
    throw new ValidationError(
      draft.inCatalog
        ? `The catalog still has an older version of "${id}". Move it once Argus is updated to the release with your change.`
        : `"${id}" is not in the catalog yet. Move it once Argus is updated to the release that includes it.`,
    );
  }
  const draftType = draftReportType(id);
  const jobs = getDb().transaction(() =>
    jobsDao
      .findAll()
      .filter((j) => j.reportType === draftType)
      .map((j) => {
        const name = j.name.replace(/^Draft: /, "");
        jobsDao.update(j.id, { reportType: id, name });
        return { id: j.id, name };
      }),
  );
  for (const j of jobs) addOrReplaceJob(j.id);
  const files = deleteCommunityDraft(id);
  auditDao.record({
    action: "community.draft_move",
    outcome: "success",
    detail: { actor, report: id, jobs: jobs.map((j) => j.id), files, ...(draft.submittedPr ? { pullRequest: draft.submittedPr } : {}) },
  });
  return { id, jobs, files };
}
