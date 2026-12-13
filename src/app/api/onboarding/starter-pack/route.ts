import { jobsDao } from "@/db/dao/jobs";
import { alertsDao } from "@/db/dao/alerts";
import { ensureEverythingAlert, EVERYTHING_ALERT_NAME } from "@/services/alerts/everything";
import { usersDao } from "@/db/dao/users";
import { vaultService } from "@/services/vault/vault";
import { USER_HEADER } from "@/lib/auth/access";
import { addOrReplaceJob } from "@/services/scheduler";
import { ok, fail } from "@/lib/api";
import { STARTER_REPORTS } from "@/lib/starter-pack";
import { ValidationError } from "@/lib/errors";
import { isEmailAddress } from "@/db/dao/users";
import { z } from "zod";

export const dynamic = "force-dynamic";

/**
 * Who gets reports when nobody is set up yet: the signed-in admin's email,
 * else the sender mailbox. Without this the starter jobs would email nobody.
 */
function fallbackRecipient(req: Request): string | undefined {
  const username = req.headers.get(USER_HEADER);
  const user = username ? usersDao.findByUsername(username) : undefined;
  const candidates = [user?.email, vaultService.isConfigured() ? vaultService.get("mailbox") : undefined];
  return candidates.map((c) => c?.trim()).find((c): c is string => !!c && c.includes("@"));
}

/** Optional body from the setup card: which starter reports, and who gets them when nobody is set up yet. */
const bodySchema = z.object({
  reportTypes: z.array(z.string().max(64)).max(STARTER_REPORTS.length).optional(),
  recipient: z.string().trim().max(254).optional(),
});

async function readBody(req: Request): Promise<z.infer<typeof bodySchema>> {
  const text = await req.text();
  if (!text.trim()) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ValidationError("Request body must be valid JSON");
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) throw new ValidationError("Validation failed");
  if (parsed.data.recipient && !isEmailAddress(parsed.data.recipient)) {
    throw new ValidationError("Invalid email", { recipient: "Enter a valid email address" });
  }
  return parsed.data;
}

/** POST /api/onboarding/starter-pack — idempotently create the recommended baseline jobs (all 4, or the chosen ones). */
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const wanted = body.reportTypes ? new Set(body.reportTypes) : null;
    const starters = STARTER_REPORTS.filter((s) => !wanted || wanted.has(s.reportType));
    const existingTypes = new Set(jobsDao.findAll().map((j) => j.reportType));
    // Starter reports are covered by the "Everything" alert; whoever they are for joins it if it emails nobody.
    const willCreate = starters.some((s) => !existingTypes.has(s.reportType));
    const before = alertsDao.findByName(EVERYTHING_ALERT_NAME);
    const wasEmpty = !before || (before.userIds.length === 0 && before.emails.length === 0);
    const recipient = body.recipient || fallbackRecipient(req);
    // An address typed on the setup card joins the alert even when it already has people.
    const who = body.recipient?.trim() || (willCreate && wasEmpty ? recipient : undefined);
    if (who) ensureEverythingAlert(who);
    const defaultRecipient = willCreate && wasEmpty && recipient ? recipient : null;
    const created = [];
    for (const spec of starters) {
      if (existingTypes.has(spec.reportType)) continue;
      const job = jobsDao.create({
        name: spec.name,
        description: spec.description,
        reportType: spec.reportType,
        scheduleType: "preset",
        schedulePreset: spec.schedulePreset,
        conditionalRules: spec.conditionalRules,
        tags: spec.tags,
        params: {},
        status: "active",
      });
      addOrReplaceJob(job.id);
      created.push(job);
    }
    return ok({
      createdCount: created.length,
      pausedCount: created.filter((j) => j.status !== "active").length,
      skippedCount: starters.length - created.length,
      defaultRecipient,
      jobs: created,
    });
  } catch (err) {
    return fail(err);
  }
}
